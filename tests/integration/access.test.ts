import { test, expect } from 'vitest'
import Fastify from 'fastify'
import { access } from '../../apps/server/src/access'
test('only same-site local UI and intentional requests', async () => {
  const app = Fastify()
  access(app, 4310, false)
  app.all('/api/test', async () => ({ ok: true }))
  const send = (host: string, origin?: string, method: 'GET' | 'POST' = 'GET') =>
    app.inject({ method, url: '/api/test', headers: { host, ...(origin ? { origin } : {}) } })
  const local = '127.0.0.1:4310'
  expect((await send(local)).statusCode).toBe(200)
  expect((await send('bad.test:4310')).statusCode).toBe(403)
  expect((await send(local, 'https://bad.test')).statusCode).toBe(403)
  expect((await send(local, undefined, 'POST')).statusCode).toBe(403)
  expect((await send(local, 'http://' + local, 'POST')).statusCode).toBe(200)
  await app.close()
})
