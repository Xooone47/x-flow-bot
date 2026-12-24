import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Source } from '@xflow/contracts'
import { parseFeed } from './feeds'
import { parsePage } from './static-page'
import { channels, flash, type FlashCursor } from './hithink'
import { publicDocument, validateUrl } from './public-http'

const selector = z.string().trim().min(1).max(400)
const sourceSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,100}$/)
      .refine((id) => id !== 'manual'),
    name: z.string().trim().min(1).max(120),
    type: z.enum(['rss', 'html', 'hithink']),
    url: z.string().trim().max(4096).optional(),
    enabled: z.boolean().default(false),
    interval: z.number().int().min(1).max(525600).optional(),
    selectors: z
      .object({
        item: selector,
        title: selector,
        link: selector,
        time: selector.optional(),
        content: selector.optional(),
      })
      .strict()
      .optional(),
    channel: channels.optional(),
    confirmed: z.boolean().optional(),
  })
  .strict()

export function parseSource(value: unknown): Source {
  const result = sourceSchema.safeParse(value)
  if (!result.success) throw new Error('来源配置无效，请检查名称、采集周期及提取规则')
  const source = result.data
  if (source.type === 'hithink') {
    if (!source.channel || source.url || source.selectors) throw new Error('请选择同花顺快讯栏目')
  } else {
    if (!source.url) throw new Error('请填写公开网址')
    validateUrl(source.url)
    if (source.type === 'html' && !source.selectors) throw new Error('请填写网站提取规则')
  }
  return {
    ...source,
    interval: source.interval ?? (source.type === 'html' ? 60 : source.type === 'hithink' ? 10 : 30),
  }
}

// 旧配置可含同一栏目的多个来源。保留历史 ID，优先使用已启用的采集游标。
export function primaryChannels(items: Source[]) {
  const primary = new Map<string, Source>()
  for (const item of items) {
    if (item.type !== 'hithink') continue
    const saved = primary.get(item.channel!)
    if (!saved || (!saved.enabled && item.enabled)) primary.set(item.channel!, item)
  }
  return primary
}

export function signature({ type, url, selectors, channel }: Source) {
  return createHash('sha256')
    .update(JSON.stringify([type, url, selectors, channel]))
    .digest('hex')
}

export async function collect(source: Source, cursor?: string) {
  if (source.type === 'hithink') {
    const channel = source.channel!
    const saved: Record<string, FlashCursor> = cursor ? JSON.parse(cursor) : {}
    const previous = saved[channel]
    const result = await flash(channel, previous)
    if (result.cursor) saved[channel] = result.cursor
    return {
      items: result.items,
      cursor: JSON.stringify(saved),
      canRecover: Boolean(previous),
    }
  }
  const { text, url } = await publicDocument(source.url!)
  const items = source.type === 'rss' ? parseFeed(text, url) : parsePage(text, url, source.selectors!)
  return { items, canRecover: false, cursor: undefined }
}
