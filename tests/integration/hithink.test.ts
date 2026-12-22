import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flash } from '../../apps/server/src/sources/hithink'
import { collect } from '../../apps/server/src/sources/registry'

const request = vi.fn<typeof fetch>()
const record = {
  id: '90071992547409931',
  seq: '90071992547409937',
  create_time_ms: 1796471231000,
  update_time_ms: 1796471355000,
  encoded_url: 'https://news.example.org/1.shtml',
  summary: '摘要',
  title: '消息',
  tags: [{ id: 21107, name: '美股' }],
  type: 0,
  pic_url: null,
}

beforeEach(() => {
  vi.stubEnv('HITHINK_FINANCE_API_KEY', 'dummy')
  vi.stubGlobal('fetch', request)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('没有凭据时提示未配置', async () => {
  vi.stubEnv('HITHINK_FINANCE_API_KEY', undefined)
  await expect(flash('21107')).rejects.toThrow(/未配置/)
})
it('首屏、跨栏目和增量保留字符串 ID，刷新时间与最新序号成对出现', async () => {
  request.mockImplementation(async (input, options) => {
    const url = new URL(String(input))
    const tag = url.searchParams.get('tag_id')
    const initial = url.pathname === '/api/news/flash/list' && url.searchParams.get('seq') === '0'
    const refresh =
      url.pathname === '/api/news/flash/refresh' &&
      url.searchParams.get('seq') === '90071992547409937' &&
      url.searchParams.get('create_time_ms') === '1796471231000'
    if (
      url.origin !== 'https://fuyao.aicubes.cn' ||
      new Headers(options?.headers).get('X-api-key') !== 'dummy' ||
      options?.redirect !== 'error' ||
      !(initial || refresh)
    )
      return Response.json({}, { status: 403 })
    const items = initial
      ? [record, record, { ...record, id: '3', seq: '123', create_time_ms: 1796471220000 }]
      : []
    return Response.json({ code: 0, message: 'success', request_id: tag, data: { items } })
  })
  const first = await flash('21107')
  expect(first.items).toHaveLength(2)
  expect(first.items[0]).toMatchObject({
    externalId: '90071992547409931',
    content: '摘要',
    kind: 'summary',
    tags: ['美股'],
    metadata: { seq: '90071992547409937' },
  })
  const other = await flash('21103', first.cursor)
  expect(other.items).toHaveLength(2)
  expect(other.cursor).not.toBe(first.cursor)
  expect(await flash('21107', first.cursor)).toMatchObject({ cursor: first.cursor, items: [] })
})
it.each([
  [200, 2001, 'pause'],
  [200, 2003, 'pause'],
  [200, 2004, 'pause'],
  [429, 4001, 'rate'],
  [200, 5001, 'retry'],
] as const)('HTTP %d 和业务错误 %d 分类并脱敏', async (status, code, policy) => {
  request.mockResolvedValue(Response.json({ code, message: 'dummy', data: null }, { status }))
  await expect(flash('21103')).rejects.toMatchObject({
    policy,
    message: expect.not.stringContaining('dummy'),
  })
})
it('日额度耗尽不按普通限流重试', async () => {
  request.mockResolvedValue(
    Response.json({ code: 4001, message: 'daily_limited', data: null }, { status: 429 }),
  )
  await expect(flash('21103')).rejects.toMatchObject({ policy: 'daily' })
})
it('接口把长整数错误地作为数字发送时拒绝保存', async () => {
  request.mockResolvedValue(
    Response.json({ code: 0, data: { items: [{ ...record, id: 9007199254740992 }] } }),
  )
  await expect(flash('21103')).rejects.toThrow(/格式/)
})
it('同一来源切换栏目后保留各自的最新进度', async () => {
  const source = {
    id: 'finance',
    enabled: true,
    type: 'hithink' as const,
    interval: 30,
    name: '同花顺',
  }
  request.mockImplementation(async (input) => {
    const channel = new URL(String(input)).searchParams.get('tag_id')
    const item = { ...record, create_time_ms: channel === '21103' ? 1796471231000 : 1796471220000 }
    return Response.json({ code: 0, data: { items: [item] } })
  })
  const first = await collect({ ...source, channel: '21103' })
  const second = await collect({ ...source, channel: '21107' }, first.cursor)
  expect(second.canRecover).toBe(false)
  const replay = await collect({ ...source, channel: '21103' }, second.cursor)
  expect(replay.canRecover).toBe(true)
  expect(JSON.parse(second.cursor!)).toMatchObject({
    '21103': { seq: '90071992547409937', create_time_ms: 1796471231000 },
    '21107': { seq: '90071992547409937', create_time_ms: 1796471220000 },
  })
})
it('凭据被上游回显时拒绝保存', async () => {
  request.mockResolvedValue(
    Response.json({ code: 0, data: { items: [{ ...record, summary: 'echo dummy' }] } }),
  )
  await expect(flash('21103')).rejects.toMatchObject({
    message: expect.not.stringContaining('dummy'),
  })
})
