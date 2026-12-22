import type { FastifyInstance } from 'fastify'
export function access(app: FastifyInstance, port: number, dev: boolean) {
  const hosts = new Set([port, ...(dev ? [5173] : [])].flatMap((p) => ['localhost:' + p, '127.0.0.1:' + p]))
  app.addHook('onRequest', async (req, res) => {
    const { host, origin } = req.headers
    res.headers({
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Cache-Control': 'no-store',
    })
    if (!dev)
      res.header(
        'Content-Security-Policy',
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'",
      )
    if (
      !host ||
      !hosts.has(host) ||
      (origin !== undefined ? origin !== 'http://' + host : !['GET', 'HEAD'].includes(req.method)) ||
      (req.headers['sec-fetch-site'] === 'cross-site' && req.url.startsWith('/api/'))
    ) {
      return res.code(403).send({ message: '仅允许本机工作台访问' })
    }
  })
}
