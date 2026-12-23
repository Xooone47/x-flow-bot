import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import Fastify, { type FastifyInstance } from 'fastify'
import type { Job, JobInput, Message } from '@xflow/contracts'
import type { Runner, Policy } from '../../apps/server/src/context'
import { registerJobs } from '../../apps/server/src/jobs/routes'
import { Reports } from '../../apps/server/src/research/artifacts'
import { buildApp } from '../../apps/server/src/app'

const search: JobInput = { action: 'search', question: '开放模型', online: true }
const research: JobInput = { action: 'research', messageId: 'a', revision: 1, question: '硬件消耗？' }
const output = {
  summary: '低',
  facts: '需核验',
  statements: '厂商',
  judgments: '无',
  inference: '尚不确定',
  counterexamples: '旧设备',
  limitations: '仅 A 型硬件',
  sources: [],
}
const first: Message = {
  id: 'a',
  sourceId: 's',
  sourceName: '新闻',
  revision: 1,
  title: '算力',
  content: '旧摘录',
  tags: ['标签'],
  topics: [],
  favorite: false,
  createdAt: new Date().toISOString(),
}
let db: DatabaseSync, dir: string, app: FastifyInstance
let message: Message
const run = vi.fn<Runner>()
const check = vi.fn<Policy['check']>()
const notify = vi.fn()
it('恢复的外部文件即使复用任务 ID 也不能带入其他消息的材料', async () => {
  run.mockResolvedValue({ output, visitedUrls: [] })
  const saved = await until((await submit(research)).id, 'success')
  const foreign = new Reports(db, dir).create(
    {
      title: '其他消息',
      jobId: saved.id,
      messageId: 'b',
      revision: 1,
      createdAt: first.createdAt,
      citations: [],
      question: '无',
    },
    '其他消息的内容',
  )
  const res = await app.inject({
    method: 'POST',
    url: '/api/jobs',
    payload: { ...research, parentId: foreign.id },
  })
  expect(res.statusCode).toBe(400)
  expect(run).toHaveBeenCalledTimes(1)
})
it('公开链接与相邻的作者帐号不会误判成链接凭据', async () => {
  message = { ...message, url: 'https://example.org', author: '@official' }
  run.mockResolvedValue({ output, visitedUrls: [] })
  await until((await submit(research)).id, 'success')
})
it('从检索收录日期精度的来源，研究后离线重开，复用成果不额外扣减今日调用次数', async () => {
  const source = {
    title: '官方报告',
    url: 'https://example.org/release',
    type: '原始材料',
    excerpt: '正式发布',
    publishedAt: '2026-03-12',
  }
  run
    .mockResolvedValueOnce({ output: { sources: [source] }, visitedUrls: [source.url] })
    .mockResolvedValueOnce({ output, visitedUrls: [] })
  const headers = { host: '127.0.0.1:4310', origin: 'http://127.0.0.1:4310' }
  const options = {
    dir: join(dir, 'service'),
    dev: true,
    port: 4310,
    schedule: false,
    run,
    auth: async () => 'chatgpt',
  }
  let server = buildApp(options)
  const call = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => {
    const response = await server.inject({ method, url: '/api/' + url, headers, payload })
    expect(response.statusCode, response.body).toBe(200)
    return response.json()
  }
  try {
    await call('PATCH', 'settings', { accepted: true, enabled: true, dailyLimit: 2 })
    const { job } = await call('POST', 'search', { channel: 'codex', query: '发布' })
    const done = await call('GET', 'jobs/' + job.id)
    const entry = await call('POST', 'messages', done.result.entries[0])
    expect(entry).toMatchObject({ url: source.url, kind: 'summary' })
    const request = { ...research, messageId: entry.id, revision: entry.revision }
    const task = await call('POST', 'jobs', request)
    const saved = await call('GET', 'jobs/' + task.id)
    expect(saved.status).toBe('success')
    expect((await call('GET', 'messages/' + entry.id)).hasResearch).toBe(true)
    await server.close()
    server = buildApp({ ...options, auth: async () => 'none' })
    expect((await call('GET', 'artifacts/' + saved.artifactId)).markdown).toContain(research.question)
    expect((await call('POST', 'jobs', request)).id).toBe(task.id)
    expect((await call('GET', 'settings')).used).toBe(2)
    expect(run).toHaveBeenCalledTimes(2)
  } finally {
    await server.close()
  }
})
function pendingRun() {
  type Value = Awaited<ReturnType<Runner>>
  let resolve!: (x: Value) => void
  const promise = new Promise<Value>((done) => {
    resolve = done
  })
  return { resolve, promise }
}
function start() {
  app = Fastify()
  registerJobs(
    app,
    { db, dir, message: (id: string) => ({ ...message, id }), notify },
    { check, pause: vi.fn(), run },
  )
}
beforeEach(() => {
  message = { ...first }
  db = new DatabaseSync(':memory:')
  dir = mkdtempSync(join(tmpdir(), 'jobs-'))
  run.mockReset().mockResolvedValue({ output: { sources: [] }, visitedUrls: [] })
  check.mockReset().mockResolvedValue(undefined)
  notify.mockClear()
  start()
})
afterEach(async () => {
  vi.useRealTimers()
  await app.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})
