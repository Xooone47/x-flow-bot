import { buildApp } from './app'
import { loadHithinkEnv } from './sources/credentials'
loadHithinkEnv()
const port = Number(process.env.XFLOW_PORT ?? 4310)
const app = buildApp({
  dir: process.env.XFLOW_DATA || 'data',
  port,
  schedule: true,
  dev: process.argv.includes('--dev'),
})
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close())
console.log('X Flow', await app.listen({ host: '127.0.0.1', port }))
