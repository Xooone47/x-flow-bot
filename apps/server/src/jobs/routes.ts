import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { JobInput } from '@xflow/contracts'
import type { Policy, Submit } from '../context'
import { Queue, type Services } from './queue'

type Params = { Params: { id: string } }
export function registerJobs(app: FastifyInstance, ctx: Services, policy: Policy): Submit {
  const queue = new Queue(ctx, policy)
  app.addHook('onClose', async () => queue.close())
  app.get<{ Querystring: { messageId?: string } }>('/api/jobs', async (req) => ({
    items: queue.list(req.query.messageId),
  }))
  app.post<{ Body: JobInput }>('/api/jobs', async (req) => queue.submit(req.body))
  app.get<Params>('/api/jobs/:id', async (req) => queue.get(req.params.id))
  app.delete<Params>('/api/jobs/:id', async (req) => {
    queue.remove(req.params.id)
    return { ok: true }
  })
  app.post<Params>('/api/jobs/:id/cancel', async (req) => queue.cancel(req.params.id))
  app.get('/api/artifacts', async () => ({ items: queue.reports.list() }))
  app.post('/api/artifacts/reconcile', async () => ({ items: queue.reconcile() }))
  app.get<Params>('/api/artifacts/:id', async (req) => queue.reports.read(req.params.id))
  app.delete<Params>('/api/artifacts/:id', async (req) => {
    const { hash } = z.object({ hash: z.string().length(64) }).parse(req.body)
    queue.reports.remove(req.params.id, hash)
    ctx.notify({ type: 'jobs' })
    return { ok: true }
  })
  app.post<Params>('/api/artifacts/:id', async (req) => {
    const data = z
      .object({
        hash: z.string().length(64),
        markdown: z
          .string()
          .max(500_000)
          .refine((value) => value.trim().length > 0),
      })
      .strict()
      .parse(req.body)
    return queue.reports.save(req.params.id, data.hash, data.markdown)
  })
  return (input) => queue.submit(input)
}
