import type { ReactNode } from 'react'
import { Alert, Button, message } from 'antd'
import { ArrowUpRight, Bookmark, NotebookPen, Rss } from 'lucide-react'
import type { Entry, Message } from '@xflow/contracts'
import { api, useAction } from './api'
import { formatTime, isWebLink } from './reader'
import { changeState, useReader } from './store'
import s from './App.module.less'

export function ErrorNote({ error }: { error?: string }) {
  return error ? <Alert showIcon type="error" message={error} /> : null
}
export function WebLink({ url, children }: { url?: string; children?: ReactNode }) {
  if (!url || !isWebLink(url)) return children ?? null
  return (
    <a className={s.link} target="_blank" rel="noopener noreferrer" href={url}>
      {children ?? '原文'}
      <ArrowUpRight size={14} />
    </a>
  )
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className={s.field}>
      {label}
      {children}
    </label>
  )
}
export function EntryView({ entry, save }: { entry: Entry; save?: boolean }) {
  const { busy, error, run } = useAction()
  return (
    <section className={s.box}>
      <b>{entry.title}</b>
      {entry.content && <div className={s.excerpt}>{entry.content}</div>}
      <div className={s.row}>
        <WebLink url={entry.url}>
          {entry.url && isWebLink(entry.url) ? new URL(entry.url).host : '原文'}
        </WebLink>
        {entry.publishedAt && <small>{formatTime(entry.publishedAt)}</small>}
        {save && entry.url && isWebLink(entry.url) && (
          <Button
            size="small"
            loading={busy}
            onClick={() =>
              run(async () => {
                await api.capture(entry)
                message.success('已保存至时间线')
              })
            }
          >
            保存为消息
          </Button>
        )}
      </div>
      <ErrorNote error={error} />
    </section>
  )
}
export function Attribution({ item }: { item: Message }) {
  const Icon = item.sourceId === 'manual' ? NotebookPen : Rss
  return (
    <div className={s.meta}>
      <span className={s.source}>
        <Icon size={14} />
        {item.metadata?.provider === 'hithink' ? '同花顺' : item.sourceName}
      </span>
      {item.author && <span>{item.author}</span>}
      <time>
        {formatTime(item.publishedAt || item.createdAt)}
        {!item.publishedAt && ' 采集'}
      </time>
    </div>
  )
}
export function Labels({ item }: { item: Message }) {
  const topics = useReader((v) => v.topics)
  const labels = [
    ...new Set([
      ...item.topics.map((id) => topics?.items.find((t) => t.id === id)?.name ?? id),
      ...item.tags,
    ]),
  ]
  const reason = item.metadata?.priorityReason
  return labels.length || reason ? (
    <div className={s.labels}>
      {typeof reason === 'string' && (
        <span className={s.priority} title="根据快讯标题自动标注，非官方评级">
          本地重点 · {reason}
        </span>
      )}
      {labels.map((label) => (
        <span key={label}># {label}</span>
      ))}
    </div>
  ) : null
}
export function Controls({ item }: { item: Message }) {
  return (
    <div className={s.controls}>
      <button
        className={item.favorite ? s.active : ''}
        onClick={() => changeState(item, { favorite: !item.favorite })}
      >
        <Bookmark size={16} aria-hidden fill={item.favorite ? 'currentColor' : 'none'} />
        <span>{item.favorite ? '取消收藏' : '收藏'}</span>
      </button>
    </div>
  )
}
