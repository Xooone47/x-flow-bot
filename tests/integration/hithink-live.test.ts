import { it, expect, vi, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { buildApp } from '../../apps/server/src/app'
import { loadHithinkEnv } from '../../apps/server/src/sources/credentials'
import { HithinkBudget } from '../../apps/server/src/sources/hithink-budget'
import { flash } from '../../apps/server/src/sources/hithink'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('仅后台加载指定凭据，环境变量优先', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xf-env-'))
  try {
    const file = join(dir, '.env')
    writeFileSync(file, 'HITHINK_FINANCE_API_KEY="sample-a"\nXFLOW_PORT=65530')
    vi.stubEnv('HITHINK_FINANCE_API_KEY', undefined)
    vi.stubEnv('XFLOW_PORT', undefined)
    loadHithinkEnv(file)
    expect(process.env.HITHINK_FINANCE_API_KEY).toBe('sample-a')
    expect(process.env.XFLOW_PORT).toBeUndefined()
    vi.stubEnv('HITHINK_FINANCE_API_KEY', 'override')
    loadHithinkEnv(file)
    expect(process.env.HITHINK_FINANCE_API_KEY).toBe('override')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('四栏请求共用串行间隔，费用计数跨调度器保留，按北京时间跨日重置', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T15:59:00Z'))
  const db = new DatabaseSync(':memory:')
  const budget = new HithinkBudget(db, 2)
  const call = vi.fn(async () => Date.now())
  const results = Promise.all([budget.run(call), budget.run(call)])
  await vi.advanceTimersByTimeAsync(5000)
  const [a, b] = await results
  expect(b - a).toBeGreaterThanOrEqual(1000)
  const restarted = new HithinkBudget(db, 2)
  await expect(restarted.run(call)).rejects.toMatchObject({ policy: 'daily' })
  expect(call).toHaveBeenCalledTimes(2)
  vi.setSystemTime(new Date('2026-01-01T16:00:00Z'))
  await restarted.run(call)
  expect(restarted.status().used).toBe(1)
  db.close()
})

it.each([
  ['daily_limited', 'daily'],
  ['rate_limited', 'rate'],
])('同花顺 %s 后，其他栏目和手动详情都不发请求', async (message, policy) => {
  const db = new DatabaseSync(':memory:')
  const budget = new HithinkBudget(db, 20)
  vi.stubEnv('HITHINK_FINANCE_API_KEY', 'mock-key')
  const fetch = vi.fn(async () => Response.json({ code: 4001, message, data: null }, { status: 429 }))
  vi.stubGlobal('fetch', fetch)
  await expect(budget.run(() => flash('21103'))).rejects.toMatchObject({ policy })
  await expect(new HithinkBudget(db, 20).run(() => flash('21107'))).rejects.toMatchObject({ policy })
  expect(fetch).toHaveBeenCalledTimes(1)
  db.close()
})

it('保留原始 type，只有本地规则命中才标重点，按需取一次正文保留状态和版本', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xf-details-'))
  const app = buildApp({ dir, port: 4311, schedule: false })
  vi.stubEnv('HITHINK_FINANCE_API_KEY', 'mock-key')
  const entry = {
    id: '11',
    seq: '12',
    create_time_ms: Math.floor(Date.now() / 1000) * 1000,
    update_time_ms: 1700000000000,
    encoded_url: 'https://news.10jqka.com.cn/20261205/a1b2.shtml',
    tags: [],
    title: '美联储宣布降息',
    summary: '降息25个基点',
    type: 0,
  }
  const fetch = vi.fn(async (input: URL | string | Request) => {
    const url = new URL(String(input))
    if (url.pathname === '/api/news/flash/list')
      return Response.json({
        code: 0,
        data: {
          items: [
            entry,
            {
              ...entry,
              id: '13',
              seq: '14',
              title: '盘中跌超10%',
              summary: null,
              type: 1,
              encoded_url: 'https://news.10jqka.com.cn/20261205/cc.shtml',
            },
          ],
        },
      })
    expect(url.href).toBe('https://fuyao.aicubes.cn/api/news/article/detail?client_type=WEB&encoded_seq=a1b2')
    return Response.json({
      code: 0,
      data: {
        encoded_seq: 'a1b2',
        title: entry.title,
        content: '<p>原文内容</p><script>bad()</script>',
        author: null,
        source: '同花顺',
        publish_time_ms: 1700000000000,
      },
    })
  })
  vi.stubGlobal('fetch', fetch)
  const headers = { host: '127.0.0.1:4311', origin: 'http://127.0.0.1:4311' }
  const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object) => {
    const res = await app.inject({ method, url, headers, payload })
    expect(res.statusCode, res.body).toBe(200)
    return res.json()
  }
  try {
    const source = { id: 'us', channel: '21107', type: 'hithink', name: '美股', enabled: false, interval: 30 }
    const { revision } = await call('GET', '/api/sources')
    await call('PUT', '/api/sources/us', { source, revision })
    await call('POST', '/api/sources/us/refresh')
    const { items } = await call('GET', '/api/messages')
    const item = items.find((i: { externalId: string }) => i.externalId === '11')
    expect(item.metadata).toMatchObject({ type: 0, priorityReason: expect.stringContaining('降息') })
    expect(
      items.find((i: { externalId: string }) => i.externalId === '13').metadata.priorityReason,
    ).toBeUndefined()
    expect((await call('GET', '/api/messages?state=priority')).items).toHaveLength(1)
    const url = '/api/messages/' + item.id
    await call('PATCH', url + '/state', { favorite: true })
    const result = await call('POST', url + '/hithink-detail')
    expect(result).toMatchObject({
      id: item.id,
      revision: 2,
      favorite: true,
      kind: 'full',
      content: '原文内容',
    })
    expect((await call('POST', url + '/hithink-detail')).revision).toBe(2)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect((await call('GET', '/api/sources')).hithink.used).toBe(2)
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
