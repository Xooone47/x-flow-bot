import { createHash, randomUUID } from 'node:crypto'
import type { Job, JobInput } from '@xflow/contracts'
import { z } from 'zod'
import type { Context, Policy } from '../context'
import { Reports } from '../research/artifacts'
import { assertPublicText } from '../research/privacy'
import { evaluate, requestFor, type Snapshot } from '../research/worker'

const id = z.string().min(1).max(100)
const request = z
  .object({
    action: z.enum(['search', 'verify', 'expand', 'research']),
    messageId: id.optional(),
    revision: z.number().int().positive().optional(),
    question: z.string().trim().max(5000).optional(),
    online: z.boolean().default(false),
    materialIds: z.array(id).max(30).default([]),
    parentId: id.optional(),
    regenerate: z.boolean().optional(),
  })
  .strict()
const now = () => new Date().toISOString()
const unpack = (row: { payload: unknown }) => JSON.parse(String(row.payload)) as Job
const fail = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode })
export type Services = Pick<Context, 'db' | 'dir' | 'message' | 'notify'>

export class Queue {
  readonly reports: Reports
  private active?: { id: string; controller: AbortController }
  private closed = false

  constructor(
    private ctx: Services,
    private policy: Policy,
  ) {
    ctx.db.exec(`CREATE TABLE IF NOT EXISTS jobs(
      id TEXT PRIMARY KEY,messageId TEXT,status TEXT NOT NULL,action TEXT NOT NULL,
      payload TEXT NOT NULL,input TEXT NOT NULL,fingerprint TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS job_history ON jobs(fingerprint,status);
      CREATE INDEX IF NOT EXISTS job_messages ON jobs(messageId,status)`)
    this.reports = new Reports(ctx.db, ctx.dir)
    this.recover(true)
  }

  get(id: string) {
    const row = this.ctx.db.prepare('SELECT payload FROM jobs WHERE id=?').get(id)
    if (!row) throw fail('任务不存在', 404)
    return unpack({ payload: row.payload })
  }

  list(messageId?: string) {
    const rows = this.ctx.db
      .prepare('SELECT payload FROM jobs WHERE ? IS NULL OR messageId=? ORDER BY rowid DESC')
      .all(messageId ?? null, messageId ?? null)
    return rows.map((row) => unpack({ payload: row.payload }))
  }

  remove(id: string) {
    const job = this.get(id)
    if (job.status === 'running' || job.status === 'queued') throw fail('请先取消进行中的任务', 409)
    this.ctx.db.prepare('DELETE FROM jobs WHERE id=?').run(id)
    this.ctx.notify({ type: 'jobs', id })
  }

  private update(job: Job) {
    this.ctx.db
      .prepare('UPDATE jobs SET payload=?,status=? WHERE id=?')
      .run(JSON.stringify(job), job.status, job.id)
    this.ctx.notify({ type: 'jobs', id: job.id })
    return job
  }

  private recover(startup: boolean) {
    const rows = this.ctx.db
      .prepare(
        "SELECT payload FROM jobs WHERE status IN ('interrupted','failed') OR (? AND status IN ('queued','running'))",
      )
      .all(Number(startup))
    for (const row of rows) {
      const job = unpack({ payload: row.payload })
      const found =
        job.action === 'research' &&
        this.ctx.db
          .prepare(
            'SELECT id FROM artifacts WHERE jobId=? AND messageId=? AND revision=? ORDER BY version LIMIT 1',
          )
          .get(job.id, job.messageId!, job.revision!)
      if (found) {
        try {
          const doc = this.reports.read(String(found.id))
          this.update({
            ...job,
            artifactId: doc.id,
            status: 'success',
            error: undefined,
            finishedAt: doc.createdAt,
            result: { summary: doc.title, sources: doc.citations },
          })
          continue
        } catch {
          /* 文件仍缺失时保留历史任务，等待重新关联。 */
        }
      }
      if (job.status === 'running' || job.status === 'queued') this.interrupt(job)
    }
  }

  reconcile() {
    this.reports.reconcile()
    this.recover(false)
    return this.reports.list()
  }

  private interrupt(job: Job) {
    this.update({
      ...job,
      status: 'interrupted',
      finishedAt: now(),
      error: '服务重启，任务已中断，请手动重试',
    })
  }

  close() {
    this.closed = true
    this.active?.controller.abort()
    for (const job of this.list())
      if (job.status === 'queued' || job.status === 'running') this.interrupt(job)
  }

  cancel(id: string) {
    const job = this.get(id)
    if (job.status !== 'queued' && job.status !== 'running') return job
    if (this.active?.id === id) this.active.controller.abort()
    return this.update({ ...job, status: 'cancelled', finishedAt: now() })
  }

