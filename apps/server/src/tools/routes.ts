import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { search, capabilities } from './agent-reach'
import type { policyFor } from './policy'
import { login } from './codex'
import type { Submit } from '../context'
export function registerTools(
  app: FastifyInstance,
  policy: ReturnType<typeof policyFor>,
  submit: Submit,
  auth: () => Promise<string> = login,
) {
  app.get('/api/settings', async () => policy.settings())
  app.patch('/api/settings', async (req) => policy.update(req.body))
  app.get('/api/tools', async () => {
    const [status, reach] = await Promise.all([auth(), capabilities()])
    return { ...reach, codex: status !== 'missing', auth: status }
  })
  app.post('/api/search', async (req) => {
    const data = z
      .object({ query: z.string().trim().min(1).max(500), channel: z.enum(['web', 'github', 'codex']) })
      .parse(req.body)
    if (data.channel === 'codex')
      return { job: await submit({ action: 'search', online: true, question: data.query }) }
    return { items: await search(data.channel, data.query) }
  })
}
