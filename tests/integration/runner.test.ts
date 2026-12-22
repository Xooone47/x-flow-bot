import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { executable, runCodex } from '../../apps/server/src/tools/codex'

it('后台 PATH 缺少 codex 时使用应用内置 CLI，并保留显式路径优先级', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xf-codex-path-'))
  try {
    vi.stubEnv('XFLOW_CODEX', undefined)
    vi.stubEnv('PATH', dir)
    const bundled = join(dir, 'bundled')
    writeFileSync(bundled, '', { mode: 0o700 })
    expect(executable(bundled)).toBe(bundled)
    const local = join(dir, 'codex')
    writeFileSync(local, '', { mode: 0o700 })
    expect(executable(bundled)).toBe(local)
    vi.stubEnv('XFLOW_CODEX', '/custom/codex')
    expect(executable(bundled)).toBe('/custom/codex')
  } finally {
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('真实子进程从 stdin 收取材料，隔离密钥和工作目录，取消后终止', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'xf-cli-'))
  const executable = join(dir, 'mock')
  try {
    writeFileSync(
      executable,
      `#!${process.execPath}
let input=''
process.stdin.on('data',s=>input+=s).on('end',()=>{
 if (input!=='private-material'||process.argv.includes(input)||process.env.OPENAI_API_KEY||process.env.HITHINK_FINANCE_API_KEY||process.cwd()===${JSON.stringify(process.cwd())}) process.exit(1)
 console.log(JSON.stringify({type:'turn.started'}))
 setTimeout(()=>process.exit(1),3000)
})
`,
      { mode: 0o700 },
    )
    vi.stubEnv('XFLOW_CODEX', executable)
    vi.stubEnv('OPENAI_API_KEY', 'mock')
    vi.stubEnv('HITHINK_FINANCE_API_KEY', 'mock')
    const controller = new AbortController()
    const onStart = vi.fn()
    await expect(
      runCodex({
        prompt: 'private-material',
        online: false,
        schema: {},
        signal: controller.signal,
        progress: () => controller.abort(),
        onStart,
      }),
    ).rejects.toThrow('任务已停止')
    expect(onStart).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true, force: true })
  }
})
