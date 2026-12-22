import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { buildApp } from '../apps/server/src/app'
const dir = mkdtempSync(join(tmpdir(), 'xf-e2e-'))
const app = buildApp({
  dir,
  port: 4311,
  schedule: false,
  auth: async () => 'chatgpt',
  run: async ({ signal, schema, prompt }) => {
    await wait(prompt.includes('停止此测试任务') ? 6500 : 700, undefined, { signal })
    const fields = schema.properties as Record<string, unknown>
    if (fields.claims)
      return {
        output: {
          claims: [
            {
              text: '成本降低',
              reason: '没有一手资料',
              references: [],
              conditions: '',
              missing: '',
              verdict: '无法确认',
            },
          ],
          sources: [],
        },
        visitedUrls: [],
      }
    if (fields.angles)
      return {
        output: {
          background: '背景',
          actors: '主体',
          timeline: '时间',
          support: '支持',
          opposition: '质疑',
          questions: '待查',
          angles: [{ text: '硬件成本', limits: '缺少测试条件', references: [] }],
          sources: [],
        },
        visitedUrls: [],
      }
    return {
      output: {
        summary: '独立结论',
        facts: '事实',
        statements: '当事人',
        judgments: '判断',
        inference: '推断',
        counterexamples: '反例',
        limitations: '局限',
        sources: [],
      },
      visitedUrls: [],
    }
  },
})
const streams = new Set<import('node:http').ServerResponse>()
app.server.on('request', (request, response) => {
  if (request.url !== '/api/events') return
  streams.add(response)
  response.on('close', () => streams.delete(response))
})
app.post('/test/disconnect', async () => {
  for (const stream of streams) stream.destroy()
  return { ok: true }
})
await app.listen({ host: '127.0.0.1', port: 4311 })
process.once('SIGTERM', async () => {
  await app.close()
  rmSync(dir, { recursive: true, force: true })
})
