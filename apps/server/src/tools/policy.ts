import type { DatabaseSync } from 'node:sqlite'
import type { Settings } from '@xflow/contracts'
import type { Runner } from '../context'
import { login, runCodex } from './codex'
import { z } from 'zod'
const prefs = z.object({
  accepted: z.boolean(),
  enabled: z.boolean(),
  dailyLimit: z.number().int().min(1).max(1000),
})
export function policyFor(
  db: DatabaseSync,
  dir: string,
  auth = login as () => Promise<string>,
  runner: Runner = runCodex,
) {
  db.exec(`CREATE TABLE IF NOT EXISTS preferences (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS invocations (started TEXT NOT NULL, jobId TEXT);`)
  if (
    !db
      .prepare('PRAGMA table_info(invocations)')
      .all()
      .some((c) => c.name === 'jobId')
  )
    db.exec('ALTER TABLE invocations ADD COLUMN jobId TEXT')
  function settings(): Settings {
    const value = db.prepare('SELECT value FROM preferences WHERE id=1').get()?.value
    const used = Number(
      db
        .prepare("SELECT count(*) n FROM invocations WHERE date(started,'localtime')=date('now','localtime')")
        .get()!.n,
    )
    return {
      enabled: false,
      accepted: false,
      dailyLimit: 5,
      ...(value ? JSON.parse(String(value)) : {}),
      dataDir: dir,
      used,
    }
  }
  function store(value: object) {
    db.prepare('INSERT OR REPLACE INTO preferences VALUES(1,?)').run(JSON.stringify(value))
    return settings()
  }
  function update(value: unknown) {
    const next = prefs.parse({ ...settings(), ...prefs.partial().parse(value) })
    if (next.enabled && !next.accepted) throw Error('启用前请确认额度与材料发送范围')
    return store(next)
  }
  function pause(reason: string) {
    store({ ...prefs.parse(settings()), enabled: false, paused: reason })
  }
  function available() {
    const s = settings()
    if (!s.enabled || !s.accepted) throw Error(s.paused || '请先在设置中启用 AI 并确认额度风险')
    if (s.used >= s.dailyLimit) throw Error('已达到今日任务上限')
  }
  async function check() {
    available()
    if ((await auth()) !== 'chatgpt') {
      pause('请先通过 ChatGPT 登录 Codex')
      throw Error('未确认 ChatGPT 登录，已暂停 AI')
    }
    available()
  }
  const run: Runner = async (input) => {
    await check()
    input.signal?.throwIfAborted()
    function onStart() {
      available()
      db.prepare('INSERT INTO invocations(started,jobId) VALUES(?,?)').run(
        new Date().toISOString(),
        input.jobId ?? null,
      )
    }
    try {
      if (runner !== runCodex) onStart()
      return await runner({ ...input, onStart })
    } catch (e) {
      if (e instanceof Error && /额度|认证/.test(e.message)) pause(e.message)
      throw e
    }
  }
  return { check, settings, run, update, pause }
}
