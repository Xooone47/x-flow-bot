import { useEffect, useState } from 'react'
import { message } from 'antd'
import type {
  Artifact,
  Config,
  Entry,
  HithinkDraft,
  RecentFlash,
  Job,
  JobInput,
  Message,
  Page,
  Settings,
  Source,
  SourcesConfig,
  Tools,
  Topic,
} from '@xflow/contracts'

async function request<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const response = await fetch('/api' + path, {
    method,
    headers: data === undefined ? {} : { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  }).catch(() => {
    throw new Error('无法连接本地后台')
  })
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw new Error(error?.message || '请求失败，请检查本地后台')
  }
  return response.json()
}

export const api = {
  health: () => request<{ ok: boolean }>('/health'),
  feed: (query: string) => request<Page>('/messages?' + query),
  missingMessages: (ids: string[]) => request<string[]>('/messages/missing', 'POST', { ids }),
  detail: (id: string) => request<Message>('/messages/' + id),
  hithinkDetail: (id: string) => request<Message>('/messages/' + id + '/hithink-detail', 'POST'),
  capture: (entry: Entry) => request<Message>('/messages', 'POST', entry),
  preview: (url: string) => request<Entry>('/links/preview', 'POST', { url }),
  state: (id: string, patch: Pick<Message, 'favorite'>) =>
    request<Message>('/messages/' + id + '/state', 'PATCH', patch),
  topics: () => request<Config<Topic>>('/topics'),
  saveTopics: (config: Config<Topic>) => request<Config<Topic>>('/topics', 'PUT', config),
  sources: () => request<SourcesConfig>('/sources'),
  recentFlashes: () => request<RecentFlash[]>('/sources/hithink/recent'),
  saveGroup: (draft: HithinkDraft, revision: string) =>
    request<SourcesConfig>('/sources/hithink/group', 'PUT', {
      ...draft,
      revision,
    }),
  removeGroup: (revision: string) =>
    request<SourcesConfig>('/sources/hithink/group?revision=' + encodeURIComponent(revision), 'DELETE'),
  saveSource: (source: Source, revision: string) =>
    request<SourcesConfig>('/sources/' + source.id, 'PUT', { source, revision }),
  removeSource: (id: string, revision: string) =>
    request<SourcesConfig>('/sources/' + id + '?revision=' + encodeURIComponent(revision), 'DELETE'),
  sample: (source: Source) => request<{ items: Entry[] }>('/sources/preview', 'POST', source),
  refresh: (id: string) => request<{ added: number }>('/sources/' + id + '/refresh', 'POST'),
  tools: () => request<Tools>('/tools'),
  settings: () => request<Settings>('/settings'),
  saveSettings: (data: Pick<Settings, 'dailyLimit' | 'enabled' | 'accepted'>) =>
    request<Settings>('/settings', 'PATCH', data),
  search: (query: string, channel: string) =>
    request<{ items: Entry[] } | { job: Job }>('/search', 'POST', { query, channel }),
  jobs: () => request<{ items: Job[] }>('/jobs'),
  removeJob: (id: string) => request('/jobs/' + id, 'DELETE'),
  removeReport: (id: string, hash: string) => request('/artifacts/' + id, 'DELETE', { hash }),
  start: (input: JobInput) => request<Job>('/jobs', 'POST', input),
  cancel: (id: string) => request<Job>('/jobs/' + id + '/cancel', 'POST'),
  artifacts: () => request<{ items: Artifact[] }>('/artifacts'),
  report: (id: string) => request<Artifact>('/artifacts/' + id),
  saveReport: (id: string, hash: string, markdown: string) =>
    request<{ conflict: boolean; report: Artifact }>('/artifacts/' + id, 'POST', { hash, markdown }),
  reconcile: () => request<{ items: Artifact[] }>('/artifacts/reconcile', 'POST'),
}

export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (task: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await task()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

export function useResource<T>(load: () => Promise<T>, key = '') {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let current = true
    setError('')
    load().then(
      (result) => {
        if (current) setData(result)
      },
      (e) => {
        if (current) setError(e.message)
      },
    )
    return () => {
      current = false
    }
  }, [revision, key])
  return { data, error, reload: () => setRevision((v) => v + 1) }
}

export function notifyError(error: Error) {
  void message.error(error.message)
}
