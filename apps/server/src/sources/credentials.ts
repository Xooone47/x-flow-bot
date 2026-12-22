import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

export function loadHithinkEnv(file = '.env') {
  if (!existsSync(file)) return
  const env = parseEnv(readFileSync(file, 'utf8'))
  for (const name of ['HITHINK_FINANCE_API_KEY', 'XFLOW_HITHINK_DAILY_LIMIT']) {
    if (env[name] !== undefined) process.env[name] ??= env[name]
  }
}

export function hithinkKey() {
  return process.env.HITHINK_FINANCE_API_KEY?.trim()
}
