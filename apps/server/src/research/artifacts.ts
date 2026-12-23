import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Artifact } from '@xflow/contracts'
import { z } from 'zod'
import { validateUrl } from '../sources/public-http'
import { assertPublicText } from './privacy'

const metadata = z.object({
  id: z.string().uuid(),
  title: z.string(),
  jobId: z.string(),
  messageId: z.string(),
  revision: z.number().int().positive(),
  version: z.number().int().positive(),
  createdAt: z.string().datetime(),
  url: z.string().optional(),
  parentId: z.string().optional(),
  question: z.string(),
  citations: z.array(
    z.object({
      title: z.string(),
      url: z.string().regex(/^https?:\/\//),
      excerpt: z.string(),
      type: z.string(),
      publishedAt: z.string().optional(),
      checkedAt: z.string().optional(),
    }),
  ),
})
type Meta = z.infer<typeof metadata>
type Row = Omit<Artifact, 'markdown'>

function missing(path: string) {
  return Object.assign(new Error('报告缺失或元数据无效，请检查并重新关联 ' + path), { statusCode: 404 })
}

export class Reports {
  constructor(
    private db: DatabaseSync,
    private dir: string,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS artifacts (
      id TEXT PRIMARY KEY, jobId TEXT NOT NULL, messageId TEXT NOT NULL, revision INTEGER NOT NULL,
      createdAt TEXT NOT NULL, version INTEGER NOT NULL, path TEXT NOT NULL, hash TEXT NOT NULL,
      citations TEXT NOT NULL)`)
    const root = join(dir, 'research')
    if (!existsSync(root)) mkdirSync(root, { recursive: true })
    if (lstatSync(root).isDirectory()) this.reconcile()
  }

  private safePath(path: string) {
    const parts = path.split('/')
    if (parts[0] !== 'research' || parts.some((p) => !p || p === '.' || p === '..')) throw missing(path)
    let file = this.dir
    for (const p of parts) {
      file = join(file, p)
      if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw missing(path)
    }
    return file
  }

  private parse(path: string) {
    const file = this.safePath(path)
    const info = lstatSync(file)
    if (!info.isFile() || info.size > 4_000_000) throw missing(path)
    const text = readFileSync(file, 'utf8')
    assertPublicText(text)
    // 只解析应用写入的 JSON，外部文件不得选择可执行的 front matter 引擎。
    const header = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text)
    if (!header) throw missing(path)
    const meta = metadata.parse(JSON.parse(header[1]))
    if (meta.url) validateUrl(meta.url)
    for (const source of meta.citations) validateUrl(source.url)
    return {
      ...meta,
      path,
      hash: createHash('sha256').update(text).digest('hex'),
      markdown: text.slice(header[0].length),
    }
  }

  private index(report: Meta & Artifact) {
    const { id, jobId, messageId, revision, createdAt, version, path, hash, citations } = report
    this.db
      .prepare(
        `INSERT INTO artifacts VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      path=excluded.path,citations=excluded.citations`,
      )
      .run(id, jobId, messageId, revision, createdAt, version, path, hash, JSON.stringify(citations))
  }

  private lookup(id: string) {
    return this.db
      .prepare('SELECT id,jobId,messageId,revision,createdAt,version,path,hash FROM artifacts WHERE id=?')
      .get(id) as Row | undefined
  }

  read(id: string) {
    const row = this.lookup(id)
    if (!row) throw missing(id)
    try {
      const report = this.parse(row.path)
      if (
        report.id !== id ||
        report.jobId !== row.jobId ||
        report.messageId !== row.messageId ||
        report.version !== row.version ||
        report.revision !== row.revision
      )
        throw missing(row.path)
      if (row.hash !== report.hash) this.index(report)
      return { ...report, changed: row.hash !== report.hash }
    } catch {
      throw missing(row.path)
    }
  }

  remove(id: string, hash: string) {
    const row = this.lookup(id)
    if (!row) throw missing(id)
    const file = this.safePath(row.path)
    const present = lstatSync(file, { throwIfNoEntry: false })
    if (present && this.read(id).hash !== hash)
      throw Object.assign(new Error('报告已变动，请刷新后重新选择'), {
        statusCode: 409,
      })
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('DELETE FROM artifacts WHERE id=?').run(id)
      const next = this.db
        .prepare(
          'SELECT id FROM artifacts WHERE jobId=? AND messageId=? AND revision=? ORDER BY version DESC LIMIT 1',
        )
        .get(row.jobId, row.messageId, row.revision)
      this.db
        .prepare(
          `UPDATE jobs SET payload=json_patch(payload,json_object('artifactId',?))
        WHERE id=? AND json_extract(payload,'$.artifactId')=?`,
        )
        .run(next?.id ?? null, row.jobId, id)
      if (present) unlinkSync(file)
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  list(): Artifact[] {
    const rows = this.db
      .prepare(
        'SELECT id,jobId,messageId,revision,createdAt,version,path,hash FROM artifacts ORDER BY createdAt DESC',
      )
      .all() as unknown as Row[]
    return rows.map((row) => {
      try {
        return this.read(row.id)
      } catch {
        return { ...row, missing: true, markdown: '' }
      }
    })
  }

  reconcile() {
    const scan = (dir: string) => {
      for (const entry of readdirSync(this.safePath(dir), { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) scan(path)
        if (!entry.isFile() || !path.endsWith('.md')) continue
        try {
          const report = this.parse(path)
          const row = this.lookup(report.id)
          if (
            row &&
            (row.jobId !== report.jobId ||
              row.messageId !== report.messageId ||
              (row.path !== path && existsSync(this.safePath(row.path))))
          )
            continue
          this.index(report)
        } catch {
          continue
        }
      }
    }
    scan('research')
  }

  create(input: Omit<Meta, 'id' | 'version'>, markdown: string) {
    const row = this.db
      .prepare('SELECT coalesce(max(version),0)+1 AS version FROM artifacts WHERE messageId=?')
      .get(input.messageId)!
    const meta = metadata.parse({ ...input, id: randomUUID(), version: row.version })
    const day = join('research', meta.createdAt.slice(0, 10))
    const path = join(day, meta.id + '-v' + meta.version + '.md')
    const file = this.safePath(path)
    const text = '---\n' + JSON.stringify(meta, null, 2) + '\n---\n' + markdown
    assertPublicText(text)
    try {
      mkdirSync(this.safePath(day), { recursive: true })
      if (Buffer.byteLength(text) > 4_000_000) throw new Error()
      writeFileSync(file + '.tmp', text, { flag: 'wx', mode: 0o600, flush: true })
      renameSync(file + '.tmp', file)
      this.index(this.parse(path))
      return this.read(meta.id)
    } catch {
      throw Object.assign(new Error('报告未保存或索引失败，请检查数据目录并重新关联'), { statusCode: 500 })
    }
  }

  save(id: string, hash: string, markdown: string) {
    const base = this.read(id)
    const latest = this.db
      .prepare('SELECT max(version) AS version FROM artifacts WHERE messageId=?')
      .get(base.messageId)!
    const conflict = base.hash !== hash || base.version !== latest.version
    const report = this.create({ ...base, parentId: id, createdAt: new Date().toISOString() }, markdown)
    return { report, conflict }
  }
}
