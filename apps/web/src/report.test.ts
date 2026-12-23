import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { it, expect } from 'vitest'
import { ReportBody } from './Report'
import { JobView } from './Research'

it('只有任务中心折叠模型用量', () => {
  const job = {
    id: '1',
    action: 'search' as const,
    status: 'success' as const,
    createdAt: '2026-12-23T00:00:00Z',
    usage: { input_tokens: 15 },
  }
  const original = renderToStaticMarkup(createElement(JobView, { job }))
  expect(original).toContain('input_tokens 15')
  expect(original).not.toContain('模型用量')
  const center = renderToStaticMarkup(createElement(JobView, { job, inTaskCenter: true }))
  expect(center).toContain('<summary>模型用量</summary>')
})

it('报告中的不安全链接保留可读文字，禁止脚本、跟踪图片和本机文件链接', () => {
  const markdown = [
    '# 研究结论',
    '[原始证据](https://example.org/notice)',
    '[仅供讨论](javascript:alert%281%29)',
    '[尚未核实](file:///secret)',
    '![外部图片](https://example.org/pixel)',
    '<script>alert(1)</script>',
  ].join('\n\n')
  const html = renderToStaticMarkup(createElement(ReportBody, { markdown }))
  expect(html).toContain('研究结论')
  expect(html).toContain('href="https://example.org/notice"')
  expect(html).toContain('仅供讨论')
  expect(html).toContain('尚未核实')
  expect(html).not.toMatch(/<img|<script|javascript:|file:|pixel/)
})
