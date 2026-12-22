import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { publicText, validateUrl } from '../../apps/server/src/sources/public-http'
import { preview } from '../../apps/server/src/sources/preview'

const lookup = vi.hoisted(() => vi.fn())
vi.mock('node:dns/promises', () => ({ lookup }))
const request = vi.fn<typeof fetch>()
const url = 'https://news.example.org/article'
beforeEach(() => {
  lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }])
  vi.stubGlobal('fetch', request)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  vi.restoreAllMocks()
})

it.each([
  'ftp://host.org',
  'file:///etc/passwd',
  'https://u:p@host.org',
  'http://[::1]',
  'http://[::ffff:10.1.2.3]',
  'https://127.1',
  'http://0x7f000001',
  'http://169.254.169.254',
  'http://internal.localhost.',
  'http://[fc00::1]',
  'http://[64:ff9b::a00:1]',
  'https://example.org/?api_key=example',
])('拒绝不安全的地址 %s', (target) => {
  expect(() => validateUrl(target)).toThrow(/公开/)
})
it('同一域名的多个地址只要有一个内网地址就拒绝读取', async () => {
  lookup.mockResolvedValue([
    { address: '8.8.8.8', family: 4 },
    { address: '192.168.0.1', family: 4 },
  ])
  request.mockResolvedValue(new Response('unexpected'))
  await expect(publicText(url)).rejects.toThrow(/公开/)
})
it('逐跳验证目标并阻止重定向到内网', async () => {
  request
    .mockResolvedValueOnce(Response.redirect('http://127.0.0.1'))
    .mockResolvedValue(new Response('unexpected'))
  await expect(publicText(url)).rejects.toThrow(/公开/)
})
it('相对跳转能够读取，循环跳转受限', async () => {
  request
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: '../updated' } }))
    .mockImplementationOnce(async (target) => new Response(String(target)))
  expect(await publicText(url)).toBe('https://news.example.org/updated')
  request.mockImplementation(async () => Response.redirect(url))
  await expect(publicText(url)).rejects.toThrow(/跳转/)
})
it('响应没有长度时也限制实际读取字节数', async () => {
  request.mockResolvedValue(new Response('字'.repeat(1024 * 1024)))
  await expect(publicText(url)).rejects.toThrow(/过大/)
})
it('DNS 未返回也能结束超时请求', async () => {
  lookup.mockImplementation(() => new Promise(() => {}))
  const clock = new AbortController()
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(clock.signal)
  queueMicrotask(() => clock.abort())
  await expect(publicText(url)).rejects.toThrow(/超时/)
}, 1000)
it('预览提取正文，丢弃嵌入脚本', async () => {
  request.mockResolvedValue(
    new Response('<title>新消息</title><article><p>安全</p><script>alert(1)</script><p>文本</p></article>'),
  )
  expect(await preview(url)).toMatchObject({
    title: '新消息',
    url,
    content: '安全 文本',
    kind: 'full',
  })
})
it('没有正文时只返回可用的标题和摘要', async () => {
  request.mockResolvedValue(
    new Response('<title>消息</title><meta name="description" content="摘要"><script>bad</script>'),
  )
  expect(await preview(url)).toMatchObject({ title: '消息', content: '摘要', kind: 'summary' })
})
it('仅有标题和导航时不宣称提取到了全文', async () => {
  request.mockResolvedValue(new Response('<title>消息</title><nav>首页</nav><main><h1>消息</h1></main>'))
  expect(await preview(url)).toMatchObject({ title: '消息', content: '', kind: 'summary' })
})
it('拒绝片段中的登录凭据', () => {
  expect(() => validateUrl(url + '#access_token=example')).toThrow(/公开/)
})
