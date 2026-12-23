import { afterEach, expect, test, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildApp } from '../../apps/server/src/app'
const dir = mkdtempSync(join(tmpdir(), 'xflow-'))
const run = vi.fn(async () => ({
  output: {
    sources: [],
    summary: '没有一手资料',
    facts: '消息待核实',
    statements: '缺少出处',
    judgments: '暂无',
    inference: '无',
    counterexamples: '暂无',
    limitations: '缺少原文',
  },
  visitedUrls: [],
}))
const open = () => buildApp({ dir, schedule: false, port: 4310, auth: async () => 'chatgpt', run })
let app: ReturnType<typeof open>
const headers = { host: '127.0.0.1:4310', origin: 'http://127.0.0.1:4310' }
afterEach(async () => {
  await app.close()
  rmSync(dir, { recursive: true, force: true })
})
test('hand capture to supervised report survives full restart', async () => {
  app = open()
  expect(() => open()).toThrow(/已运行/)
  const post = async (url: string, payload: object) =>
    app.inject({ method: 'POST', url: '/api/' + url, headers, payload })
  const item = (await post('messages', { title: '推理成本', content: '下降 80%' })).json()
  expect(item.revision).toBe(1)
  const input = { action: 'research', messageId: item.id, revision: item.revision }
  expect((await post('jobs', input)).statusCode).toBe(400)
  expect(run).not.toHaveBeenCalled()
  await app.inject({
    method: 'PATCH',
    url: '/api/settings',
    headers,
    payload: { accepted: true, enabled: true, dailyLimit: 1 },
  })
  const task = (await post('jobs', input)).json()
  await vi.waitFor(async () =>
    expect((await app.inject({ url: '/api/jobs/' + task.id, headers })).json().status).toBe('success'),
  )
  await app.close()
  app = open()
  const page = (await app.inject({ url: '/api/messages', headers })).json()
  expect(page.items[0].hasResearch).toBe(true)
  expect((await post('messages/missing', { ids: [item.id, 'expired'] })).json()).toEqual(['expired'])
  expect((await post('jobs', input)).json().id).toBe(task.id)
  expect(run).toHaveBeenCalledTimes(1)
  expect((await post('jobs', { ...input, regenerate: true })).statusCode).toBe(400)
})
