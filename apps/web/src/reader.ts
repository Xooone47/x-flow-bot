import type { JobInput } from '@xflow/contracts'

export function feedSummary({ url, content }: { url?: string; content: string }) {
  const stats =
    / Comments URL: https:\/\/news\.ycombinator\.com\/item\?id=\d+ Points: (\d+) # Comments: (\d+)$/.exec(
      content,
    )
  if (!stats || !url || !isWebLink(url)) return content
  const summary = content.slice(0, stats.index)
  const label = summary.startsWith('Article URL: ') ? new URL(url).hostname : summary
  return `${label} · ${stats[1]} 分 · ${stats[2]} 条评论`
}

export type Filters = {
  q?: string
  topic?: string
  sourceId?: string
  state?: 'favorite' | 'pending' | 'ignored' | 'priority'
  from?: string
  to?: string
}

export function queryString(filters: Filters, page?: { cursor?: string; snapshot?: number }) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries({ ...filters, ...page })) {
    if (value === undefined || value === '') continue
    if (key === 'from' || key === 'to') {
      const time = key === 'from' ? 'T00:00:00' : 'T23:59:59.999'
      query.set(key, new Date(value + time).toISOString())
    } else query.set(key, String(value))
  }
  return query.toString()
}

export function jobPayload({
  action,
  messageId,
  revision,
  question,
  online,
  materialIds,
  parentId,
}: JobInput): JobInput {
  return { action, messageId, revision, question, online, materialIds, parentId, regenerate: true }
}

export const formatTime = (date?: string) =>
  date
    ? new Date(date).toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—'

export function splitTerms(value: string) {
  return [
    ...new Set(
      value
        .split(/[，,\n]/)
        .map((term) => term.trim())
        .filter(Boolean),
    ),
  ]
}

export function isOriginalPreview(
  material: { url: string; body: string },
  preview?: { url: string; body: string },
) {
  return !!preview && material.url === preview.url && material.body === preview.body
}

export function isWebLink(url: string) {
  const link = URL.parse(url)
  return !!link && ['http:', 'https:'].includes(link.protocol) && !link.username && !link.password
}

export function relatedJobs<T extends { id: string; messageId?: string }>(jobs: T[], messageId: string) {
  return jobs.filter((job) => job.messageId === messageId)
}
