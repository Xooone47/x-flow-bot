import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir, homedir } from 'node:os'
import { accessSync, constants, statSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import type { Runner } from '../context'
import { preview } from '../sources/preview'

export function localProxy(raw: string) {
  const values = new Map([...raw.matchAll(/^\s*(HTTPS\w+)\s*:\s*(\S+)/gm)].map((m) => [m[1], m[2]]))
  const port = Number(values.get('HTTPSPort'))
  if (
    values.get('HTTPSEnable') === '1' &&
    values.get('HTTPSProxy') === '127.0.0.1' &&
    Number.isInteger(port) &&
    port > 0 &&
    port < 65536
  )
    return 'http://127.0.0.1:' + port
}
export async function systemEnv() {
  const base = cleanEnv()
  if (process.platform !== 'darwin') return base
  const info = await promisify(execFile)('/usr/sbin/scutil', ['--proxy'], { timeout: 1500 }).catch(() => ({
    stdout: '',
  }))
  const proxy = localProxy(info.stdout)
  return proxy ? { ...base, HTTPS_PROXY: proxy, NO_PROXY: 'localhost,127.0.0.1' } : base
}
export function cleanEnv() {
  return { HOME: homedir(), PATH: process.env.PATH, LANG: 'en_US.UTF-8', TMPDIR: tmpdir() }
}
const chatGPTCli = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'

export function executable(bundled = process.platform === 'darwin' ? chatGPTCli : '') {
  if (process.env.XFLOW_CODEX) return process.env.XFLOW_CODEX
  // 从普通终端启动时，PATH 可能没有 ChatGPT 应用内的 CLI 目录。
  const paths = (process.env.PATH ?? '')
    .split(delimiter)
    .filter(isAbsolute)
    .map((dir) => join(dir, 'codex'))
  if (bundled) paths.push(bundled)
  for (const file of paths) {
    try {
      accessSync(file, constants.X_OK)
      if (statSync(file).isFile()) return file
    } catch {
      continue
    }
  }
  return 'codex'
}
export async function login() {
  try {
    const { stdout, stderr } = await promisify(execFile)(executable(), ['login', 'status'], {
      timeout: 6000,
      env: cleanEnv(),
    })
    return /Logged in using ChatGPT/i.test(stdout + stderr) ? 'chatgpt' : 'unknown'
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'none'
  }
}
export function argumentsFor(online: boolean, schemaFile: string) {
  const disabled = [
    'shell_tool',
    'multi_agent',
    'hooks',
    'apps',
    'plugins',
    'browser_use',
    'computer_use',
    'image_generation',
    'view_image',
    'js_repl',
    'code_mode',
    'unbounded_connection_retries',
  ]
  return [
    '-a',
    'never',
    '-c',
    'model_reasoning_effort="medium"',
    ...(online ? ['--search'] : ['-c', 'web_search="disabled"']),
    ...disabled.flatMap((key) => ['--disable', key]),
    'exec',
    '--no-subagents',
    '--skip-git-repo-check',
    '--ignore-user-config',
    '--ignore-rules',
    '--sandbox',
    'read-only',
    '--ephemeral',
    '--json',
    '--output-schema',
    schemaFile,
    '-',
  ]
}
function failure(raw: string) {
  if (/usage.limit|rate.limit|quota|credits|too many requests|429\b/i.test(raw))
    return Error('额度或频率受限，已暂停 AI')
  if (/not logged|unauthori[sz]ed|401\b|refresh token|login required/i.test(raw))
    return Error('认证过期，请检查 ChatGPT 登录')
  return Error('Codex 执行失败，请检查网络和 CLI 可用性')
}
export function parseEventStream(raw: string) {
  let answer = '',
    usage: Record<string, number> | undefined
  for (const line of raw.trim().split('\n')) {
    let event
    try {
      event = JSON.parse(line)
    } catch {
      throw Error('Codex 输出格式无效')
    }
    if (event.type === 'turn.failed' || event.type === 'error') throw failure(line)
    if (event.type === 'turn.completed') usage = event.usage
    if (event.type !== 'item.completed') continue
    const item = event.item
    if (item.type === 'agent_message') answer = item.text
  }
  try {
    return { output: JSON.parse(answer), usage, visitedUrls: [] as string[] }
  } catch {
    throw Error('Codex 结果格式无效')
  }
}
// CLI 的搜索事件不能证明某段摘录出现在原文中。同一页面的摘录必须全部匹配。
export async function verifiedLinks(
  items: { url: string; excerpt: string }[],
  signal: AbortSignal,
  read = preview,
  failures = new Map<string, string>(),
) {
  const normalize = (v: string) => v.replace(/\s+/g, '')
  const urls = [...new Set(items.map((s) => s?.url))]
  const checks = await Promise.all(
    urls.map(async (url, index) => {
      const reject = (reason: string) => {
        failures.set(url, reason)
        return false
      }
      if (signal.aborted) return false
      if (index >= 6) return reject('超出 6 个网址的核对上限')
      try {
        const u = URL.parse(url)
        if (!u || u.protocol !== 'https:' || u.port || u.search || u.href.length > 500)
          return reject('网址不符合核对条件')
        const page = await read(url)
        const text = normalize(page.content || '')
        if (page.kind !== 'full' || !text) return reject('未取得正文')
        for (const item of items.filter((s) => s.url === url)) {
          const excerpt = normalize(item.excerpt)
          if (excerpt.length < 6) return reject('摘录过短')
          if (!text.includes(excerpt)) return reject('摘录与正文不符')
        }
        return true
      } catch {
        return reject('网页读取失败')
      }
    }),
  )
  return urls.filter((_, index) => checks[index])
}
export const runCodex: Runner = async ({ prompt, online, schema, signal, progress, onStart }) => {
  const cwd = await mkdtemp(join(tmpdir(), 'xflow-'))
  try {
    const file = join(cwd, 'schema.json')
    await writeFile(file, JSON.stringify(schema))
    const env = await systemEnv()
    signal.throwIfAborted()
    const result = await new Promise<ReturnType<typeof parseEventStream>>((resolve, reject) => {
      const child = spawn(executable(), argumentsFor(online, file), {
        cwd,
        env,
        detached: true,
        stdio: 'pipe',
      })
      let stdout = '',
        stderr = ''
      const stop = () => {
        if (child.pid)
          try {
            process.kill(-child.pid, 'SIGKILL')
          } catch {
            /* exited */
          }
      }
      signal.addEventListener('abort', stop, { once: true })
      child.stdin.on('error', () => {})
      child.on('error', () => reject(Error('Codex CLI 启动失败')))
      child.stderr.setEncoding('utf8').on('data', (s) => {
        stderr = (stderr + s).slice(-5000)
      })
      child.stdout.setEncoding('utf8').on('data', (s) => {
        stdout += s
        if (stdout.length > 8_000_000) stop()
        if (s.includes('turn.started')) progress('模型已开始分析')
        if (/reconnecting|retrying/i.test(s)) progress('CLI 正在重新连接')
        if (s.includes('"web_search"')) progress('检索外部材料')
      })
      child.on('close', (code) => {
        signal.removeEventListener('abort', stop)
        if (signal.aborted) return reject(Error('任务已停止'))
        if (code !== 0) return reject(failure(stderr + stdout.slice(-3000)))
        try {
          resolve(parseEventStream(stdout))
        } catch (e) {
          reject(e)
        }
      })
      child.once('spawn', () => {
        try {
          onStart?.()
          child.stdin.end(prompt)
        } catch (e) {
          stop()
          reject(e)
        }
      })
    })
    if (online && Array.isArray(result.output?.sources)) {
      progress('核对来源链接与原文摘录')
      const linkFailures = new Map<string, string>()
      result.visitedUrls = await verifiedLinks(result.output.sources, signal, preview, linkFailures)
      return { ...result, linkFailures }
    }
    return result
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}