it('材料含认证头时不排队，工具输出的认证头不能进入页面或报告', async () => {
  message = { ...message, content: 'Authorization: Bearer [omitted]' }
  const blocked = await app.inject({ method: 'POST', url: '/api/jobs', payload: research })
  expect(blocked.statusCode).toBe(400)
  expect(run).not.toHaveBeenCalled()
  message = first
  run.mockResolvedValueOnce({ output: { ...output, summary: 'Cookie: [omitted]' }, visitedUrls: [] })
  const failed = await until((await submit(research)).id, 'failed')
  expect(JSON.stringify(failed)).not.toContain('omitted')
  expect((await app.inject('/api/artifacts')).json().items).toEqual([])
})
async function submit(payload: JobInput): Promise<Job> {
  const res = await app.inject({ method: 'POST', url: '/api/jobs', payload })
  expect(res.statusCode, res.body).toBeLessThan(300)
  return res.json()
}
async function get(id: string): Promise<Job> {
  return (await app.inject('/api/jobs/' + id)).json()
}
async function until(id: string, status: Job['status']) {
  await vi.waitFor(async () => expect((await get(id)).status).toBe(status), { interval: 5 })
  return get(id)
}

it('删除任务保留报告，运行中和排队中的任务不能删除', async () => {
  run.mockResolvedValueOnce({ output, visitedUrls: [] })
  const done = await until((await submit(research)).id, 'success')
  const remove = (id: string) => app.inject({ method: 'DELETE', url: '/api/jobs/' + id })
  expect((await remove(done.id)).statusCode).toBe(200)
  expect((await app.inject('/api/jobs/' + done.id)).statusCode).toBe(404)
  expect((await app.inject('/api/artifacts/' + done.artifactId)).json().markdown).toContain('低')
  const pending = pendingRun()
  run.mockReturnValueOnce(pending.promise)
  const running = await until((await submit(search)).id, 'running')
  const waiting = await submit(research)
  for (const id of [running.id, waiting.id]) expect((await remove(id)).statusCode).toBe(409)
  pending.resolve({ output: { sources: [] }, visitedUrls: [] })
})

it.each(['任务', '报告'])('追问运行期间删除父%s仍能保存结果和原版本关系', async (kind) => {
  run.mockResolvedValueOnce({ output, visitedUrls: [] })
  const parent = await until((await submit(research)).id, 'success')
  const file = new Reports(db, dir).read(parent.artifactId!)
  const pending = pendingRun()
  run.mockReturnValueOnce(pending.promise)
  const child = await submit({ ...research, parentId: kind === '任务' ? parent.id : file.id })
  await until(child.id, 'running')
  const deleted = await app.inject({
    method: 'DELETE',
    url: kind === '任务' ? '/api/jobs/' + parent.id : '/api/artifacts/' + file.id,
    payload: kind === '报告' ? { hash: file.hash } : undefined,
  })
  expect(deleted.statusCode).toBe(200)
  pending.resolve({ output, visitedUrls: [] })
  const saved = await until(child.id, 'success')
  expect((await app.inject('/api/artifacts/' + saved.artifactId)).json().parentId).toBe(file.id)
})

