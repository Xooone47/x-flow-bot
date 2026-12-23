import { describe, expect, it } from 'vitest'
import {
  isWebLink,
  splitTerms,
  isOriginalPreview,
  relatedJobs,
  queryString,
  jobPayload,
  feedSummary,
} from './reader'

describe('手动收录', () => {
  it('保留带前导零的股票代码、短语和百分号，忽略重复标签', () => {
    expect(splitTerms(' 000001, X Flow，降幅 80%\n000001, ,')).toEqual(['000001', 'X Flow', '降幅 80%'])
  })

  it('编辑正文或替换网址后不能再声称保留了预览原文', () => {
    const preview = { url: 'https://example.org/a', body: '下降 80%' }
    expect(isOriginalPreview(preview, preview)).toBe(true)
    expect(isOriginalPreview({ ...preview, body: '下降 90%' }, preview)).toBe(false)
    expect(isOriginalPreview({ ...preview, url: 'https://example.org/b' }, preview)).toBe(false)
    expect(isOriginalPreview(preview)).toBe(false)
  })
})

describe('阅读工作台', () => {
  it('把 HNRSS 的重复网址换成站点和讨论数据，保留普通摘要', () => {
    const url = 'https://example.org/news'
    const content =
      'Article URL: ' +
      url +
      ' Comments URL: https://news.ycombinator.com/item?id=10 Points: 20 # Comments: 8'
    expect(feedSummary({ url, content })).toBe('example.org · 20 分 · 8 条评论')
    expect(feedSummary({ url, content: content.replace('Article URL: ' + url, '讨论正文') })).toBe(
      '讨论正文 · 20 分 · 8 条评论',
    )
    expect(feedSummary({ url, content: '正文内容' })).toBe('正文内容')
  })
  it('分页游标和搜索词逐字传递，本地日期覆盖当日最后一毫秒', () => {
    const query = new URLSearchParams(
      queryString(
        {
          q: '000001 +80%',
          state: 'favorite',
          sourceId: 'rss',
          from: '2025-05-01',
          to: '2025-05-01',
        },
        { cursor: 'a+/=' },
      ),
    )
    expect(Object.fromEntries(query)).toEqual({
      q: '000001 +80%',
      state: 'favorite',
      sourceId: 'rss',
      cursor: 'a+/=',
      from: new Date(2025, 4, 1).toISOString(),
      to: new Date(2025, 4, 1, 23, 59, 59, 999).toISOString(),
    })
  })
  it('重试任务版本不变，不把历史结果或错误作为新输入发送', () => {
    const job = {
      action: 'research' as const,
      messageId: 'm',
      revision: 2,
      materialIds: ['a:0'],
      parentId: 'p',
      question: '证据？',
      online: false,
      error: '旧错误',
      id: 'j',
      status: 'failed',
    }
    expect(jobPayload(job)).toEqual({
      action: 'research',
      messageId: 'm',
      revision: 2,
      materialIds: ['a:0'],
      parentId: 'p',
      question: '证据？',
      online: false,
      regenerate: true,
    })
  })
  it.each([
    'javascript:alert(1)',
    'file:///tmp/report.md',
    'data:text/html,payload',
    '//example.org',
    'https://user:pass@example.org',
  ])('不把外部材料 %s 渲染成可点击链接', (url) => expect(isWebLink(url)).toBe(false))
  it('允许带查询参数的公开网页链接', () => {
    expect(isWebLink('https://example.org/a?q=科技')).toBe(true)
  })
  it('A 任务晚于 B 返回时，B 面板仍只显示自己的任务', () => {
    const b = { messageId: 'b', id: 'b-1' }
    const jobs = [{ messageId: 'a', id: 'a-2' }, b, { id: 'search' }]
    expect(relatedJobs(jobs, 'b')).toEqual([b])
  })
})
