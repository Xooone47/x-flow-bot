import { create } from 'zustand'
import type { Config, Job, Message, Notice, Page, SourcesConfig, Topic } from '@xflow/contracts'
import { api, notifyError } from './api'
import { queryString, type Filters } from './reader'

export type Panel =
  'sources' | 'topics' | 'ignored' | 'tools' | 'recovery' | 'tasks' | 'online' | 'add' | 'menu' | 'newSource'
export type Action = Exclude<Job['action'], 'search'>
type Store = {
  filters: Filters
  feed?: Page
  loading: boolean
  failure?: string
  status: 'connecting' | 'connected' | 'offline'
  selection?: Message
  action?: Action
  panel?: Panel
  sources?: SourcesConfig
  topics?: Config<Topic>
  jobs: Job[]
}
export const useReader = create<Store>(() => ({ status: 'connecting', loading: true, filters: {}, jobs: [] }))
const { getState: get, setState: set } = useReader
export const show = (panel?: Panel) => set({ panel })
export const closeDetail = () => set({ selection: undefined, action: undefined })
let requestId = 0
export async function load(filters: Filters = get().filters, more = false) {
  const id = ++requestId
  const previous = more ? get().feed : undefined
  if (filters !== get().filters) {
    closeDetail()
    set({ filters, feed: undefined })
  }
  set({ loading: true, failure: undefined })
  try {
    const next = await api.feed(queryString(filters, { cursor: previous?.next }))
    if (requestId !== id) return
    if (previous) {
      next.items = [...(get().feed?.items ?? []), ...next.items]
      next.newCount = get().feed?.newCount ?? 0
    }
    set({ feed: next })
  } catch (e) {
    if (requestId === id) set({ failure: (e as Error).message })
  } finally {
    if (requestId === id) set({ loading: false })
  }
}

async function checkNew() {
  const { feed, filters } = get()
  if (!feed) return load()
  const result = await api.feed(queryString(filters, { snapshot: feed.snapshot }))
  const active = get().feed
  if (active && active.snapshot === feed.snapshot && get().filters === filters) {
    set({ feed: { ...active, newCount: result.newCount } })
  }
}

export async function changeState(item: Message, patch: Parameters<typeof api.state>[1]) {
  try {
    const updated = await api.state(item.id, patch)
    const { selection, feed, filters } = get()
    if (selection?.id === updated.id) set({ selection: updated.ignored ? undefined : updated })
    if (!feed) return
    const items = feed.items
      .map((m) => (m.id === updated.id ? updated : m))
      .filter(
        (m) =>
          !m.ignored &&
          (filters.state !== 'favorite' || m.favorite) &&
          (filters.state !== 'pending' || m.pending),
      )
    set({ feed: { ...feed, items } })
    return updated
  } catch (e) {
    notifyError(e as Error)
  }
}

export function select(item: Message, action?: Action) {
  set({ selection: item, action, panel: undefined })
  api
    .detail(item.id)
    .then((updated) => {
      if (get().selection === item) set({ selection: updated })
    })
    .catch(notifyError)
}

let jobsVersion = 0
export async function refreshJobs() {
  const version = ++jobsVersion
  const { items } = await api.jobs()
  if (version === jobsVersion) set({ jobs: items })
}

export function connect() {
  let stream: EventSource
  let retry: ReturnType<typeof setTimeout>
  const failed = () => set({ status: 'offline' })
  const sources = () =>
    api
      .sources()
      .then((data) => set({ sources: data }))
      .catch(notifyError)
  function sync() {
    api
      .health()
      .then(() => {
        set({ status: 'connected' })
        checkNew().catch(failed)
        void sources()
        api
          .topics()
          .then((data) => set({ topics: data }))
          .catch(notifyError)
        refreshJobs().catch(notifyError)
      })
      .catch(failed)
  }
  function start() {
    stream = new EventSource('/api/events')
    stream.onopen = sync
    stream.onerror = () => {
      failed()
      // 代理返回 5xx 时，浏览器可能永久关闭连接。
      if (stream.readyState === EventSource.CLOSED) retry = setTimeout(start, 3000)
    }
    stream.onmessage = (event) => {
      const notice: Notice = JSON.parse(event.data)
      if (notice.type === 'jobs') refreshJobs().catch(notifyError)
      if (notice.type === 'messages') checkNew().catch(notifyError)
      if (notice.type === 'sources') void sources()
    }
  }
  start()
  return () => {
    clearTimeout(retry)
    stream.close()
  }
}
