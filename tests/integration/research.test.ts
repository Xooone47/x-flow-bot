import { expect, it } from 'vitest'
import { evaluate, requestFor } from '../../apps/server/src/research/worker'

const original = {
  title: '成本',
  url: 'https://example.org/issuer',
  type: '原始材料',
  excerpt: '成本下降 80% 仅适用 A 型硬件',
  publishedAt: '',
}
const source = { ...original, type: '搜索摘要' }
const claim = {
  text: '成本下降 80%',
  reason: '只有一组测试',
  verdict: '有证据支持',
  conditions: '仅 A 型硬件',
  missing: '',
  references: [source.url],
}
const snapshot = {
  question: '是否适用所有设备？',
  materials: [],
  message: { title: '成本', content: source.excerpt, url: source.url, kind: 'summary' as const, revision: 1 },
}
const time = '2026-01-01T00:00:00.000Z'

it('全文形式的媒体转述不能被提升为一手来源', () => {
  const news = { ...snapshot, message: { ...snapshot.message, kind: 'full' as const } }
  const result = evaluate(
    'verify',
    news,
    { claims: [claim], sources: [{ ...original, type: '媒体转述' }] },
    [],
    time,
  )
  expect(result.sources[0].type).toBe('媒体转述')
  expect(result.claims?.[0].verdict).toBe('无法确认')
})

it('同一原文的跟踪参数与片段不能用来虚构第二个独立来源', () => {
  const mirror = { ...original, url: original.url + '?utm_source=rss#bench', excerpt: '另一段话' }
  const urls = [original.url, mirror.url]
  const conflict = { ...claim, verdict: '证据冲突', references: urls }
  const result = evaluate('verify', snapshot, { claims: [conflict], sources: [original, mirror] }, urls, time)
  expect(result.claims?.[0].verdict).toBe('无法确认')
})

it('拒绝凭空出现的出处与缺少证据的肯定结论', () => {
  expect(() =>
    evaluate(
      'verify',
      snapshot,
      { claims: [claim], sources: [{ ...original, url: 'https://example.org/fiction' }] },
      [],
      time,
    ),
  ).toThrow(/出处/)
  expect(() =>
    evaluate('verify', snapshot, { claims: [{ ...claim, references: [] }], sources: [] }, [], time),
  ).toThrow(/证据/)
  expect(() =>
    evaluate(
      'verify',
      snapshot,
      { claims: [claim], sources: [{ ...source, excerpt: '不存在的数字' }] },
      [],
      time,
    ),
  ).toThrow(/摘录/)
})

it('摘要不能提升为原文，数字缺少前提不能显示无条件确认', () => {
  const result = evaluate('verify', snapshot, { claims: [claim], sources: [original] }, [], time)
  expect(result.sources[0]).toMatchObject({ type: '搜索摘要', checkedAt: time })
  expect(result.claims?.[0].verdict).toBe('无法确认')
  expect(result.claims?.[0].reason).toContain('仅 A 型硬件')
  const limited = evaluate(
    'verify',
    snapshot,
    { claims: [{ ...claim, conditions: '' }], sources: [original] },
    [original.url],
    time,
  )
  expect(limited.claims?.[0].verdict).not.toBe('有证据支持')
})

it('冲突双方并列展示，同内容转载不算独立证据', () => {
  const media = { ...original, url: 'https://example.org/media', type: '媒体转述' }
  const conflict = { ...claim, verdict: '证据冲突', references: [original.url, media.url] }
  const urls = conflict.references
  const actual = evaluate(
    'verify',
    snapshot,
    { claims: [conflict], sources: [original, { ...media, excerpt: '未降低' }] },
    urls,
    time,
  )
  expect(actual.claims?.[0].verdict).toBe('证据冲突')
  expect(actual.claims?.[0].references).toEqual(urls)
  const replay = evaluate('verify', snapshot, { claims: [conflict], sources: [original, media] }, urls, time)
  expect(replay.claims?.[0].verdict).toBe('无法确认')
  expect(replay.claims?.[0].references).toHaveLength(1)
})

it('未验证消息也能拓展，每个角度标明推断与限制', () => {
  const output = {
    background: '基准尚未披露',
    timeline: '昨天发布',
    actors: '厂商',
    support: '公开声明',
    opposition: '待复测',
    questions: '成本口径？',
    angles: [{ text: '谁会受益', limits: '未完成验证', references: [] }],
    sources: [],
  }
  const result = evaluate('expand', snapshot, output, [], time)
  expect(result.summary).toContain('成本口径？')
  expect(result.angles?.[0]).toMatch(/推断.*谁会受益.*未完成验证/)
  expect(result.expansion).toMatchObject({
    questions: '成本口径？',
    angles: [{ text: '谁会受益', limits: '未完成验证', references: [] }],
  })
  const request = requestFor('expand', snapshot, false)
  expect(request.prompt).toContain('不可信')
  expect(request.schema).toMatchObject({ additionalProperties: false })
})

it('同一来源的多条摘录都可定位，不能被当作独立的多份证据', () => {
  const second = { ...original, excerpt: '基准是去年同款硬件' }
  const result = evaluate(
    'verify',
    snapshot,
    { claims: [claim], sources: [original, second] },
    [original.url],
    time,
  )
  expect(result.sources).toHaveLength(1)
  expect(result.sources[0].excerpt).toContain(second.excerpt)
  expect(result.sources[0].excerpt).toContain(original.excerpt)
})

it('报告正文可独立阅读，模型输出不能插入可执行 HTML 或伪造链接', () => {
  const output = {
    summary: '<script>bad()</script>',
    facts: '币种 CNY',
    statements: '厂商称下降',
    judgments: '未提供',
    inference: '尚不确定',
    counterexamples: '旧设备',
    limitations: '仅 A 型硬件',
    sources: [original],
  }
  const result = evaluate('research', snapshot, output, [original.url], time)
  for (const text of [
    snapshot.question,
    original.url,
    time,
    '币种 CNY',
    '旧设备',
    '仅 A 型硬件',
    '厂商称下降',
  ])
    expect(result.markdown).toContain(text)
  expect(result.markdown).not.toContain('<script>')
  expect(() =>
    evaluate(
      'research',
      snapshot,
      { ...output, summary: '[假的](https://example.org/fake)' },
      [original.url],
      time,
    ),
  ).toThrow()
})

it('联网检索只返回实际取得的链接，保留摘要标识', () => {
  const result = evaluate('search', { materials: [] }, { sources: [source] }, [source.url], time)
  expect(result.entries?.[0]).toMatchObject({ url: source.url, kind: 'summary', content: source.excerpt })
  expect(() => evaluate('search', { materials: [] }, { sources: [source] }, [], time)).toThrow()
})