it('按版本删除报告，保留任务，最后一版删除后不再复用已删报告', async () => {
  run.mockResolvedValue({ output, visitedUrls: [] })
  const done = await until((await submit(research)).id, 'success')
  const reports = new Reports(db, dir)
  const first = reports.read(done.artifactId!)
  const second = reports.save(first.id, first.hash, '新版').report
  const remove = (id: string, hash: string) =>
    app.inject({ method: 'DELETE', url: '/api/artifacts/' + id, payload: { hash } })
  expect((await remove(first.id, '0'.repeat(64))).statusCode).toBe(409)
  expect((await remove(first.id, first.hash)).statusCode).toBe(200)
  expect((await get(done.id)).artifactId).toBe(second.id)
  expect((await remove(second.id, second.hash)).statusCode).toBe(200)
  expect(new Reports(db, dir).list()).toEqual([])
  expect(await get(done.id)).toMatchObject({ status: 'success', id: done.id })
  expect((await get(done.id)).artifactId).toBeUndefined()
  expect((await submit(research)).id).not.toBe(done.id)
})

it('双击复用执行中的任务，历史复用不占额度，主动重新生成才执行', async () => {
  const pending = pendingRun()
  run.mockImplementationOnce(async ({ progress }) => {
    progress('正在检索')
    return pending.promise
  })
  const [a, b] = await Promise.all([submit(search), submit(search)])
  expect(b.id).toBe(a.id)
  expect((await until(a.id, 'running')).step).toBe('正在检索')
  pending.resolve({ output: { sources: [] }, visitedUrls: [], usage: { input_tokens: 12 } })
  expect((await until(a.id, 'success')).usage).toEqual({ input_tokens: 12 })
  check.mockRejectedValueOnce(new Error('日上限'))
  expect((await submit(search)).id).toBe(a.id)
  expect(run).toHaveBeenCalledTimes(1)
  check.mockReset().mockResolvedValue(undefined)
  const c = await submit({ ...search, regenerate: true })
  expect(c.id).not.toBe(a.id)
  await until(c.id, 'success')
  expect(run).toHaveBeenCalledTimes(2)
  expect(notify).toHaveBeenCalledWith({ type: 'jobs', id: a.id })
})

it('串行执行，取消后发送中止信号且不能保存迟到报告', async () => {
  const pending = pendingRun()
  run.mockReturnValueOnce(pending.promise)
  const a = await submit(research)
  const b = await submit(search)
  expect((await get(b.id)).status).toBe('queued')
  expect(run).toHaveBeenCalledTimes(1)
  await app.inject({ method: 'POST', url: '/api/jobs/' + a.id + '/cancel' })
  expect(run.mock.calls[0][0].signal.aborted).toBe(true)
  pending.resolve({ output, visitedUrls: [] })
  await until(b.id, 'success')
  expect((await get(a.id)).status).toBe('cancelled')
  expect((await app.inject('/api/artifacts')).json().items).toEqual([])
})

it('执行前再次检查日上限，已排队的任务不能绕过权限暂停', async () => {
  const pending = pendingRun()
  run.mockReturnValueOnce(pending.promise)
  await submit(search)
  const b = await submit(research)
  check.mockRejectedValue(new Error('日上限'))
  pending.resolve({ output: { sources: [] }, visitedUrls: [] })
  const failed = await until(b.id, 'failed')
  expect(failed.error).toContain('日上限')
  expect(failed.startedAt).toBeUndefined()
  expect(run).toHaveBeenCalledTimes(1)
})

it('研究十五分钟超时停止且不自动重试', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  run.mockImplementationOnce(
    ({ signal }) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('abort')))),
  )
  const a = await submit(research)
  await vi.advanceTimersByTimeAsync(15 * 60 * 1000)
  expect((await get(a.id)).status).toBe('failed')
  expect(run.mock.calls[0][0].signal.aborted).toBe(true)
  expect(run).toHaveBeenCalledTimes(1)
})

it('重启保留完成记录，中断未完成任务，已写入报告可以自动重新关联', async () => {
  const done = await submit(search)
  await until(done.id, 'success')
  run.mockResolvedValueOnce({ output, visitedUrls: [] })
  const a = await submit(research)
  const saved = await until(a.id, 'success')
  await app.close()
  db.exec(
    "DELETE FROM artifacts; UPDATE jobs SET status='running', payload=json_remove(json_set(payload,'$.status','running'),'$.result','$.artifactId') WHERE action='research'",
  )
  start()
  expect((await get(a.id)).artifactId).toBe(saved.artifactId)
  expect((await get(done.id)).status).toBe('success')
  const pending = pendingRun()
  run.mockReturnValueOnce(pending.promise)
  const x = await submit({ ...search, question: '二次检索' })
  const y = await submit({ ...research, question: '等待' })
  await app.close()
  pending.resolve({ output: { sources: [] }, visitedUrls: [] })
  start()
  expect((await get(x.id)).status).toBe('interrupted')
  expect((await get(y.id)).status).toBe('interrupted')
  expect(run).toHaveBeenCalledTimes(3)
})

