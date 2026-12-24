import type { Source, SourceStatus } from '@xflow/contracts'
import type { Context } from '../context'
import { retentionCutoff } from '../messages/retention'
import { identity } from '../messages/ingest'
import { collect, signature } from './registry'
import { SourceError } from './public-http'
import type { HithinkBudget } from './hithink-budget'

export type Run = Pick<SourceStatus, 'lastSuccess' | 'added' | 'error' | 'gap'> & {
  failures?: number
  retryAt?: number
  paused?: boolean
}

export function retry(run: Run, error: SourceError): Run {
  const failures = (run.failures ?? 0) + 1
  const wait = (error.policy === 'rate' ? 5 : 1) * 60000 * 2 ** Math.min(failures - 1, 8)
  const now = Date.now()
  // 日额度按上海时间的次日零点恢复。
  const day = 86400000
  const offset = 8 * 3600000
  const tomorrow = (Math.floor((now + offset) / day) + 1) * day - offset
  return {
    ...run,
    error: error.message,
    failures,
    paused: error.policy === 'pause',
    retryAt: error.policy === 'daily' ? tomorrow : now + Math.min(wait, 6 * 3600000),
  }
}

export class ScheduleCancelled extends Error {}

export async function refresh(
  ctx: Context,
  source: Source,
  previous: Run,
  budget: HithinkBudget,
  scheduled: boolean,
): Promise<Run> {
  const fetchBatch = () => collect(source, ctx.cursor(source.id))
  function currentSource() {
    const { items, group } = ctx.config<Source>('sources')
    const current = items.find((item) => item.id === source.id)
    if (
      scheduled &&
      source.type === 'hithink' &&
      (group?.enabled === false ||
        !current?.enabled ||
        !current.confirmed ||
        signature(current) !== signature(source))
    )
      throw new ScheduleCancelled()
    return current
  }
  const batch = await (source.type === 'hithink'
    ? budget.run(fetchBatch, scheduled ? currentSource : undefined)
    : fetchBatch())
  const current = currentSource()
  if (!current || signature(current) !== signature(source) || (source.enabled && !current.enabled)) {
    throw new SourceError('来源已停用、删除或修改，本批次未保存')
  }
  const cutoff = retentionCutoff()
  const expired = ctx.db.prepare('SELECT 1 FROM expired_undated WHERE sourceId=? AND identity=?')
  const items = batch.items.filter((item) =>
    item.publishedAt ? item.publishedAt >= cutoff : !expired.get(current.id, identity(item)),
  )
  const { added } = ctx.ingest(current.id, current.name, items, batch.cursor)
  const lastSuccess = new Date().toISOString()
  let gap = previous.gap
  if (
    !batch.canRecover &&
    previous.lastSuccess &&
    Date.now() - Date.parse(previous.lastSuccess) > source.interval * 60000 + 30000
  ) {
    gap = previous.lastSuccess + ' 至 ' + lastSuccess + ' 可能漏采'
  }
  return { added, lastSuccess, gap }
}
