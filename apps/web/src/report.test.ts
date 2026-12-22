import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { it, expect } from 'vitest'
import { ReportBody } from './Report'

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
