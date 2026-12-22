import { lookup } from 'node:dns/promises'
import { once } from 'node:events'
import { isIP } from 'node:net'
import { Agent, buildConnector } from 'undici'
import ipaddr from 'ipaddr.js'

export class SourceError extends Error {
  constructor(
    message: string,
    public policy: 'retry' | 'pause' | 'rate' | 'daily' = 'retry',
  ) {
    super(message)
  }
}

const unsafe = () => new SourceError('仅可读取不含凭据的公开 HTTP 或 HTTPS 地址', 'pause')

function requirePublic(address: string) {
  const ip = ipaddr.parse(address)
  if (ip.range() !== 'unicast' || (ip.kind() === 'ipv6' && (ip.toByteArray()[0] & 0xe0) !== 0x20))
    throw unsafe()
}

function hostOf(url: URL) {
  return url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
}

export function validateUrl(value: string): void {
  const url = URL.parse(value)
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw unsafe()
  const host = hostOf(url)
  if (isIP(host)) requirePublic(host)
  else if (!host.includes('.') || /\.(localhost|local|internal|lan)$/.test(host)) throw unsafe()
  const fragment = new URLSearchParams(url.hash.slice(1).split('?').pop())
  for (const key of [...url.searchParams.keys(), ...fragment.keys()]) {
    if (/(^|[-_])(token|secret|key|signature|auth|password|credential)$|apikey|accesstoken/i.test(key))
      throw unsafe()
  }
}

async function dispatcherFor(url: URL, signal: AbortSignal) {
  const host = hostOf(url)
  const addresses = isIP(host)
    ? [{ address: host }]
    : await Promise.race([
        lookup(host, { all: true, order: 'ipv4first' }),
        once(signal, 'abort').then(() => {
          throw new SourceError('读取超时')
        }),
      ])
  if (!addresses.length) throw unsafe()
  for (const { address } of addresses) requirePublic(address)
  const target = addresses[0].address
  const connect = buildConnector({ timeout: 8000 })
  // 固定已校验的 IP，保留原始 Host 和 TLS 服务器名，避免连接时二次解析。
  return new Agent({
    connect(options, callback) {
      connect({ ...options, hostname: target }, (err, socket) => {
        if (err) return callback(err, null)
        if (socket.remoteAddress !== target) {
          socket.destroy()
          return callback(unsafe(), null)
        }
        callback(null, socket)
      })
    },
  })
}

export async function readLimited(response: Response) {
  const max = 2 * 1024 * 1024
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) {
      await reader.cancel()
      throw new SourceError('响应过大（上限 2 MiB）')
    }
    chunks.push(value)
  }
  const encoding = response.headers.get('content-type')?.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1]
  return new TextDecoder(encoding).decode(Buffer.concat(chunks))
}

export async function publicDocument(value: string) {
  const signal = AbortSignal.timeout(10000)
  let current = value
  try {
    for (let hop = 0; hop <= 4; hop++) {
      validateUrl(current)
      signal.throwIfAborted()
      const url = new URL(current)
      const dispatcher = await dispatcherFor(url, signal)
      try {
        const options = { dispatcher, signal, redirect: 'manual' as const }
        const response = await fetch(url, options)
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location = response.headers.get('location')
          if (!location) throw new SourceError('跳转地址为空')
          current = new URL(location, url).href
          continue
        }
        if (response.status === 429) throw new SourceError('访问受限，请稍后重试', 'rate')
        if (!response.ok) throw new SourceError('网页读取失败 HTTP ' + response.status)
        const type = response.headers.get('content-type')?.split(';')[0].trim()
        if (type && !/^text\/|(?:xml|json)$/i.test(type)) throw new SourceError('仅支持文本页面和订阅')
        return { url: url.href, text: await readLimited(response) }
      } finally {
        await dispatcher.destroy()
      }
    }
    throw new SourceError('跳转次数过多')
  } catch (error) {
    if (signal.aborted) throw new SourceError('读取超时')
    if (error instanceof SourceError) throw error
    throw new SourceError('无法读取公开页面，请检查地址和网络')
  }
}

export async function publicText(url: string): Promise<string> {
  return (await publicDocument(url)).text
}
