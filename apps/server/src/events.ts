import type { ServerResponse } from 'node:http'
import type { FastifyInstance } from 'fastify'
import type { Notice } from '@xflow/contracts'
export function events(app: FastifyInstance) {
  const clients = new Set<ServerResponse>()
  app.get('/api/events', (req, reply) => {
    reply.hijack()
    const res = reply.raw
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    })
    res.write(': connected\n\n')
    clients.add(res)
    res.on('close', () => clients.delete(res))
  })
  const timer = setInterval(() => {
    for (const client of clients) client.write(': alive\n\n')
  }, 20000).unref()
  app.addHook('preClose', async () => {
    clearInterval(timer)
    for (const client of clients) client.end()
  })
  return (value: Notice) => {
    for (const client of clients) client.write('data: ' + JSON.stringify(value) + '\n\n')
  }
}
