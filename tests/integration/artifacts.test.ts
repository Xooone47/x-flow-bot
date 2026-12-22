import { afterEach, beforeEach, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, renameSync, symlinkSync } from 'node:fs'
import { Reports } from '../../apps/server/src/research/artifacts'

let dir: string, db: DatabaseSync, reports: Reports
const metadata = {
  title: '模型成本',
  jobId: 'job-1',
  messageId: 'msg-1',
  revision: 1,
  url: 'https://example.org/publication',
  createdAt: '2026-04-01T10:00:00.000Z',
  citations: [],
  question: '成本下降多少？',
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'reports-'))
  db = new DatabaseSync(':memory:')
  reports = new Reports(db, dir)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

it('外部改写元数据不能引入带凭据的来源链接，索引不再使用已撤回的引用', () => {
  const citation = { title: '文档', url: 'https://example.org/doc', excerpt: '公开摘要', type: '搜索摘要' }
  const doc = reports.create({ ...metadata, citations: [citation] }, '正文')
  const path = join(dir, doc.path)
  const file = readFileSync(path, 'utf8')
  writeFileSync(path, file.replace(citation.url, citation.url + '?token=omitted'))
  expect(() => reports.read(doc.id)).toThrow()
  writeFileSync(path, file.replace(citation.url, 'https://example.org/revised'))
  reports.reconcile()
  expect(db.prepare('SELECT citations FROM artifacts').get()?.citations).toContain('revised')
})

it('同日同名独立归档，外部改动与冲突提交都可读取', () => {
  const first = reports.create(metadata, '第一版')
  const second = reports.create({ ...metadata, jobId: 'job-2' }, '第二版')
  expect(first.path).not.toBe(second.path)
  expect(first.path).toContain('2026-04-01')
  expect(second.version).toBe(2)
  const path = join(dir, first.path)
  const content = readFileSync(path, 'utf8')
  expect(content).toContain(metadata.url)
  writeFileSync(path, content.replace('第一版', '外部修改'))
  expect(reports.read(first.id).markdown).toBe('外部修改')
  const result = reports.save(first.id, first.hash, '浏览器修改')
  expect(result.conflict).toBe(true)
  expect(reports.read(first.id).markdown).toBe('外部修改')
  expect(reports.read(result.report.id).markdown).toBe('浏览器修改')
})

it('中断后从独立文件重建索引并根据版本 ID 重新关联移走的文件', () => {
  const first = reports.create(metadata, '第一版')
  db.exec('DELETE FROM artifacts')
  reports = new Reports(db, dir)
  expect(reports.read(first.id).markdown).toBe('第一版')
  const newPath = join(dir, 'research', 'renamed.md')
  renameSync(join(dir, first.path), newPath)
  expect(() => reports.read(first.id)).toThrow(first.path)
  reports.reconcile()
  expect(reports.read(first.id).path).toBe('research/renamed.md')
})

it('目录写入失败时不提交索引，不从符号链接读取材料', () => {
  const first = reports.create(metadata, '第一版')
  renameSync(join(dir, 'research'), join(dir, 'outside'))
  symlinkSync(join(dir, 'outside'), join(dir, 'research'))
  expect(() => reports.read(first.id)).toThrow()
  expect(() => reports.create({ ...metadata, jobId: 'job-2' }, '第二版')).toThrow()
  const afterRestart = new Reports(db, dir)
  expect(afterRestart.list()[0].missing).toBe(true)
  expect(db.prepare('SELECT id FROM artifacts').all()).toHaveLength(1)
})
