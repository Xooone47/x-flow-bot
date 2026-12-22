import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Fastify from 'fastify'
import { openStorage } from '../../apps/server/src/storage/database'
import { parseSource } from '../../apps/server/src/sources/registry'
import { registerSources } from '../../apps/server/src/sources/routes'

const rss = {
  type: 'rss',
  name: '资讯',
  url: 'https://news.example.org/rss',
  id: 'daily',
  enabled: true,
}
const site = { ...rss, type: 'html', selectors: { item: 'article', title: 'h1', link: 'a' } }
const read = vi.hoisted(() => vi.fn())
vi.mock('../../apps/server/src/sources/public-http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../apps/server/src/sources/public-http')>()),
  publicDocument: read,
}))
afterEach(() => vi.resetAllMocks())

it('按类型应用采集周期默认值并允许覆盖', () => {
  expect(parseSource(rss).interval).toBe(30)
  expect(parseSource(site).interval).toBe(60)
  expect(parseSource({ ...site, interval: 15 }).interval).toBe(15)
})

it.each([
  { apiKey: 'dummy' },
  { interval: 0 },
  { type: 'html' },
  { type: 'hithink', channel: '1' },
  { url: 'http://127.0.0.1' },
  { id: '../name' },
])('拒绝无效配置 %j', (change) => {
  expect(() => parseSource({ ...rss, ...change })).toThrow()
})

it('来源必须先成功试读才能启用，试读不入库，改名保留身份，删除保留历史', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xf-sources-'))
  const app = Fastify()
  const ctx = openStorage(dir, () => {}, parseSource)
  try {
    registerSources(app, ctx, false)
    const path = '/api/sources'
    const get = async () => (await app.inject({ url: path })).json()
    const put = (source: object, revision: string) =>
      app.inject({ url: path + '/daily', method: 'PUT', payload: { source, revision } })
    const refresh = () => app.inject({ url: path + '/daily/refresh', method: 'POST' })
    const { revision } = await get()
    expect((await put(rss, revision)).statusCode).toBeGreaterThanOrEqual(400)
    read.mockResolvedValue({
      url: rss.url,
      text: '<rss><channel><item><title>标题</title><link>/item</link></item></channel></rss>',
    })
    const preview = await app.inject({ url: path + '/preview', method: 'POST', payload: rss })
    expect(preview.json()).toMatchObject({ items: [{ title: '标题' }] })
    expect(ctx.list({}).items).toEqual([])
    expect(ctx.cursor(rss.id)).toBeUndefined()
    expect(
      (await put({ ...rss, url: 'https://other.example.org' }, revision)).statusCode,
    ).toBeGreaterThanOrEqual(400)
    expect((await put(rss, revision)).statusCode).toBe(200)
    expect((await refresh()).json()).toMatchObject({ added: 1 })
    expect((await refresh()).json()).toMatchObject({ added: 0 })
    const status = await get()
    expect(status.items[0]).toMatchObject({
      lastSuccess: expect.any(String),
      nextRun: expect.any(String),
      added: 0,
    })
    expect((await put({ ...rss, name: '改名' }, revision)).statusCode).toBeGreaterThanOrEqual(400)
    expect((await put({ ...rss, name: '改名', enabled: false }, status.revision)).json()).toMatchObject({
      items: [{ id: 'daily', enabled: false, name: '改名' }],
    })
    expect(
      (
        await app.inject({
          url: path + '/daily?revision=' + encodeURIComponent((await get()).revision),
          method: 'DELETE',
        })
      ).json(),
    ).toMatchObject({ items: [] })
    expect(ctx.list({}).items).toMatchObject([{ sourceId: 'daily', sourceName: '改名', title: '标题' }])
  } finally {
    await app.close()
    ctx.db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
