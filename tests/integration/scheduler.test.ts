import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Source, SourceStatus } from '@xflow/contracts'
import { openStorage } from '../../apps/server/src/storage/database'
import { parseSource } from '../../apps/server/src/sources/registry'
import { SourceError } from '../../apps/server/src/sources/public-http'
import { Scheduler } from '../../apps/server/src/sources/scheduler'
import Fastify from 'fastify'
import { registerSources } from '../../apps/server/src/sources/routes'

const read = vi.hoisted(() => vi.fn())
vi.mock('../../apps/server/src/sources/public-http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../apps/server/src/sources/public-http')>()),
  publicDocument: read,
}))

const source: Source = {
  name: '新闻',
  type: 'rss',
  id: 'news',
  url: 'https://news.example.org',
  enabled: true,
  interval: 30,
}
const other: Source = { ...source, id: 'other', url: 'https://other.example.org' }
const flash: Source = {
  name: '美股',
  type: 'hithink',
  id: 'flash',
  channel: '21107',
  interval: 30,
  enabled: true,
}
const start = Date.parse('2026-12-20T01:00:00Z')
const page = (n: number) => ({
  url: source.url,
  text: '<rss><channel><item><title>消息' + n + '</title></item></channel></rss>',
})
let dir: string
let ctx: ReturnType<typeof openStorage>
const open = () => openStorage(dir, () => {}, parseSource)
function setup(items: Source[]) {
  ctx.saveConfig('sources', { ...ctx.config('sources'), items })
  return new Scheduler(ctx)
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(start)
  dir = mkdtempSync(join(tmpdir(), 'xf-schedule-'))
  ctx = open()
})
afterEach(() => {
  ctx?.db.close()
  rmSync(dir, { recursive: true, force: true })
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

it('暂停定时采集后丢弃在途结果，取消排队请求且不计额度，手动刷新仍可用', async () => {
  vi.stubEnv('HITHINK_FINANCE_API_KEY', 'test')
  const us = { ...flash, confirmed: true }
  const hk = { ...us, id: 'hk', channel: '21105' }
  const scheduler = setup([us, hk])
  scheduler.recordPreview(us)
  scheduler.recordPreview(hk)
  const request = vi.fn(async () => {
    const config = ctx.config<Source>('sources')
    ctx.saveConfig('sources', {
      ...config,
      group: { enabled: false, filter: { enabled: false, excludedTags: [] } },
    })
    vi.advanceTimersByTime(1200)
    const item = {
      id: '1',
      seq: '2',
      title: '消息',
      tags: [],
      summary: null,
      create_time_ms: start,
      update_time_ms: start,
      encoded_url: 'https://news.example.org/1',
    }
    return Response.json({ code: 0, data: { items: [item] } })
  })
  vi.stubGlobal('fetch', request)
  await scheduler.tick()
  expect(request).toHaveBeenCalledTimes(1)
  expect(scheduler.budget.status().used).toBe(1)
  expect(ctx.list({}).items).toEqual([])
  for (const item of [us, hk]) {
    expect(ctx.cursor(item.id)).toBeUndefined()
    expect(scheduler.status(item).error).toBeUndefined()
    expect(scheduler.status(item).lastSuccess).toBeUndefined()
  }
  expect(await scheduler.refresh(us)).toEqual({ added: 1 })
})

it('保存过滤时只保留一个已启用的同栏目来源，禁止单独创建重复栏目', async () => {
  const us = { ...flash, confirmed: true }
  const scheduler = setup([{ ...us, id: 'old', enabled: false }, us, { ...us, id: 'duplicate' }])
  scheduler.recordPreview(us)
  const app = Fastify()
  registerSources(app, ctx, false)
  const payload = {
    revision: ctx.config('sources').revision,
    enabled: true,
    confirmed: true,
    interval: 10,
    channels: ['21107'],
    filter: { enabled: true, excludedTags: ['公告'] },
  }
  const saved = await app.inject({ method: 'PUT', url: '/api/sources/hithink/group', payload })
  expect(saved.statusCode).toBe(200)
  const items = ctx.config<Source>('sources').items
  expect(items.filter((item) => item.enabled).map((item) => item.id)).toEqual([us.id])
  const duplicate = await app.inject({
    method: 'PUT',
    url: '/api/sources/new',
    payload: { source: { ...us, id: 'new' }, revision: saved.json().revision },
  })
  expect(duplicate.statusCode).toBeGreaterThanOrEqual(400)
  const paused = await app.inject({
    method: 'PUT',
    url: '/api/sources/hithink/group',
    payload: { ...payload, enabled: false, channels: [], revision: saved.json().revision },
  })
  const resumed = await app.inject({
    method: 'PUT',
    url: '/api/sources/hithink/group',
    payload: { ...payload, revision: paused.json().revision },
  })
  expect(resumed.json().items).toMatchObject([{ id: us.id, enabled: true }])
  await app.close()
})

it('跨栏目合并标签用于预览、过滤和新增计数，保留收藏和其他来源', async () => {
  const entry = { externalId: '1', title: '降息', metadata: { provider: 'hithink' } }
  const { ids } = ctx.ingest('us', '美股', [{ ...entry, tags: ['美股'] }])
  ctx.ingest('hk', '港股', [{ ...entry, tags: ['公告', '美股'] }])
  ctx.ingest('rss', '新闻', [{ externalId: '1', title: '降息', tags: ['公告'] }])
  ctx.saveConfig('sources', {
    ...ctx.config('sources'),
    group: { enabled: true, filter: { enabled: true, excludedTags: ['公告'] } },
  })
  const app = Fastify()
  registerSources(app, ctx, false)
  const preview = (await app.inject('/api/sources/hithink/recent')).json()
  expect(preview).toHaveLength(1)
  expect(preview[0].tags.sort()).toEqual(['公告', '美股'])
  expect(ctx.list({ sourceId: 'hk' }).items).toEqual([])
  expect(ctx.list({ state: 'priority' }).items).toEqual([])
  expect(ctx.list({ snapshot: 0 }).newCount).toBe(1)
  expect(ctx.list({}).items).toMatchObject([{ sourceId: 'rss' }])
  ctx.state(ids[0], { favorite: true })
  expect(ctx.list({ state: 'favorite' }).items).toMatchObject([{ id: ids[0] }])
  await app.close()
})

it('统一保存同花顺订阅、间隔与过滤，保留跨栏目收藏和游标', async () => {
  vi.stubEnv('HITHINK_FINANCE_API_KEY', 'test')
  const us = { ...flash, confirmed: true }
  const hk = { ...us, id: 'hk', channel: '21105' }
  const scheduler = setup([source, us, hk])
  scheduler.recordPreview(us)
  scheduler.recordPreview(hk)
  const app = Fastify()
  registerSources(app, ctx, false)
  const entry = {
    title: '降息公告',
    tags: ['公告', '财经'],
    externalId: '1',
    metadata: { provider: 'hithink' },
  }
  const { ids } = ctx.ingest(
    us.id,
    us.name,
    [entry, { ...entry, externalId: '2', tags: ['公告解读'] }],
    'saved',
  )
  ctx.ingest(hk.id, hk.name, [entry])
  ctx.ingest('manual', '手动', [{ title: '公告', tags: ['公告'] }])
  const revision = ctx.config('sources').revision
  const payload = {
    revision,
    enabled: false,
    interval: 15,
    channels: ['21107', '21105'],
    confirmed: true,
    filter: { enabled: true, excludedTags: ['公告'] },
  }
  const save = (data: typeof payload) =>
    app.inject({
      method: 'PUT',
      url: '/api/sources/hithink/group',
      payload: data,
    })
  const result = await save(payload)
  expect(result.statusCode).toBe(200)
  const paused: SourceStatus[] = result.json().items.slice(1)
  expect(paused.every((item) => item.enabled && !item.nextRun)).toBe(true)
  expect(result.json().items.map((i: Source) => i.interval)).toEqual([30, 15, 15])
  expect((await save(payload)).statusCode).toBe(409)
  expect(ctx.cursor(us.id)).toBe('saved')
  expect(ctx.list({}).items).toHaveLength(2)
  expect(ctx.list({ provider: 'hithink', q: '公告', snapshot: 0 }).newCount).toBe(1)
  expect(ctx.list({ state: 'priority', sourceId: 'hk' }).items).toHaveLength(0)
  const preview = await app.inject('/api/sources/hithink/recent')
  expect(preview.json()).toHaveLength(2)
  ctx.state(ids[0], { favorite: true })
  expect(ctx.list({ state: 'favorite' }).items).toHaveLength(1)
  const resumed = await save({
    ...payload,
    revision: result.json().revision,
    enabled: true,
    filter: { ...payload.filter, enabled: false },
  })
  expect(resumed.statusCode).toBe(200)
  expect(resumed.json().items[1].nextRun).toBeDefined()
  expect(ctx.list({ sourceId: 'hk' }).items).toMatchObject([{ id: ids[0], favorite: true }])
  const changed = await save({
    ...payload,
    enabled: true,
    revision: resumed.json().revision,
    channels: ['21105'],
  })
  expect(changed.json().items.map((item: Source) => item.enabled)).toEqual([true, false, true])
  const invalid = await save({
    ...payload,
    enabled: true,
    revision: changed.json().revision,
    channels: ['21103'],
  })
  expect(invalid.json().message).toContain('请先试读')
  expect(ctx.config('sources').revision).toBe(changed.json().revision)
  const removed = await app.inject({
    method: 'DELETE',
    url: '/api/sources/hithink/group?revision=' + changed.json().revision,
  })
  expect(removed.json().items.map((item: Source) => item.id)).toEqual([source.id])
  expect(ctx.config('sources').group).toBeUndefined()
  expect(ctx.list({ sourceId: 'hk' }).items).toMatchObject([{ id: ids[0], favorite: true }])
  await app.close()
})

it('启动和每小时清理超过 72 小时的消息，保留跨栏目收藏直到取消收藏', async () => {
  const scheduler = setup([])
  vi.setSystemTime(new Date('2026-12-17T00:59:59.999Z'))
  const flash = { title: '快讯', externalId: '1', metadata: { provider: 'hithink' } }
  const old = { title: '旧消息', externalId: '2' }
  const { ids } = ctx.ingest('us', '美股', [flash, old])
  ctx.ingest('hk', '港股', [flash])
  ctx.ingest('us', '美股', [{ ...old, title: '修订' }], 'cursor')
  ctx.state(ids[0], { favorite: true })
  ctx.state(ids[1], { favorite: true })
  ctx.state(ids[1], { favorite: false })
  vi.setSystemTime(new Date('2026-12-17T01:00:00Z'))
  ctx.ingest('manual', '手动', [{ title: '刚好三天' }])
  vi.setSystemTime(start)
  await scheduler.tick()
  expect(ctx.list({}).items.map((m) => m.title)).toEqual(['刚好三天', '快讯'])
  expect(ctx.list({ sourceId: 'hk' }).items).toMatchObject([{ id: ids[0], favorite: true }])
  expect(ctx.db.prepare('SELECT messageId FROM activity').all()).toEqual([{ messageId: ids[0] }])
  expect(ctx.db.prepare('SELECT * FROM revisions').all()).toEqual([])
  expect(ctx.cursor('us')).toBe('cursor')
  ctx.state(ids[0], { favorite: false })
  vi.setSystemTime(start + 3600000)
  await scheduler.tick()
  expect(ctx.list({}).items).toEqual([])
})

it('无发布时间按首次收录清理，重启后同源旧条目不重入，其他来源不受影响', async () => {
  const scheduler = setup([source, other])
  read.mockResolvedValue(page(1))
  await scheduler.refresh(source)
  const id = ctx.list({}).items[0].id
  vi.setSystemTime(start + 48 * 3600000)
  await scheduler.refresh(source)
  vi.setSystemTime(start + 73 * 3600000)
  ctx.db.close()
  ctx = open()
  const notify = vi.spyOn(ctx, 'notify')
  const restarted = new Scheduler(ctx)
  await restarted.tick()
  expect(ctx.list({}).items.map((item) => item.sourceId)).toEqual(['other'])
  expect(restarted.status(source).added).toBe(0)
  expect(notify).toHaveBeenCalledWith({ type: 'messagesRemoved', ids: [id] })
  ctx.db.close()
  ctx = open()
  expect((await new Scheduler(ctx).refresh(source)).added).toBe(0)
})

it('清理最高修订号后继续翻页，不跳过更新时间变化的第 31 条消息', async () => {
  const scheduler = setup([])
  const entries = Array.from({ length: 31 }, (_, i) => ({
    title: String(i),
    externalId: String(i),
    publishedAt: new Date(start - i * 1000).toISOString(),
  }))
  ctx.ingest('news', '新闻', entries)
  const old = { title: '旧', externalId: 'old', publishedAt: '2026-12-12T00:00:00Z' }
  ctx.ingest('news', '新闻', [old, { ...old, title: '修订' }])
  const first = ctx.list({})
  await scheduler.tick()
  ctx.ingest('news', '新闻', [{ ...entries[30], publishedAt: new Date(start + 1000).toISOString() }])
  expect(ctx.list({ cursor: first.next }).items.map((item) => item.title)).toEqual(['30'])
})

it('按发布时间清理旧文章，订阅刷新不重新收录过期内容', async () => {
  const scheduler = setup([source])
  const publishedAt = '2026-12-16T23:00:00Z'
  ctx.ingest('news', '新闻', [{ title: '过期', publishedAt }])
  read.mockResolvedValue({
    url: source.url,
    text: `<rss><channel><item><title>过期</title><pubDate>${publishedAt}</pubDate></item>
      <item><title>近期</title><pubDate>2026-12-19T00:00:00Z</pubDate></item></channel></rss>`,
  })
  await scheduler.tick()
  expect(ctx.list({}).items.map((m) => m.title)).toEqual(['近期'])
  expect(scheduler.status(source).added).toBe(1)
})

it('合并手动与定时请求，重启后跨过多个采集周期只执行一次，展示可能缺口', async () => {
  const first = setup([source])
  let n = 0
  read.mockImplementation(async () => page(++n))
  await Promise.all([first.tick(), first.refresh(source)])
  expect(ctx.list({}).items).toHaveLength(1)
  ctx.db.close()
  ctx = open()
  const restarted = new Scheduler(ctx)
  await restarted.tick()
  expect(ctx.list({}).items).toHaveLength(1)
  vi.setSystemTime(start + 3 * 3600000)
  await restarted.tick()
  await restarted.tick()
  expect(ctx.list({}).items).toHaveLength(2)
  expect(restarted.status(source)).toMatchObject({
    gap: expect.stringContaining('01:00'),
    nextRun: '2026-12-20T04:30:00.000Z',
  })
})
it.each(['rate', 'retry', 'pause'] as const)('单源 %s 退避或暂停时，其他来源仍能刷新', async (policy) => {
  const scheduler = setup([source, other])
  read.mockImplementation(async (url: string) => {
    if (url === source.url) throw new SourceError('源异常', policy)
    return page(1)
  })
  await scheduler.tick()
  expect(ctx.list({}).items).toMatchObject([{ sourceId: 'other' }])
  const status = scheduler.status(source)
  expect(status.error).toContain('异常')
  read.mockResolvedValue(page(2))
  await scheduler.tick()
  expect(ctx.list({}).items).toHaveLength(1)
  if (policy === 'pause') {
    expect(status.nextRun).toBeUndefined()
    await scheduler.refresh(source)
  } else {
    expect(Date.parse(status.nextRun!)).toBeGreaterThan(start)
    vi.setSystemTime(Date.parse(status.nextRun!))
    await scheduler.tick()
  }
  expect(ctx.list({}).items).toHaveLength(2)
  expect(scheduler.status(source).error).toBeUndefined()
})
it('同花顺缺少凭据或未确认频率时不会自动轮询，手动刷新仍会报告凭据失效', async () => {
  const scheduler = setup([flash])
  vi.stubEnv('HITHINK_FINANCE_API_KEY', undefined)
  expect(scheduler.status(flash)).toMatchObject({ configured: false })
  vi.stubEnv('HITHINK_FINANCE_API_KEY', 'dummy')
  vi.stubGlobal('fetch', async () => Response.json({ code: 2003, message: 'unauthorized', data: null }))
  await scheduler.tick()
  expect(scheduler.status(flash).error).toBeUndefined()
  expect(scheduler.status(flash).nextRun).toBeUndefined()
  await expect(scheduler.refresh(flash)).rejects.toThrow(/凭据/)
  expect(scheduler.status(flash).error).toContain('凭据')
})
it('直接修改配置文件确认额度也需要同花顺试读成功后才能开始轮询', async () => {
  vi.stubEnv('HITHINK_FINANCE_API_KEY', 'dummy')
  const active = { ...flash, confirmed: true }
  const scheduler = setup([active])
  expect(scheduler.status(active).nextRun).toBeUndefined()
  vi.stubGlobal('fetch', async () => Response.json({ code: 2001, message: 'unauthorized', data: null }))
  await expect(scheduler.refresh(active)).rejects.toThrow(/凭据/)
  const app = Fastify()
  try {
    registerSources(app, ctx, false)
    vi.stubGlobal('fetch', async () => Response.json({ code: 0, message: 'success', data: { items: [] } }))
    const sample = await app.inject({
      method: 'POST',
      url: '/api/sources/preview',
      payload: active,
    })
    expect(sample.statusCode).toBe(200)
    expect(scheduler.status(active).nextRun).toBeDefined()
    expect(scheduler.status(active).error).toBeUndefined()
    expect(ctx.cursor(active.id)).toBeUndefined()
  } finally {
    await app.close()
  }
})
it('后台无需页面请求也能在采集周期到达时继续入库，关闭后停止', async () => {
  vi.useRealTimers()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  const app = Fastify()
  let n = 0
  read.mockImplementation(async () => page(++n))
  setup([{ ...source, interval: 1 }])
  registerSources(app, ctx, true)
  try {
    await app.ready()
    await vi.advanceTimersByTimeAsync(65000)
    expect(ctx.list({}).items).toHaveLength(2)
  } finally {
    await app.close()
  }
  await vi.advanceTimersByTimeAsync(65000)
  expect(ctx.list({}).items).toHaveLength(2)
})
it('手动、订阅和固定网站的同一链接在一个时间线独立保留，重放不重复', async () => {
  const article = 'https://example.org/story'
  const website: Source = {
    ...other,
    type: 'html',
    selectors: { item: 'li', title: 'h3', link: 'a' },
  }
  const scheduler = setup([source, website])
  ctx.ingest('manual', '手动收录', [{ title: '手动', url: article }])
  read.mockImplementation(async (url: string) => ({
    url,
    text:
      url === source.url
        ? '<rss><channel><item><title>订阅</title><link>https://example.org/story</link></item></channel></rss>'
        : '<li><h3><a href="https://example.org/story">网站</a></h3></li>',
  }))
  await scheduler.tick()
  await scheduler.refresh(source)
  await scheduler.refresh(website)
  const rows = ctx.list({}).items
  expect(rows.map((row) => row.sourceId).sort()).toEqual(['manual', 'news', 'other'])
  expect(rows.every((row) => row.url === article)).toBe(true)
  expect(scheduler.status(source).added).toBe(0)
  expect(scheduler.status(website).added).toBe(0)
})
