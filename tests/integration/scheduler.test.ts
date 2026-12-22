import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Source } from '@xflow/contracts'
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
