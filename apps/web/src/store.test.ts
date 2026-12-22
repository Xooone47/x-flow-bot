import { afterEach, expect, it, vi } from 'vitest'
import type { Message } from '@xflow/contracts'
import { api } from './api'
import { connect, select, useReader } from './store'

const item: Message = {
  id: 'old',
  sourceId: 'manual',
  sourceName: '手动收录',
  title: '原始记录',
  content: '原文',
  tags: [],
  topics: [],
  revision: 1,
  createdAt: '2026-01-01T00:00:00Z',
  ignored: false,
  favorite: false,
  pending: false,
}

const streams: TestStream[] = []
class TestStream {
  static CLOSED = 2
  readyState = 2
  onopen?: () => void
  onerror?: () => void
  close() {}
  constructor() {
    streams.push(this)
  }
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
  streams.length = 0
  useReader.setState(useReader.getInitialState(), true)
})
it('打开消息只加载详情，不修改任何状态', () => {
  const update = vi.spyOn(api, 'state').mockResolvedValue(item)
  const detail = vi.spyOn(api, 'detail').mockResolvedValue(item)
  select(item)
  expect(update).not.toHaveBeenCalled()
  expect(detail).toHaveBeenCalledWith(item.id)
})
it('后台重启后即使 SSE 已永久关闭也能重连，保留分页，按原筛选提示新消息', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('EventSource', TestStream)
  useReader.setState({
    filters: { q: 'AI', state: 'favorite' },
    feed: { items: [item], next: 'oldCursor', snapshot: 17, newCount: 0 },
  })
  vi.spyOn(api, 'health').mockResolvedValue({ ok: true })
  vi.spyOn(api, 'jobs').mockResolvedValue({ items: [] })
  vi.spyOn(api, 'topics').mockResolvedValue({ items: [], revision: 'abc' })
  vi.spyOn(api, 'sources').mockResolvedValue({
    items: [],
    revision: 'abc',
    hithink: { used: 0, limit: 600, daily: false },
  })
  vi.spyOn(api, 'feed').mockImplementation(async (query) => {
    const params = new URLSearchParams(query)
    const match =
      params.get('q') === 'AI' && params.get('snapshot') === '17' && params.get('state') === 'favorite'
    return { items: [], snapshot: 17, newCount: match ? 2 : 4 }
  })
  const stop = connect()
  try {
    streams[0].onerror?.()
    expect(useReader.getState().status).toBe('offline')
    await vi.advanceTimersByTimeAsync(5000)
    streams[1]?.onopen?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(useReader.getState().status).toBe('connected')
    expect(useReader.getState().feed).toEqual({ items: [item], next: 'oldCursor', snapshot: 17, newCount: 2 })
  } finally {
    stop()
  }
})
