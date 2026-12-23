import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Context } from '../context'
import type { Entry } from '@xflow/contracts'
export function identity(e: Entry) {
  if (e.externalId) return 'id:' + e.externalId
  if (e.url) {
    const link = new URL(e.url)
    link.hash = ''
    for (const key of [...link.searchParams.keys()])
      if (/^(utm_|fbclid$|gclid$)/i.test(key)) link.searchParams.delete(key)
    link.searchParams.sort()
    return 'url:' + link.href
  }
  return (
    'text:' +
    createHash('sha256')
      .update(JSON.stringify([e.title, e.publishedAt, e.content ?? '']))
      .digest('hex')
  )
}
export function ingestion(db: DatabaseSync, notify: Context['notify']) {
  const put =
    db.prepare(`INSERT INTO messages(id,sourceId,sourceName,identity,revision,createdAt,sortTime,entry,searchable)
 VALUES(?,?,?,?,1,?,?,?,?) ON CONFLICT(sourceId,identity) DO UPDATE SET
 sourceName=excluded.sourceName,revision=revision+(entry<>excluded.entry),entry=excluded.entry,searchable=excluded.searchable,
 sortTime=COALESCE(json_extract(excluded.entry,'$.publishedAt'),messages.createdAt) RETURNING id,revision,seq`)
  const ingest: Context['ingest'] = (source, name, batch, cursor) => {
    let added = 0
    const now = new Date().toISOString()
    db.exec('BEGIN IMMEDIATE')
    let ids: string[]
    try {
      const boundary = db.prepare('SELECT coalesce(max(seq),0) n FROM messages').get()!.n as number
      const seen = new Set<string>()
      ids = batch.map((raw) => {
        if (!raw.title?.trim()) throw Error('标题不能为空')
        const entry = { ...raw, tags: raw.tags ?? [], content: raw.content ?? '' }
        if (entry.publishedAt) entry.publishedAt = new Date(entry.publishedAt).toISOString()
        const key = identity(entry)
        if (entry.metadata?.provider === 'hithink' && entry.kind === 'summary') {
          const cached = db
            .prepare(
              `SELECT id FROM messages WHERE sourceId=? AND identity=?
            AND json_extract(entry,'$.kind')='full'
            AND json_extract(entry,'$.metadata.update_time_ms')>=?`,
            )
            .get(source, key, Number(entry.metadata.update_time_ms))
          if (cached) return String(cached.id)
        }
        const serialized = JSON.stringify(entry)
        if (source === 'manual' && entry.url) {
          const before = db
            .prepare('SELECT entry FROM messages WHERE sourceId=? AND identity=?')
            .get(source, key)
          if (before && before.entry !== serialized)
            throw Object.assign(Error('此链接已收录。原摘录已保留，可去本地搜索标题查看。'), {
              statusCode: 409,
            })
        }
        const row = put.get(
          randomUUID(),
          source,
          name,
          key,
          now,
          entry.publishedAt || now,
          serialized,
          [entry.title, entry.content, ...entry.tags].join('\n').toLowerCase(),
        )!
        const id = String(row.id)
        if (Number(row.seq) > boundary && !seen.has(id)) added++
        seen.add(id)
        return id
      })
      if (cursor !== undefined) db.prepare('INSERT OR REPLACE INTO cursors VALUES (?,?)').run(source, cursor)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
    if (ids.length) notify({ type: 'messages', id: source })
    return { added, ids }
  }
  return {
    ingest,
    cursor: (sourceId: string) =>
      db.prepare('SELECT value FROM cursors WHERE sourceId=?').get(sourceId)?.value as string | undefined,
  }
}
