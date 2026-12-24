export interface Entry {
  title: string
  url?: string
  content?: string
  author?: string
  publishedAt?: string
  tags?: string[]
  externalId?: string
  kind?: 'summary' | 'full' | 'excerpt'
  metadata?: Record<string, unknown>
}
export interface Message extends Entry {
  id: string
  sourceId: string
  sourceName: string
  revision: number
  createdAt: string
  content: string
  tags: string[]
  topics: string[]
  favorite: boolean
  hasResearch?: boolean
}
export type Topic = { id: string; name: string; keywords: string[] }
export type Config<T> = { items: T[]; revision: string; error?: string }
export const hithinkChannels: Record<string, string> = {
  '21103': 'A 股',
  '21105': '港股',
  '21107': '美股',
  '21111': '异动',
  '33775': '期货',
  '34843': '公告',
}
export type HithinkGroup = {
  enabled: boolean
  filter: { enabled: boolean; excludedTags: string[] }
}
export type HithinkDraft = HithinkGroup & {
  interval: number
  channels: string[]
  confirmed: boolean
}
export type RecentFlash = { title: string; tags: string[]; sortTime: string }
export type Page = { items: Message[]; next?: string; snapshot: number; newCount: number }
export interface Source {
  id: string
  name: string
  type: 'rss' | 'html' | 'hithink'
  url?: string
  enabled: boolean
  interval: number
  selectors?: { item: string; title: string; link: string; time?: string; content?: string }
  channel?: string
  confirmed?: boolean
}
export interface SourceStatus extends Source {
  lastSuccess?: string
  nextRun?: string
  error?: string
  added?: number
  gap?: string
  configured?: boolean
  previewed?: boolean
  capabilities?: {
    preview: boolean
    refresh: boolean
    schedule: boolean
    incremental: boolean
    detail: boolean
    search: boolean
    readUrl: boolean
  }
}
export type SourcesConfig = Config<SourceStatus> & {
  group?: HithinkGroup
  hithink: { used: number; limit: number; blockedUntil?: string; daily: boolean }
}
export type Settings = {
  enabled: boolean
  accepted: boolean
  dailyLimit: number
  used: number
  paused?: string
  dataDir: string
}
export type Tools = { codex: boolean; auth: string; web: boolean; github: boolean }
export interface JobInput {
  action: 'search' | 'verify' | 'expand' | 'research'
  messageId?: string
  revision?: number
  question?: string
  online?: boolean
  materialIds?: string[]
  parentId?: string
  regenerate?: boolean
}
export type Evidence = {
  title: string
  url: string
  excerpt: string
  type: string
  publishedAt?: string
  checkedAt?: string
}
export type Claim = { text: string; verdict: string; reason: string; references: string[] }
export type Expansion = {
  background: string
  timeline: string
  actors: string
  support: string
  opposition: string
  questions: string
  angles: { text: string; limits: string; references: string[] }[]
}
export type Result = {
  summary: string
  warning?: string
  claims?: Claim[]
  sources: Evidence[]
  angles?: string[]
  expansion?: Expansion
  markdown?: string
  entries?: Entry[]
}
export interface Job extends JobInput {
  original?: { title: string; excerpt: string; url?: string; publishedAt?: string; capturedAt: string }
  usage?: Record<string, number>
  id: string
  status: 'queued' | 'running' | 'success' | 'failed' | 'cancelled' | 'interrupted'
  createdAt: string
  startedAt?: string
  finishedAt?: string
  step?: string
  error?: string
  result?: Result
  artifactId?: string
}
export type Artifact = {
  title?: string
  question?: string
  id: string
  jobId: string
  messageId: string
  createdAt: string
  path: string
  markdown: string
  missing?: boolean
  changed?: boolean
  revision: number
  version: number
  hash: string
}
export type Notice =
  | { type: 'messages' | 'sources' | 'jobs'; id?: string }
  | { type: 'messagesRemoved'; ids: string[] }