  private snapshot(input: JobInput): Snapshot {
    const { action, messageId, parentId, revision, question, materialIds = [] } = input
    if (action === 'search') {
      if (!question || !input.online || messageId || revision || parentId || materialIds.length)
        throw fail('请明确指定联网检索问题')
      return { question, materials: [] }
    }
    if (!messageId || !revision) throw fail('请指定消息及修订号')
    if (parentId && action !== 'research') throw fail('只可针对研究报告追问')
    const message = this.ctx.message(messageId)
    if (message.revision !== revision) throw fail('消息已更新，请重新打开后提交', 409)
    const { title, content, url, publishedAt, kind, author } = message
    const ids = new Set(materialIds)
    if (parentId) ids.add(parentId)
    const materials: Snapshot['materials'] = []
    for (const key of ids) {
      const [selected, idx, ...extras] = key.split(':')
      const artifact = this.ctx.db.prepare('SELECT jobId FROM artifacts WHERE id=?').get(selected)
      const job = this.get(artifact ? String(artifact.jobId) : selected)
      if (
        extras.length ||
        job.messageId !== messageId ||
        job.status !== 'success' ||
        !job.result ||
        !job.revision
      )
        throw fail('材料与当前消息不符')
      if (key === parentId && (!job.artifactId || idx !== undefined)) throw fail('追问需要选择父报告')
      const report = job.artifactId ? this.reports.read(artifact ? selected : job.artifactId) : undefined
      if (
        report &&
        (report.jobId !== job.id || report.messageId !== messageId || report.revision !== job.revision)
      )
        throw fail('报告与所选材料不符')
      if (idx !== undefined) {
        const item = (artifact ? report!.citations : job.result.sources)[Number(idx)]
        if (!/^\d+$/.test(idx) || !item) throw fail('证据不存在')
        materials.push({ revision: job.revision, result: { sources: [item] } })
      } else if (report) {
        materials.push({
          revision: job.revision,
          result: { markdown: report.markdown, sources: report.citations },
          hash: report.hash,
        })
      } else materials.push({ revision: job.revision, result: job.result })
    }
    return {
      question,
      message: { title, content, url, publishedAt, kind, author, revision, capturedAt: message.createdAt },
      materials,
    }
  }

  async submit(raw: JobInput) {
    const { regenerate, ...input } = request.parse(raw)
    input.materialIds = [...new Set(input.materialIds)].sort()
    const snapshot = this.snapshot(input)
    if (input.parentId) input.parentId = this.parentArtifact(input.parentId)
    const data = JSON.stringify(snapshot)
    assertPublicText(data)
    if (Buffer.byteLength(data) > 512_000) throw fail('材料过长，请减少勾选内容')
    const hash = createHash('sha256').update(JSON.stringify(input)).update(data).digest('hex')
    const existing = () => {
      const row = this.ctx.db
        .prepare(
          `SELECT payload FROM jobs WHERE fingerprint=? AND
        (status IN ('running','queued') OR (status='success' AND ?=0
          AND (action!='research' OR json_extract(payload,'$.artifactId') IS NOT NULL)))
        ORDER BY rowid DESC LIMIT 1`,
        )
        .get(hash, Number(!!regenerate))
      return row && unpack({ payload: row.payload })
    }
    const previous = existing()
    if (previous) return previous
    await this.policy.check()
    if (this.closed) throw fail('任务服务已停止', 503)
    const concurrent = existing()
    if (concurrent) return concurrent
    const job: Job = { ...input, id: randomUUID(), createdAt: now(), status: 'queued' }
    if (snapshot.message) {
      const { title, content, url, publishedAt, capturedAt } = snapshot.message
      job.original = { title, excerpt: content.slice(0, 1000), url, publishedAt, capturedAt: capturedAt! }
    }
    this.ctx.db
      .prepare('INSERT INTO jobs VALUES (?,?,?,?,?,?,?)')
      .run(job.id, job.messageId ?? null, job.status, job.action, JSON.stringify(job), data, hash)
    this.ctx.notify({ type: 'jobs', id: job.id })
    void this.next()
    return job
  }

  private async next() {
    if (this.active || this.closed) return
    const row = this.ctx.db
      .prepare("SELECT payload,input FROM jobs WHERE status='queued' ORDER BY rowid LIMIT 1")
      .get()
    if (!row) return
    const job = unpack({ payload: row.payload })
    const input: Snapshot = JSON.parse(String(row.input))
    const controller = new AbortController()
    const { signal } = controller
    this.active = { id: job.id, controller }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await this.policy.check()
      if (signal.aborted) return
      const params = requestFor(job.action, input, !!job.online)
      job.startedAt = now()
      job.status = 'running'
      this.update(job)
      timer = setTimeout(
        () => {
          if (signal.aborted) return
          controller.abort()
          this.update({ ...job, status: 'failed', finishedAt: now(), error: '运行超过 15 分钟，已停止' })
        },
        15 * 60 * 1000,
      )
      const run = await this.policy.run({
        ...params,
        jobId: job.id,
        signal,
        progress: (step) => {
          if (!signal.aborted && job.status === 'running') {
            job.step = step
            this.update(job)
          }
        },
      })
      if (signal.aborted) return
      job.usage = run.usage
      job.result = evaluate(
        job.action,
        input,
        run.output,
        job.online ? run.visitedUrls : [],
        now(),
        run.linkFailures,
      )
      if (job.action === 'research') {
        const message = input.message!
        const report = this.reports.create(
          {
            title: message.title,
            messageId: job.messageId!,
            revision: message.revision,
            url: message.url,
            createdAt: now(),
            jobId: job.id,
            question: job.question || '分析当前消息',
            citations: job.result.sources,
            parentId: job.parentId,
          },
          job.result.markdown!,
        )
        job.artifactId = report.id
        delete job.result.markdown
      }
      job.status = 'success'
      job.finishedAt = now()
      this.update(job)
    } catch (error) {
      if (!signal.aborted) {
        job.status = 'failed'
        job.finishedAt = now()
        job.error = error instanceof Error ? error.message : '任务失败'
        delete job.result
        this.update(job)
      }
    } finally {
      clearTimeout(timer)
      this.active = undefined
      void this.next()
    }
  }

  private parentArtifact(selected: string) {
    return this.ctx.db.prepare('SELECT 1 FROM artifacts WHERE id=?').get(selected)
      ? selected
      : this.get(selected).artifactId
  }
}
