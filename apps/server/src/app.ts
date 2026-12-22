import Fastify from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import serve from '@fastify/static'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { access } from './access'
import { openStorage } from './storage/database'
import { registerSources } from './sources/routes'
import { parseSource } from './sources/registry'
import { registerMessages } from './messages/routes'
import { registerJobs } from './jobs/routes'
import { policyFor } from './tools/policy'
import { registerTools } from './tools/routes'
import { events } from './events'
import type { Runner } from './context'
export function buildApp(options: {
  dir: string
  port: number
  schedule: boolean
  dev?: boolean
  auth?: () => Promise<string>
  run?: Runner
}) {
  const app = Fastify({ bodyLimit: 3 * 1024 * 1024 })
  access(app, options.port, !!options.dev)
  app.setErrorHandler((raw, _request, reply) => {
    const e = raw as Error & { statusCode?: number; code?: string }
    const invalid = e.name === 'ZodError' || e instanceof SyntaxError
    const internal = e.code?.startsWith('E') || e instanceof TypeError
    const message = invalid
      ? '请求格式无效，请检查输入'
      : internal
        ? '读写失败，请检查磁盘空间与权限'
        : e.message
    reply.code(e.statusCode ?? (internal ? 500 : 400)).send({ message })
  })
  // Acquire ownership before recovering interrupted jobs, even on another port.
  mkdirSync(options.dir, { recursive: true, mode: 0o700 })
  const lock = new DatabaseSync(resolve(options.dir, '.service.lock'))
  try {
    lock.exec('BEGIN EXCLUSIVE')
  } catch {
    lock.close()
    throw Error('此数据目录的后台已运行或无法加锁')
  }
  app.addHook('onClose', async () => lock.close())
  const ctx = openStorage(resolve(options.dir), events(app), parseSource)
  app.addHook('onClose', async () => ctx.db.close())
  app.get('/api/health', async () => ({ ok: true }))
  registerMessages(app, ctx)
  registerSources(app, ctx, options.schedule)
  const policy = policyFor(ctx.db, ctx.dir, options.auth, options.run)
  const submit = registerJobs(app, ctx, policy)
  registerTools(app, policy, submit, options.auth)
  const root = resolve('apps/web/dist')
  if (!options.dev && existsSync(root)) app.register(serve, { root })
  return app
}
