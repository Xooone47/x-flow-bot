import type { Source, SourceStatus } from '@xflow/contracts'
import type { Context } from '../context'
import { cleanMessages } from '../messages/retention'
import { hithinkKey } from './credentials'
import { signature } from './registry'
import { SourceError } from './public-http'
import { refresh, retry, type Run } from './refresh'
import { HithinkBudget } from './hithink-budget'

export class Scheduler {
  readonly budget: HithinkBudget
  private nextCleanup = 0
  private active = new Map<string, Promise<{ added: number }>>()
  constructor(private ctx: Context) {
    this.budget = new HithinkBudget(ctx.db)
    ctx.db.exec(
      'CREATE TABLE IF NOT EXISTS source_runs (id TEXT PRIMARY KEY, signature TEXT NOT NULL, state TEXT NOT NULL)',
    )
    ctx.db.exec('CREATE TABLE IF NOT EXISTS source_previews (signature TEXT PRIMARY KEY)')
  }

  hasPreview(source: Source) {
    return Boolean(
      this.ctx.db.prepare('SELECT 1 FROM source_previews WHERE signature=?').get(signature(source)),
    )
  }
  recordPreview(source: Source) {
    const key = signature(source)
    this.ctx.db.prepare('INSERT OR IGNORE INTO source_previews VALUES(?)').run(key)
    const run = this.run(source)
    if (run.paused) {
      const state: Run = { added: run.added, gap: run.gap, lastSuccess: run.lastSuccess }
      this.ctx.db
        .prepare('UPDATE source_runs SET state=? WHERE id=? AND signature=?')
        .run(JSON.stringify(state), source.id, key)
      this.ctx.notify({ type: 'sources', id: source.id })
    }
  }

  private run(source: Source): Run {
    const row = this.ctx.db
      .prepare('SELECT state FROM source_runs WHERE id=? AND signature=?')
      .get(source.id, signature(source))
    return row ? JSON.parse(String(row.state)) : {}
  }

  status(source: Source): SourceStatus {
    const { lastSuccess, added, gap, error, paused, retryAt } = this.run(source)
    const hithink = source.type === 'hithink'
    const configured = !hithink || Boolean(hithinkKey())
    const schedule = configured && (!hithink || (Boolean(source.confirmed) && this.hasPreview(source)))
    const next = retryAt ?? (lastSuccess ? Date.parse(lastSuccess) + source.interval * 60000 : Date.now())
    const blocked = hithink ? this.budget.status().blockedUntil : undefined
    const nextRun =
      source.enabled && !paused && schedule
        ? new Date(Math.max(next, blocked ? Date.parse(blocked) : 0)).toISOString()
        : undefined
    const capabilities = {
      preview: configured,
      refresh: configured,
      schedule,
      incremental: hithink,
      detail: hithink && configured,
      search: false,
      readUrl: false,
    }
    return {
      ...source,
      configured,
      lastSuccess,
      added,
      gap,
      error: configured ? error : '同花顺凭据未配置',
      nextRun,
      capabilities,
    }
  }

  refresh(source: Source) {
    if (source.type === 'hithink' && !hithinkKey())
      return Promise.reject(new SourceError('同花顺凭据未配置', 'pause'))
    const active = this.active.get(source.id)
    if (active) return active
    const task = this.execute(source).finally(() => this.active.delete(source.id))
    this.active.set(source.id, task)
    return task
  }

  private async execute(source: Source) {
    const previous = this.run(source)
    let run: Run
    let failure: SourceError | undefined
    try {
      run = await refresh(this.ctx, source, previous, this.budget)
      if (source.type === 'hithink' && !this.hasPreview(source)) this.recordPreview(source)
    } catch (error) {
      failure = error instanceof SourceError ? error : new SourceError('采集或保存失败，请检查来源及数据目录')
      run = retry(previous, failure)
    }
    this.ctx.db
      .prepare('INSERT OR REPLACE INTO source_runs VALUES(?,?,?)')
      .run(source.id, signature(source), JSON.stringify(run))
    this.ctx.notify({ type: 'sources', id: source.id })
    if (failure) throw failure
    return { added: run.added ?? 0 }
  }

  async tick() {
    if (Date.now() >= this.nextCleanup) {
      this.nextCleanup = Date.now() + 3600000
      cleanMessages(this.ctx)
    }
    const { items } = this.ctx.config<Source>('sources')
    const due = items.filter((source) => {
      const { nextRun } = this.status(source)
      return nextRun && Date.parse(nextRun) <= Date.now()
    })
    await Promise.allSettled(due.map((source) => this.refresh(source)))
  }

  async stop() {
    await Promise.allSettled(this.active.values())
    await this.budget.stop()
  }
}
