import type { Entry } from '@xflow/contracts'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { validateUrl } from '../sources/preview'
import { z } from 'zod'
const local = resolve('.agent-reach/bin/agent-reach')
const tool =
  process.env.XFLOW_REACH ||
  [local, ...(process.env.PATH || '').split(':').map((p) => join(p, 'agent-reach'))].find((f) =>
    existsSync(f),
  )
const item = z.object({
  title: z.string().min(1),
  url: z.string().min(1),
  author: z.string().nullish(),
  text: z.string().nullish(),
  published_at: z.string().nullish(),
})
export function entries(value: unknown): Entry[] {
  const result = z.object({ ok: z.literal(true), items: z.array(z.unknown()) }).safeParse(value)
  if (!result.success) throw Error('Agent Reach 渠道暂不可用，请检查网络或稍后重试')
  return result.data.items.flatMap((row) => {
    const parsed = item.safeParse(row)
    if (!parsed.success) return []
    const { url, title, text, author, published_at } = parsed.data
    try {
      validateUrl(url)
    } catch {
      return []
    }
    return [
      {
        url,
        title,
        content: text?.slice(0, 5000) ?? '',
        author: author ?? undefined,
        kind: 'summary' as const,
        publishedAt:
          published_at && Number.isFinite(Date.parse(published_at))
            ? new Date(published_at).toISOString()
            : undefined,
      },
    ]
  })
}
async function invoke(args: string[]) {
  if (!tool) throw Error('未找到本地 Agent Reach')
  // Agent Reach refuses symlinked home paths, including macOS /var.
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'xf-reach-'))
  try {
    const { stdout } = await promisify(execFile)(tool, args, {
      cwd: home,
      env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', HOME: home },
      timeout: 24000,
      maxBuffer: 2048000,
    })
    return JSON.parse(stdout)
  } catch {
    throw Error('Agent Reach 渠道执行失败，请检查网络或稍后再试')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}
export async function capabilities() {
  const names = new Set<string>()
  try {
    const data = await invoke(['channels'])
    for (const ch of data.channels)
      if (ch.actions.some((a: { name: string }) => a.name === 'search')) names.add(ch.name)
  } catch {
    /* optional */
  }
  return { web: names.has('web'), github: names.has('github') }
}
export async function search(channel: 'web' | 'github', query: string) {
  if (query.startsWith('-')) throw Error('搜索关键词不能以 - 开头')
  return entries(await invoke([channel, 'search', query, '--limit', '5', '--timeout', '18']))
}
