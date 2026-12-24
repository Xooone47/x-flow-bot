import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import type { Message, Page, Topic, RecentFlash } from '@xflow/contracts'
import type { Context } from '../context'
import { retentionCutoff } from './retention'
import { z } from 'zod'

// 阅读时应用当前规则，避免修改历史快讯的正文修订和研究关联。
function priorityReason(title: string) {
  return title.match(
    /降息|加息|降准|暂停交易|熔断|退市|重大重组|重大资产重组|破产|利率决议|非农|CPI|超预期|不及预期|上调.{0,4}指引|下调.{0,4}指引/i,
  )?.[0]
}

export const query = z.object({
  q: z.string().max(512).optional(),
  state: z.enum(['favorite', 'all', 'priority']).optional(),
  sourceId: z.string().optional(),
  provider: z.literal('hithink').optional(),
  topic: z.string().optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  cursor: z.string().max(300).optional(),
  snapshot: z.coerce.number().int().nonnegative().optional(),
})
export const statePatch = z.object({ favorite: z.boolean() }).strict()
const hithink = "json_extract(messages.entry,'$.metadata.provider')='hithink'"
const sameFlash =
  "sibling.identity=messages.identity AND json_extract(sibling.entry,'$.metadata.provider')='hithink'"
const firstFlash = `NOT EXISTS (SELECT 1 FROM messages sibling WHERE ${sameFlash} AND sibling.seq<messages.seq)`
const flashTags = `SELECT tag.value FROM messages sibling, json_each(sibling.entry,'$.tags') tag
  WHERE ${sameFlash}`

export function recentFlashes(db: DatabaseSync): RecentFlash[] {
  const rows = db
    .prepare(
      `SELECT json_extract(entry,'$.title') title,
        (SELECT json_group_array(DISTINCT value) FROM (${flashTags})) tags,sortTime
    FROM messages WHERE ${hithink} AND ${firstFlash} AND sortTime>=? ORDER BY sortTime DESC`,
    )
    .all(retentionCutoff())
  return rows.map((row) => ({
    title: String(row.title),
    tags: JSON.parse(String(row.tags)),
    sortTime: String(row.sortTime),
  }))
}

