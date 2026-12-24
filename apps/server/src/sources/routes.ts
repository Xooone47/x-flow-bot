import type { FastifyInstance } from 'fastify'
import { hithinkChannels, type Source } from '@xflow/contracts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { groupSchema } from '../storage/config'
import { recentFlashes } from '../messages/query'
import type { Context } from '../context'
import { collect, parseSource, primaryChannels, signature } from './registry'
import { Scheduler } from './scheduler'
import { article, channels } from './hithink'
import { hithinkKey } from './credentials'
import type { Message } from '@xflow/contracts'

function sourceInput(input: unknown) {
  if (!input || typeof input !== 'object') throw new Error('来源配置无效')
  const data = { ...input } as Record<string, unknown>
  for (const key of [
    'lastSuccess',
    'nextRun',
    'error',
    'added',
    'gap',
    'configured',
    'capabilities',
    'previewed',
  ])
    delete data[key]
  return parseSource(data)
}

type Params = { id: string }

export function registerSources(app: FastifyInstance, ctx: Context, schedule: boolean): void {
  const scheduler = new Scheduler(ctx)
  const config = () => ctx.config<Source>('sources')
  const status = () => {
    const current = config()
    const primary = primaryChannels(current.items)
    return {
      ...current,
      items: current.items
        .filter((item) => item.type !== 'hithink' || primary.get(item.channel!) === item)
        .map((item) => scheduler.status(item, current.group?.enabled)),
      hithink: scheduler.budget.status(),
    }
  }
  function save(items: Source[], revision: string, renamed?: Source, group = config().group) {
    ctx.saveConfig('sources', {
      items,
      revision,
      group: items.some((item) => item.type === 'hithink') ? group : undefined,
    })
    if (renamed)
      ctx.db.prepare('UPDATE messages SET sourceName=? WHERE sourceId=?').run(renamed.name, renamed.id)
    ctx.notify({ type: 'sources' })
    return status()
  }
  app.get('/api/sources', async () => status())
  app.get('/api/sources/hithink/recent', async () => recentFlashes(ctx.db))
  app.delete<{ Querystring: { revision: string } }>('/api/sources/hithink/group', async ({ query }) =>
    save(
      config().items.filter((item) => item.type !== 'hithink'),
      query.revision,
    ),
  )
  app.put('/api/sources/hithink/group', async ({ body }) => {
    const {
      revision,
      interval,
      channels: selected,
      confirmed,
      ...group
    } = groupSchema
      .extend({
        revision: z.string(),
        interval: z.number().int().min(1).max(525600),
        channels: z.array(channels).max(channels.options.length),
        confirmed: z.boolean(),
      })
      .parse(body)
    const { items } = config()
    const existing = items.filter((item) => item.type === 'hithink')
    if ((!existing.length || group.enabled) && !selected.length) throw Error('请选择订阅栏目')
    for (const channel of new Set(selected)) {
      if (!existing.some((item) => item.channel === channel)) {
        const item: Source = {
          id: randomUUID(),
          name: '同花顺 · ' + hithinkChannels[channel],
          type: 'hithink',
          channel,
          interval,
          enabled: false,
        }
        existing.push(item)
        items.push(item)
      }
    }
    const primary = primaryChannels(existing)
    for (const item of existing) {
      item.interval = interval
      item.enabled = primary.get(item.channel!) === item && selected.includes(channels.parse(item.channel))
      if (!item.enabled) continue
      if (group.enabled && !confirmed) throw Error('请先确认同花顺额度和频率限制')
      if (group.enabled && !scheduler.hasPreview(item)) throw Error('请先试读' + item.name)
      item.confirmed = confirmed
    }
    // 全部停用时仍让原主来源排在重复项之前，重新订阅可沿用同一个游标。
    const duplicates = new Set(existing.filter((item) => primary.get(item.channel!) !== item))
    return save([...items.filter((item) => !duplicates.has(item)), ...duplicates], revision, undefined, group)
  })
  app.post<{ Body: Source }>('/api/sources/preview', async ({ body }) => {
    const source = sourceInput({ ...body, id: body?.id || 'preview' })
    if (source.type === 'hithink' && !hithinkKey()) throw Error('同花顺凭据未配置')
    const { items } = await (source.type === 'hithink'
      ? scheduler.budget.run(() => collect(source))
      : collect(source))
    scheduler.recordPreview(source)
    ctx.notify({ type: 'sources' })
    return { items: items.slice(0, 10) }
  })
  const loading = new Map<string, Promise<Message>>()
  async function loadArticle(id: string) {
    const item = ctx.message(id)
    if (item.metadata?.provider !== 'hithink' || !item.url || !item.externalId)
      throw Error('仅支持同花顺快讯')
    if (item.kind === 'full') return item
    if (!hithinkKey()) throw Error('同花顺凭据未配置')
    const { content, author, source, publish_time_ms } = await scheduler.budget.run(() => article(item.url!))
    const current = ctx.message(id)
    if (item.revision !== current.revision) throw Error('快讯已更新，请重新打开')
    ctx.ingest(item.sourceId, current.sourceName, [
      {
        externalId: item.externalId,
        title: item.title,
        url: item.url,
        tags: item.tags,
        publishedAt: item.publishedAt,
        content,
        author,
        kind: 'full',
        metadata: { ...item.metadata, source, publish_time_ms },
      },
    ])
    return ctx.message(id)
  }
  app.post<{ Params: Params }>('/api/messages/:id/hithink-detail', async ({ params: { id } }) => {
    const active = loading.get(id)
    if (active) return active
    const task = loadArticle(id).finally(() => {
      loading.delete(id)
      ctx.notify({ type: 'sources' })
    })
    loading.set(id, task)
    return task
  })
  app.put<{ Params: Params; Body: { source: Source; revision: string } }>(
    '/api/sources/:id',
    async ({ params, body }) => {
      const source = sourceInput(body?.source)
      if (source.id !== params.id) throw new Error('来源 ID 不匹配')
      if (source.type === 'hithink' && source.enabled && !source.confirmed)
        throw Error('请先确认同花顺额度和频率限制')
      const { items } = config()
      if (
        source.type === 'hithink' &&
        items.some(
          (item) => item.id !== source.id && item.type === 'hithink' && item.channel === source.channel,
        )
      )
        throw Error('同花顺栏目已存在，请在采集栏目中修改')
      const index = items.findIndex((item) => item.id === params.id)
      const old = items[index]
      if (
        source.enabled &&
        (!old?.enabled || signature(old) !== signature(source)) &&
        !scheduler.hasPreview(source)
      ) {
        throw new Error('请先试读当前来源，再确认启用')
      }
      if (index < 0) items.push(source)
      else items[index] = source
      return save(items, body.revision, old && old.name !== source.name ? source : undefined)
    },
  )
  app.delete<{ Params: Params; Querystring: { revision: string } }>(
    '/api/sources/:id',
    async ({ params, query }) => {
      return save(
        config().items.filter((item) => item.id !== params.id),
        query.revision,
      )
    },
  )
  app.post<{ Params: Params }>('/api/sources/:id/refresh', async ({ params }) => {
    const source = config().items.find((item) => item.id === params.id)
    if (!source) throw Object.assign(new Error('来源不存在'), { statusCode: 404 })
    return scheduler.refresh(source)
  })
  if (schedule) {
    const tick = () => scheduler.tick().catch(() => app.log.error('无法计算采集计划，请检查数据目录'))
    let timer: NodeJS.Timeout
    app.addHook('onReady', async () => {
      timer = setInterval(tick, 15000).unref()
      void tick()
    })
    app.addHook('onClose', async () => {
      clearInterval(timer)
      await scheduler.stop()
    })
  }
}
