import { mkdirSync, readFileSync, existsSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Topic, Config } from '@xflow/contracts'

const topics: Topic[] = [
  { id: 'ai', name: 'AI', keywords: ['AI', '大模型', 'LLM', 'GPT', '机器学习', 'Claude'] },
  { id: 'tech', name: '科技', keywords: ['芯片', 'GPU', '开源', 'GitHub', '软件'] },
  { id: 'finance', name: '财经', keywords: ['美股', '财报', '利率', '股价', 'ETF'] },
]
const topic = z.object({
  id: z.string().min(1).max(128),
  name: z.string().trim().min(1).max(100),
  keywords: z.array(z.string().trim().min(1).max(120)).max(200),
})
function atomic(file: string, raw: string) {
  const tmp = file + '.' + randomUUID()
  writeFileSync(tmp, raw, { mode: 0o600, flush: true })
  renameSync(tmp, file)
}
export function configs(dir: string, parseSource: (x: unknown) => unknown) {
  const root = join(dir, 'config')
  mkdirSync(root, { recursive: true })
  type Key = 'topics' | 'sources'
  const path = (key: Key) => join(root, key === 'topics' ? 'keywords.json' : 'sources.json')
  function validate(key: Key, value: unknown) {
    const items = z
      .array(z.unknown())
      .max(500)
      .parse(value)
      .map((x) => (key === 'topics' ? topic.parse(x) : parseSource(x)))
    if (new Set(items.map((x) => (x as { id: string }).id)).size !== items.length) throw Error('配置 ID 重复')
    return items
  }
  for (const key of ['topics', 'sources'] as const) {
    if (!existsSync(path(key)) && !existsSync(path(key) + '.valid'))
      atomic(path(key), JSON.stringify(key === 'topics' ? topics : [], null, 2))
  }
  function config<T>(key: Key): Config<T> {
    const file = path(key)
    const raw = existsSync(file) ? readFileSync(file, 'utf8') : ''
    const revision = createHash('sha256').update(raw).digest('hex')
    try {
      const items = validate(key, JSON.parse(raw)) as T[]
      const valid = JSON.stringify(items)
      if (!existsSync(file + '.valid') || readFileSync(file + '.valid', 'utf8') !== valid)
        atomic(file + '.valid', valid)
      return { revision, items }
    } catch {
      let items: T[] = []
      try {
        items = validate(key, JSON.parse(readFileSync(file + '.valid', 'utf8'))) as T[]
      } catch {
        /* no usable version */
      }
      return {
        revision,
        items,
        error:
          '配置损坏或无法写入，已回退到最近有效规则，请检查 ' +
          (key === 'topics' ? 'keywords.json' : 'sources.json'),
      }
    }
  }
  function saveConfig<T>(key: Key, next: Config<T>): Config<T> {
    const current = config(key)
    if (current.revision !== next.revision)
      throw Object.assign(Error('配置已变更，请刷新后再保存'), { statusCode: 409 })
    const items = validate(key, next.items)
    if (current.error && existsSync(path(key))) renameSync(path(key), path(key) + '.invalid-' + Date.now())
    atomic(path(key), JSON.stringify(items, null, 2))
    return config<T>(key)
  }
  return { config, saveConfig }
}
