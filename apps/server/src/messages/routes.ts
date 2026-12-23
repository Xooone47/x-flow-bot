import type { FastifyInstance } from 'fastify'
import type { openStorage } from '../storage/database'
import { z } from 'zod'
import { preview, validateUrl } from '../sources/preview'
import { query, statePatch } from './query'
const entry = z.object({
  title: z.string().trim().min(1).max(5000),
  content: z.string().max(2000000).optional(),
  url: z.string().max(4096).optional(),
  author: z.string().optional(),
  publishedAt: z.string().datetime({ offset: true }).optional(),
  kind: z.enum(['summary', 'full', 'excerpt']).default('excerpt'),
  tags: z.array(z.string().max(200)).max(100).optional(),
})
export function registerMessages(app: FastifyInstance, ctx: ReturnType<typeof openStorage>) {
  app.post('/api/links/preview', (req) =>
    preview(z.object({ url: z.string().max(4096) }).parse(req.body).url),
  )
  app.post('/api/messages', async (req) => {
    const item = entry.parse(req.body)
    if (item.url) validateUrl(item.url)
    const result = ctx.ingest('manual', '手动收录', [item])
    return ctx.message(result.ids[0])
  })
  app.get('/api/messages', async (req) => ctx.list(query.parse(req.query)))
  app.post('/api/messages/missing', async (req) => {
    const { ids } = z.object({ ids: z.array(z.string()) }).parse(req.body)
    return ctx.db
      .prepare('SELECT value FROM json_each(?) WHERE value NOT IN (SELECT id FROM messages)')
      .all(JSON.stringify(ids))
      .map((row) => row.value)
  })
  app.get<{ Params: { id: string } }>('/api/messages/:id', async (req) => ctx.message(req.params.id))
  app.patch<{ Params: { id: string } }>('/api/messages/:id/state', async (req) =>
    ctx.state(req.params.id, statePatch.parse(req.body)),
  )
  app.get('/api/topics', async () => ctx.config('topics'))
  app.put('/api/topics', async (req) =>
    ctx.saveConfig('topics', z.object({ revision: z.string(), items: z.array(z.unknown()) }).parse(req.body)),
  )
}
