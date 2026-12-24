import type { DatabaseSync } from 'node:sqlite'
import type { Entry, Message, Notice, Config, JobInput, HithinkGroup } from '@xflow/contracts'
export type StoredConfig<T> = Config<T> & { group?: HithinkGroup }
export type RunnerInput = {
  jobId?: string
  onStart?: () => void
  prompt: string
  schema: Record<string, unknown>
  online: boolean
  signal: AbortSignal
  progress: (step: string) => void
}
export type Context = {
  dir: string
  db: DatabaseSync
  notify: (event: Notice) => void
  config: <T>(name: 'topics' | 'sources') => StoredConfig<T>
  saveConfig: <T>(name: 'topics' | 'sources', config: StoredConfig<T>) => StoredConfig<T>
  message: (id: string) => Message
  ingest: (
    sourceId: string,
    sourceName: string,
    entries: Entry[],
    cursor?: string,
  ) => { added: number; ids: string[] }
  cursor: (sourceId: string) => string | undefined
}
export type Runner = (
  input: RunnerInput,
) => Promise<{
  output: unknown
  visitedUrls: string[]
  linkFailures?: Map<string, string>
  usage?: Record<string, number>
}>
export type Policy = { check: () => Promise<void>; pause: (reason: string) => void; run: Runner }
export type Submit = (input: JobInput) => unknown
