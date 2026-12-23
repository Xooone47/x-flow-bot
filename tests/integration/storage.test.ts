import { afterEach, expect, test } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { ingestion } from '../../apps/server/src/messages/ingest'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStorage } from '../../apps/server/src/storage/database'
import type { Topic, Entry } from '@xflow/contracts'
const dir = mkdtempSync(join(tmpdir(), 'xfdb-'))
const open = () =>
  openStorage(
    dir,
    () => {},
    (x) => x,
  )
let ctx: ReturnType<typeof openStorage>
afterEach(() => {
  ctx?.db.close()
  rmSync(dir, { recursive: true, force: true })
})
test('旧库的待研究一次性并入收藏，恢复忽略项，跨栏目快讯保留在可见记录上', () => {
  const db = new DatabaseSync(join(dir, 'x-flow.db'))
  db.exec(readFileSync('apps/server/src/storage/001-messages.sql', 'utf8'))
  db.exec('PRAGMA user_version=1')
  const { ingest } = ingestion(db, () => {})
  const flash = { title: '快讯', externalId: '123', metadata: { provider: 'hithink' } }
  const { ids } = ingest('us', '美股', [
    { title: '已收藏' }, { title: '待研究' }, { title: '两者都有' }, { title: '忽略' }, flash,
  ])
  ingest('hk', '港股', [flash])
  db.exec(`UPDATE messages SET favorite=seq IN (1,3), pending=seq IN (2,3,6), ignored=seq IN (2,4)`)
  db.close()
  ctx = open()
  expect(ctx.list({}).items).toHaveLength(5)
  expect(ctx.list({ state: 'favorite' }).items.map((m) => m.id).sort()).toEqual(
    [ids[0], ids[1], ids[2], ids[4]].sort(),
  )
  expect(ctx.message(ids[1])).not.toHaveProperty('pending')
  expect(ctx.message(ids[3])).not.toHaveProperty('ignored')
  expect(ctx.db.prepare('SELECT count(*) n FROM activity').get()?.n).toBe(0)
  ctx.state(ids[1], { favorite: false })
  ctx.db.close()
  ctx = open()
  expect(ctx.message(ids[1]).favorite).toBe(false)
})
test('preserves valid config, rejects stale revisions and invalid disk changes', () => {
  ctx = open()
  const original = ctx.config<Topic>('topics')
  const custom = [{ id: 'a', name: 'AI', keywords: ['AI'] }]
  ctx.saveConfig('topics', { ...original, items: custom })
  expect(() => ctx.saveConfig('topics', original)).toThrow()
  writeFileSync(join(dir, 'config', 'keywords.json'), '{')
  ctx.db.close()
  ctx = open()
  expect(ctx.config('topics')).toMatchObject({ items: custom, error: expect.any(String) })
})
test('atomic refresh, identity, content revision and state across restart', () => {
  ctx = open()
  const entry = { externalId: '92233720368547758070', title: '模型', content: '性能' }
  const save = (entries: Entry[], cursor: string) => ctx.ingest('tech', '科技', entries, cursor)
  const { ids } = save([entry], 'a')
  expect(save([entry], 'b').added).toBe(0)
  expect(ctx.ingest('other', 'other', [entry]).added).toBe(1)
  ctx.state(ids[0], { favorite: true })
  save([{ ...entry, title: '修订' }], 'c')
  expect(() => save([{ ...entry, title: '回滚' }, { title: '' }], 'd')).toThrow()
  ctx.db.close()
  ctx = open()
  expect(ctx.message(ids[0])).toMatchObject({ favorite: true, title: '修订', revision: 2 })
  expect(ctx.cursor('tech')).toBe('c')
})
test('manual notes cannot be overwritten by another capture; preserve source history', () => {
  ctx = open()
  const item = { url: 'https://example.org/1', title: 'headline', content: 'my note' }
  const { ids } = ctx.ingest('manual', '手动', [item])
  expect(() => ctx.ingest('manual', '手动', [{ ...item, content: 'new' }])).toThrow(/已收录/)
  expect(ctx.message(ids[0]).content).toBe('my note')
  const original = ctx.ingest('feed', 'RSS', [item])
  ctx.ingest('feed', 'RSS', [{ ...item, content: 'new' }])
  expect(
    ctx.db.prepare('select entry from revisions where messageId=?').get(original.ids[0])?.entry,
  ).toContain('my note')
})
test('仅有涨跌幅的历史快讯退出重点，叠加业绩事件时保留事件原因', () => {
  ctx = open()
  const metadata = { provider: 'hithink', priorityReason: '涨超7%' }
  const { ids } = ctx.ingest('us', '美股', [
    { title: '美股盘前涨超7%', metadata },
    { title: '业绩超预期，盘前涨超7%', metadata },
  ])
  ctx.state(ids[0], { favorite: true })
  expect(ctx.message(ids[0]).metadata?.priorityReason).toBeUndefined()
  expect(ctx.list({ state: 'favorite' }).items[0]).toMatchObject({ id: ids[0], revision: 1 })
  expect(ctx.list({ state: 'priority' }).items).toMatchObject([
    { id: ids[1], metadata: { priorityReason: '超预期' } },
  ])
})
test('topic AI matches standalone words and not domain names or main', () => {
  ctx = open()
  ctx.ingest('test', '来源', [{ title: 'AI 中文' }, { title: 'main news', content: 'https://site.ai/' }])
  expect(ctx.list({ topic: 'ai' }).items.map((m) => m.title)).toEqual(['AI 中文'])
})
test('同一快讯跨栏目只展示一次，分栏仍可定位，共享收藏和已缓存正文', () => {
  ctx = open()
  const summary = {
    title: '市场快讯',
    externalId: '1234',
    content: '快讯摘要',
    kind: 'summary' as const,
    metadata: { provider: 'hithink', channel: '21107', update_time_ms: 123 },
  }
  const { ids } = ctx.ingest('us', '美股', [summary])
  ctx.ingest('hk', '港股', [{ ...summary, metadata: { ...summary.metadata, channel: '21105' } }])
  ctx.state(ids[0], { favorite: true })
  ctx.ingest('us', '美股', [{ ...summary, kind: 'full', content: '全文' }])
  ctx.ingest('us', '美股', [summary])
  expect(ctx.list({}).items).toHaveLength(1)
  expect(ctx.list({ sourceId: 'hk' }).items).toMatchObject([{ id: ids[0], favorite: true, content: '全文' }])
  expect(ctx.list({ sourceId: 'us' }).items).toHaveLength(1)
})
test('stable pages with tied timestamps, newCount and exact literal filters', () => {
  ctx = open()
  const entries = Array.from({ length: 80 }, (_, i) => ({
    externalId: String(i),
    title: '半导体 ' + i,
    publishedAt: '2026-08-10T00:00:00Z',
    tags: ['NVIDIA', '00700'],
    content: i ? 'a' : '80%',
  }))
  ctx.ingest('a', 'AI', entries)
  const first = ctx.list({})
  ctx.ingest('a', 'AI', [{ ...entries[1], publishedAt: '2026-11-01T00:00:00Z' }])
  ctx.ingest('a', 'AI', [{ title: '最新' }])
  expect(ctx.list({ snapshot: first.snapshot }).newCount).toBe(1)
  const all = [...first.items]
  let cursor = first.next
  while (cursor) {
    const page = ctx.list({ cursor })
    all.push(...page.items)
    cursor = page.next
  }
  expect(new Set(all.map((x) => x.id)).size).toBe(80)
  expect(all.map((x) => x.title)).toEqual(entries.map((x) => x.title).reverse())
  expect(ctx.message(all[0].id)).not.toHaveProperty('read')
  ctx.state(all[0].id, { favorite: true })
  for (const q of ['nvidia', '半导体', '00700'])
    expect(ctx.list({ q, sourceId: 'a', state: 'favorite' }).items.map((item) => item.id)).toEqual([all[0].id])
  expect(ctx.list({ q: '%' }).items).toHaveLength(1)
  ctx.saveConfig('topics', {
    ...ctx.config('topics'),
    items: [{ id: 'tech', name: '技术', keywords: ['芯片', '半导体'] }],
  })
  expect(ctx.list({ topic: 'tech' }).items[0].topics).toContain('tech')
})