export function queries(db: DatabaseSync, config: Context['config']) {
  const matches = (value: string, word: string) => {
    const text = value.replace(/https?:\/\/\S+/g, '')
    if (word.toLowerCase() === 'ai') return /(?:^|[^a-z])(?:open)?ai(?:[^a-z]|$)/.test(text)
    return text.includes(word.toLowerCase())
  }
  db.function('topicMatch', (value, word) => Number(matches(String(value), String(word))))
  db.function('priorityReason', (title) => priorityReason(String(title)) ?? null)
  function hydrate(row: Record<string, SQLOutputValue>, topics: Topic[]): Message {
    const { entry, searchable, ...fields } = row
    delete fields.seq
    delete fields.pageTime
    const matched = topics
      .filter((t) => t.keywords.some((k) => matches(String(searchable), k)))
      .map((t) => t.id)
    const item = JSON.parse(String(entry))
    if (item.metadata?.provider === 'hithink') item.metadata.priorityReason = priorityReason(item.title)
    return {
      ...item,
      ...fields,
      favorite: !!row.favorite,
      topics: matched,
      hasResearch: !!row.hasResearch,
    }
  }
  const columns = 'seq, id, sourceId, sourceName, revision, createdAt, entry, searchable, favorite'
  const projection = () =>
    db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='jobs'").get()
      ? columns + ", EXISTS(SELECT 1 FROM jobs WHERE messageId=messages.id AND status='success') AS hasResearch"
      : columns
  function message(id: string): Message {
    const row = db.prepare('SELECT ' + projection() + ' FROM messages WHERE id=?').get(id)
    if (!row) throw Object.assign(Error('消息不存在'), { statusCode: 404 })
    return hydrate(row, config<Topic>('topics').items)
  }
  function state(id: string, patch: z.infer<typeof statePatch>) {
    const before = message(id)
    if (before.favorite === patch.favorite) return before
    db.prepare('UPDATE messages SET favorite=? WHERE id=?').run(Number(patch.favorite), id)
    if (patch.favorite)
      db.prepare('INSERT INTO activity VALUES(?,?,?)').run('favorite', id, new Date().toISOString())
    return message(id)
  }
  function list(input: z.infer<typeof query>): Page {
    const f = query.parse(input)
    const topics = config<Topic>('topics').items
    // 同花顺的同一篇快讯可进多个栏目。保留每条采集记录，收藏和研究都挂在最早收录的消息上。
    const where = [`(NOT coalesce(${hithink},0) OR ${firstFlash})`]
    const args: (string | number)[] = []
    if (f.provider) where.push(hithink)
    const filter = config('sources').group?.filter
    if (f.state !== 'favorite' && filter?.enabled && filter.excludedTags.length) {
      where.push(`(NOT coalesce(${hithink},0) OR NOT EXISTS (
        ${flashTags} AND tag.value IN (SELECT value FROM json_each(?))))`)
      args.push(JSON.stringify(filter.excludedTags))
    }
    if (f.state === 'priority')
      where.push(`${hithink} AND priorityReason(json_extract(entry,'$.title')) IS NOT NULL`)
    if (f.state === 'favorite') where.push('favorite=1')
    if (f.sourceId) {
      where.push(
        `(sourceId=? OR (${hithink} AND EXISTS (SELECT 1 FROM messages sibling WHERE ${sameFlash} AND sibling.sourceId=?)))`,
      )
      args.push(f.sourceId, f.sourceId)
    }
    if (f.from) {
      where.push('sortTime>=?')
      args.push(new Date(f.from).toISOString())
    }
    if (f.to) {
      where.push('sortTime<=?')
      args.push(new Date(f.to).toISOString())
    }
    if (f.q) {
      where.push('instr(searchable,?)>0')
      args.push(f.q.trim().toLowerCase())
    }
    if (f.topic) {
      const words = topics.find((t) => t.id === f.topic)?.keywords || []
      where.push(words.length ? '(' + words.map(() => 'topicMatch(searchable,?)').join(' OR ') + ')' : '0')
      args.push(...words.map((w) => w.toLowerCase()))
    }
    const base = ' FROM messages WHERE ' + where.join(' AND ')
    let snapshot = f.snapshot ?? Number(db.prepare('SELECT coalesce(max(seq),0) n FROM messages').get()!.n)
    let seek = ''
    let change = Number(db.prepare('SELECT coalesce(max(changeId),0) n FROM revisions').get()!.n)
    let order = 'sortTime'
    const key: (string | number)[] = []
    if (f.cursor) {
      const [mark, time, last, at] = z
        .tuple([z.number(), z.string(), z.number(), z.number()])
        .parse(JSON.parse(Buffer.from(f.cursor, 'base64url').toString()))
      if (change !== at)
        order =
          'coalesce((SELECT r.sortTime FROM revisions r WHERE r.messageId=messages.id AND r.changeId>? ORDER BY r.changeId LIMIT 1),sortTime)'
      snapshot = mark
      change = at
      seek = ' AND (pageTime,seq)<(?,?)'
      key.push(time, last)
    }
    const newCount = Number(db.prepare('SELECT count(*) n' + base + ' AND seq>?').get(...args, snapshot)!.n)
    const rows = db
      .prepare(
        'SELECT ' +
          projection() +
          ',' +
          order +
          ' AS pageTime' +
          base +
          ' AND seq<=?' +
          seek +
          ' ORDER BY pageTime DESC,seq DESC LIMIT 31',
      )
      .all(...(order === 'sortTime' ? [] : [change]), ...args, snapshot, ...key)
    const last = rows[29]
    const next =
      rows.length > 30
        ? Buffer.from(JSON.stringify([snapshot, last.pageTime, last.seq, change])).toString('base64url')
        : undefined
    return { items: rows.slice(0, 30).map((row) => hydrate(row, topics)), snapshot, newCount, next }
  }
  return { message, state, list }
}
