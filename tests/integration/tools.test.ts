import { test, expect, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { policyFor } from '../../apps/server/src/tools/policy'
import {
  argumentsFor,
  parseEventStream,
  cleanEnv,
  localProxy,
  verifiedLinks,
} from '../../apps/server/src/tools/codex'
import { entries } from '../../apps/server/src/tools/agent-reach'
test('requires explicit risk acceptance and verified chatgpt login; pauses for quota', async () => {
  const db = new DatabaseSync(':memory:')
  let auth = 'none'
  const run = vi.fn(async () => {
    throw Error('额度用尽')
  })
  const p = policyFor(db, 'test', async () => auth, run)
  await expect(p.check()).rejects.toThrow()
  expect(() => p.update({ enabled: true, accepted: false, dailyLimit: 2 })).toThrow()
  p.update({ enabled: true, accepted: true, dailyLimit: 2 })
  for (auth of ['none', 'api-key']) {
    p.update({ enabled: true, accepted: true, dailyLimit: 2 })
    await expect(p.check()).rejects.toThrow(/登录/)
  }
  expect(run).not.toHaveBeenCalled()
  auth = 'chatgpt'
  p.update({ enabled: true, accepted: true, dailyLimit: 2 })
  await p.check()
  await expect(p.run({} as never)).rejects.toThrow(/额度/)
  expect(p.settings().used).toBe(1)
  await expect(p.check()).rejects.toThrow()
  db.close()
})
test('only enabled loopback system proxies enter CLI environment', () => {
  const proxy = 'HTTPSEnable : 1\n HTTPSPort : 1235\n HTTPSProxy : 127.0.0.1'
  expect(localProxy(proxy)).toBe('http://127.0.0.1:1235')
  expect(localProxy(proxy.replace('127.0.0.1', 'example.org'))).toBeUndefined()
  expect(localProxy(proxy.replace('Enable : 1', 'Enable : 0'))).toBeUndefined()
})
test('opening an URL alone is insufficient evidence, all excerpts need to match', async () => {
  const url = 'https://example.org/article'
  const excerpt = '模型性能提升 80%'
  const read = async () => ({ content: excerpt, kind: 'full' as const, title: '介绍' })
  const signal = new AbortController().signal
  expect(await verifiedLinks([{ url, excerpt }], signal, read)).toEqual([url])
  expect(
    await verifiedLinks(
      [
        { url, excerpt },
        { url, excerpt: '不真实的摘录内容' },
      ],
      signal,
      read,
    ),
  ).toEqual([])
})
test('来源核对区分网络异常、缺正文、摘录不符和网址限制，不暴露异常原文', async () => {
  const links = ['network', 'summary', 'mismatch', 'ok', '?query=1'].map((suffix) => ({
    url: 'https://example.org/' + suffix,
    excerpt: '需要核对的引用',
  }))
  const read = vi.fn(async (url: string) => {
    if (url.endsWith('network')) throw Error('private error')
    return {
      title: '来源',
      content: url.endsWith('mismatch') ? '其他内容' : links[0].excerpt,
      kind: url.endsWith('summary') ? ('summary' as const) : ('full' as const),
    }
  })
  const failures = new Map<string, string>()
  expect(await verifiedLinks(links, new AbortController().signal, read, failures)).toEqual([links[3].url])
  expect(read).toHaveBeenCalledTimes(4)
  expect(links.map((link) => failures.get(link.url))).toEqual([
    '网页读取失败',
    '未取得正文',
    '摘录与正文不符',
    undefined,
    '网址不符合核对条件',
  ])
})
test('仍只核对前六个不同网址，超限来源不能通过', async () => {
  const links = Array.from({ length: 7 }, (_, i) => ({
    url: 'https://example.org/' + i,
    excerpt: '完整的测试文本',
  }))
  const read = vi.fn(async () => ({ kind: 'full' as const, content: links[0].excerpt, title: '网页' }))
  const failures = new Map<string, string>()
  const urls = await verifiedLinks([links[0], ...links], new AbortController().signal, read, failures)
  expect(read).toHaveBeenCalledTimes(6)
  expect(urls).toEqual(links.slice(0, 6).map((item) => item.url))
  expect(failures.get(links[6].url)).toContain('上限')
})
test('sanitized events, no remote paths for disabled search or inherited keys', () => {
  const args = argumentsFor(false, 'schema.json')
  expect(args).toContain('read-only')
  expect(args).not.toContain('--search')
  expect(args).toContain('--ignore-user-config')
  expect(args).toContain('shell_tool')
  expect(cleanEnv()).not.toHaveProperty('OPENAI_API_KEY')
  const lines = [
    '{"type":"item.completed","item":{"type":"agent_message","text":"{\\"ok\\":true}"}}',
    '{"type":"turn.completed","usage":{"input_tokens":123}}',
  ]
  expect(parseEventStream(lines.join('\n'))).toMatchObject({
    output: { ok: true },
    usage: { input_tokens: 123 },
  })
  expect(() => parseEventStream('secret')).toThrow(/格式/)
  expect(() => parseEventStream('{"type":"error","message":"usage limit sk-private"}')).toThrow(/额度/)
})
test('agent reach filters malformed and non-public links, keeps summaries', () => {
  expect(
    entries({
      ok: true,
      items: [
        {},
        { title: 'x', url: 'http://127.0.0.1' },
        { title: 'test', url: 'https://example.org/', text: 'info' },
      ],
    }),
  ).toMatchObject([{ title: 'test', content: 'info', kind: 'summary' }])
  expect(() => entries({ ok: false })).toThrow()
})
test('failure before spawn does not consume a slot', async () => {
  const db = new DatabaseSync(':memory:')
  const p = policyFor(db, 'test', async () => 'chatgpt')
  p.update({ enabled: true, accepted: true, dailyLimit: 2 })
  const saved = process.env.XFLOW_CODEX
  process.env.XFLOW_CODEX = '/no/such/file/xflow'
  try {
    await expect(
      p.run({
        jobId: 'j',
        schema: {},
        prompt: 'hello',
        online: false,
        signal: new AbortController().signal,
        progress: () => {},
      }),
    ).rejects.toThrow()
    expect(p.settings().used).toBe(0)
  } finally {
    if (saved) process.env.XFLOW_CODEX = saved
    else delete process.env.XFLOW_CODEX
    db.close()
  }
})
