import { z } from 'zod'
import type { Entry } from '@xflow/contracts'
import { hithinkKey } from './credentials'
import { SourceError, readLimited, validateUrl } from './public-http'
import { cleanPage, compact } from './preview'

export const channels = z.enum(['21103', '34843', '33775', '21111', '21105', '21107'])
const decimal = z.string().regex(/^\d+$/)
const fields = z.object({
  seq: decimal,
  create_time_ms: z.number().int().nonnegative().multipleOf(1000),
})
const cursorSchema = fields.extend({ channel: channels })
export type FlashCursor = z.infer<typeof cursorSchema>
const itemSchema = fields.extend({
  id: decimal,
  title: z.string(),
  summary: z.string().nullable(),
  encoded_url: z.string(),
  tags: z.array(z.object({ name: z.string() })),
  type: z.number().int().optional(),
  update_time_ms: z.number().int(),
})
const responseSchema = z.object({
  code: z.number(),
  message: z.string().optional(),
  data: z.unknown(),
})
const invalid = new SourceError('同花顺返回格式无效，未保存本批快讯')

async function requestNews(url: URL, key: string) {
  try {
    const response = await fetch(url, {
      headers: { 'X-api-key': key },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    const raw = await readLimited(response)
    if ([401, 403].includes(response.status)) throw new SourceError('同花顺凭据失效或权限不足', 'pause')
    if (response.status === 429 && !raw.includes('daily_limited'))
      throw new SourceError('同花顺请求过快，已退避', 'rate')
    const result = responseSchema.safeParse(JSON.parse(raw))
    if (!result.success) throw invalid
    const { code, message, data } = result.data
    if (code === 4001 || response.status === 429) {
      if (message === 'daily_limited') throw new SourceError('同花顺今日额度已用完', 'daily')
      throw new SourceError('同花顺请求过快，已退避', 'rate')
    }
    if (code >= 2000 && code < 3000) throw new SourceError('同花顺凭据失效或权限不足', 'pause')
    if (code !== 0 || response.status !== 200)
      throw new SourceError('同花顺请求失败，错误码 ' + code, code >= 1000 && code < 2000 ? 'pause' : 'retry')
    if (JSON.stringify(data)?.includes(key)) throw new SourceError('同花顺响应包含凭据，已暂停采集', 'pause')
    return data
  } catch (error) {
    if (error instanceof SourceError) throw error
    throw new SourceError('同花顺请求失败，请检查网络和服务状态')
  }
}

export async function article(link: string) {
  const key = hithinkKey()
  if (!key) throw new SourceError('同花顺凭据未配置', 'pause')
  const seq = new URL(link).pathname.match(/\/([a-zA-Z0-9_-]+)\.shtml$/)?.[1]
  if (!seq) throw new SourceError('快讯缺少有效的详情标识')
  const url = new URL('https://fuyao.aicubes.cn/api/news/article/detail')
  url.searchParams.set('client_type', 'WEB')
  url.searchParams.set('encoded_seq', seq)
  const result = z
    .object({
      encoded_seq: z.literal(seq),
      content: z.string(),
      author: z.string().nullish(),
      source: z.string().nullish(),
      publish_time_ms: z.number().optional(),
    })
    .safeParse(await requestNews(url, key))
  if (!result.success) throw new SourceError('同花顺详情标识或正文格式异常')
  const content = compact(cleanPage(result.data.content)('body').text())
  if (!content || content.includes(key)) throw new SourceError('正文不可用，请打开原文')
  return {
    content,
    author: result.data.author ?? undefined,
    source: result.data.source,
    publish_time_ms: result.data.publish_time_ms,
  }
}

export async function flash(channel: string, cursor?: FlashCursor) {
  const key = hithinkKey()
  if (!key) throw new SourceError('同花顺凭据未配置', 'pause')
  const last = cursor?.channel === channel ? cursorSchema.parse(cursor) : undefined
  const url = new URL('https://fuyao.aicubes.cn/api/news/flash/' + (last ? 'refresh' : 'list'))
  url.searchParams.set('tag_id', channels.parse(channel))
  url.searchParams.set('seq', last?.seq || '0')
  if (last) url.searchParams.set('create_time_ms', String(last.create_time_ms))
  const items = new Map<string, Entry>()
  let newest = last
  const batch = z.object({ items: z.array(itemSchema) }).safeParse(await requestNews(url, key))
  if (!batch.success) throw invalid
  for (const row of batch.data.items) {
    const { seq, create_time_ms, id, title, summary, encoded_url, tags, update_time_ms } = row
    validateUrl(encoded_url)
    if (
      !newest ||
      create_time_ms > newest.create_time_ms ||
      (create_time_ms === newest.create_time_ms && BigInt(seq) > BigInt(newest.seq))
    ) {
      newest = { channel: channels.parse(channel), seq, create_time_ms }
    }
    items.set(id, {
      externalId: id,
      title,
      content: summary ?? '',
      url: encoded_url,
      kind: 'summary',
      publishedAt: new Date(create_time_ms).toISOString(),
      tags: tags.map((t) => t.name),
      metadata: {
        provider: 'hithink',
        channel,
        seq,
        update_time_ms,
        type: row.type,
      },
    })
  }
  return { items: [...items.values()], cursor: newest }
}
