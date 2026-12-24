import type { DatabaseSync } from 'node:sqlite'
import { SourceError } from './public-http'
const day = (time: number) => Math.floor((time + 8 * 3600000) / 86400000)
export class HithinkBudget {
  private queue = Promise.resolve()
  constructor(
    private db: DatabaseSync,
    private limit = Number(process.env.XFLOW_HITHINK_DAILY_LIMIT ?? 600),
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw Error('同花顺每日请求上限应为正整数')
    db.exec(
      'CREATE TABLE IF NOT EXISTS hithink_usage(day INTEGER PRIMARY KEY,used INTEGER NOT NULL,last INTEGER NOT NULL,blocked INTEGER DEFAULT 0)',
    )
  }
  status() {
    const today = day(Date.now())
    const row = this.db.prepare('SELECT used,blocked FROM hithink_usage WHERE day=?').get(today)
    const used = Number(row?.used ?? 0)
    const blocked = Number(row?.blocked ?? 0)
    const until = used >= this.limit || blocked === -1 ? (today + 1) * 86400000 - 8 * 3600000 : blocked
    return {
      used,
      limit: this.limit,
      blockedUntil: until > Date.now() ? new Date(until).toISOString() : undefined,
      daily: used >= this.limit || blocked === -1,
    }
  }
  run<T>(call: () => Promise<T>, beforeCharge?: () => void): Promise<T> {
    const task = this.queue.then(async () => {
      beforeCharge?.()
      const { blockedUntil, daily } = this.status()
      if (blockedUntil)
        throw new SourceError(
          daily ? '同花顺今日请求额度已用完' : '同花顺限流中，暂缓请求',
          daily ? 'daily' : 'rate',
        )
      const last = Number(this.db.prepare('SELECT max(last) AS last FROM hithink_usage').get()?.last ?? 0)
      const gap = last + 1100 - Date.now()
      if (gap > 0) {
        await new Promise((resolve) => setTimeout(resolve, gap))
        beforeCharge?.()
      }
      const now = Date.now()
      this.db
        .prepare(
          'INSERT INTO hithink_usage(day,used,last) VALUES(?,1,?) ON CONFLICT(day) DO UPDATE SET used=used+1,last=excluded.last',
        )
        .run(day(now), now)
      try {
        return await call()
      } catch (error) {
        if (error instanceof SourceError && (error.policy === 'rate' || error.policy === 'daily')) {
          this.db
            .prepare('UPDATE hithink_usage SET blocked=? WHERE day=?')
            .run(error.policy === 'daily' ? -1 : Date.now() + 300000, day(now))
        }
        throw error
      }
    })
    this.queue = task.then(
      () => {},
      () => {},
    )
    return task
  }
  async stop() {
    await this.queue
  }
}