it('手动扫描不会改变运行中或等待中的任务，排队时保留提交的修订', async () => {
  const pending = pendingRun()
  run.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ output, visitedUrls: [] })
  const a = await submit(search)
  const b = await submit(research)
  message = { ...message, revision: 2, content: '已更新' }
  await app.inject({ method: 'POST', url: '/api/artifacts/reconcile' })
  expect((await get(a.id)).status).toBe('running')
  expect((await get(b.id)).status).toBe('queued')
  pending.resolve({ output: { sources: [] }, visitedUrls: [] })
  const old = await until(b.id, 'success')
  expect(old.original).toMatchObject({ title: first.title, excerpt: '旧摘录', capturedAt: first.createdAt })
  expect(run.mock.calls[1][0].prompt).toContain('旧摘录')
  expect(run.mock.calls[1][0].prompt).not.toContain('已更新')
})

it('选择具体证据不会带入其他来源或全部历史，手动保存后可对指定版本追问', async () => {
  const one = {
    title: '来源一',
    url: 'https://example.org/a',
    excerpt: 'A 证据',
    type: '原始材料',
    publishedAt: '',
  }
  const two = { ...one, title: '来源二', url: 'https://example.org/b', excerpt: 'B 证据' }
  run
    .mockResolvedValueOnce({ output: { ...output, sources: [one, two] }, visitedUrls: [one.url, two.url] })
    .mockResolvedValue({ output, visitedUrls: [] })
  const job = await until((await submit({ ...research, online: true })).id, 'success')
  const diskPath = join(dir, (await app.inject('/api/artifacts/' + job.artifactId)).json().path)
  const body = readFileSync(diskPath, 'utf8')
  writeFileSync(diskPath, body.replace('B 证据', '未选择的新证据'))
  const next = await submit({ ...research, materialIds: [job.id + ':1'] })
  writeFileSync(diskPath, body)
  await until(next.id, 'success')
  expect(run.mock.calls[1][0].prompt).toContain('B 证据')
  expect(run.mock.calls[1][0].prompt).not.toContain('A 证据')
  expect(run.mock.calls[1][0].prompt).not.toContain('仅 A 型硬件')
  const path = '/api/artifacts/' + job.artifactId
  const original = (await app.inject(path)).json()
  const { report } = (
    await app.inject({
      method: 'POST',
      url: path,
      payload: { hash: original.hash, markdown: '    手动保存的修改\n' },
    })
  ).json()
  expect(report.markdown).toBe('    手动保存的修改\n')
  const follow = await submit({ ...research, parentId: report.id })
  const saved = await until(follow.id, 'success')
  expect(run.mock.calls[2][0].prompt).toContain('手动保存的修改')
  expect((await app.inject('/api/artifacts/' + saved.artifactId)).json().parentId).toBe(report.id)
})

it('修订与父报告独立绑定，跨消息材料被拒绝，默认不发送旧材料', async () => {
  run.mockResolvedValue({ output, visitedUrls: [] })
  const a = await submit(research)
  const saved = await until(a.id, 'success')
  const report = (await app.inject('/api/artifacts/' + saved.artifactId)).json()
  expect(report.markdown).toContain('仅 A 型硬件')
  message = { ...message, revision: 2, content: '最高下降 80%' }
  const b = await submit({ ...research, revision: 2 })
  await until(b.id, 'success')
  expect(run.mock.calls[1][0].prompt).not.toContain('仅 A 型硬件')
  const c = await submit({ ...research, revision: 2, parentId: a.id, question: '旧设备呢？' })
  await until(c.id, 'success')
  expect(run.mock.calls[2][0].prompt).toContain('仅 A 型硬件')
  expect(run.mock.calls[2][0].prompt).not.toContain('旧摘录')
  const invalid = await app.inject({
    method: 'POST',
    url: '/api/jobs',
    payload: { ...research, messageId: 'b', revision: 2, materialIds: [a.id] },
  })
  expect(invalid.statusCode).toBe(400)
  expect(run).toHaveBeenCalledTimes(3)
})
