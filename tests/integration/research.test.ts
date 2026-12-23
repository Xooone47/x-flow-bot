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

it('验证按断言降级，排除失效引用，不影响其他证据完整的断言', () => {
  const bad = { ...original, url: 'https://example.org/missing' }
  const output = {
    sources: [original, bad],
    claims: [
      claim,
      { ...claim, references: [original.url, bad.url] },
      { ...claim, references: [bad.url] },
      { ...claim, references: [] },
    ],
  }
  const result = evaluate(
    'verify',
    snapshot,
    output,
    [original.url],
    time,
    new Map([[bad.url, '网页读取失败']]),
  )
  expect(result.claims?.map((c) => c.verdict)).toEqual(['有证据支持', '无法确认', '无法确认', '无法确认'])
  expect(result.claims?.[1].references).toEqual([original.url])
  expect(result.claims?.[1].reason).toContain('部分引用未核实')
  expect(result.warning).toContain('网页读取失败')
  expect(JSON.stringify(result)).not.toContain(bad.url)
})

it('验证摘录与所选材料不符时保留断言，排除错误摘录', () => {
  const output = { claims: [claim], sources: [{ ...source, excerpt: '不存在的数字' }] }
  const result = evaluate('verify', snapshot, output, [], time)
  expect(result.sources).toEqual([])
  expect(result.claims?.[0]).toMatchObject({ verdict: '无法确认', references: [] })
  expect(result.warning).toContain('摘录不在所选材料中')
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

const expansion = {
  background: '基准尚未披露',
  timeline: '昨天发布',
  actors: '厂商',
  support: '公开声明',
  opposition: '待复测',
  questions: '成本口径？',
  angles: [{ text: '谁会受益', limits: '未完成验证', references: [] }],
  sources: [],
}
it('未验证消息也能拓展，每个角度标明推断与限制', () => {
  const result = evaluate('expand', snapshot, expansion, [], time)
  expect(result.warning).toBeUndefined()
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

it('拓展剔除未取得的出处及对应引用，保留可核对的来源和选题', () => {
  const missing = { ...original, url: 'https://example.org/unavailable', excerpt: '网页未能读取' }
  const output = {
    ...expansion,
    sources: [original, missing],
    angles: [{ ...expansion.angles[0], references: [original.url, missing.url] }],
  }
  const result = evaluate('expand', snapshot, output, [], time, new Map([[missing.url, '网页读取失败']]))
  expect(result.sources).toMatchObject([{ url: original.url, type: '搜索摘要' }])
  expect(result.expansion?.angles[0].references).toEqual([original.url])
  expect(result.angles?.[0]).toContain('部分引用未核实')
  expect(result.warning).toContain('网页读取失败')
  expect(JSON.stringify(result)).not.toContain(missing.url)
})

it('拓展可保留通过核对的外部引用，材料本身已匹配时不误报网页失败', () => {
  const external = { ...original, url: 'https://example.org/new', excerpt: '厂商在财报中披露基准' }
  const output = {
    ...expansion,
    sources: [source, external],
    angles: [{ ...expansion.angles[0], references: [source.url, external.url] }],
  }
  const result = evaluate(
    'expand',
    snapshot,
    output,
    [external.url],
    time,
    new Map([[source.url, '网页读取失败']]),
  )
  expect(result.warning).toBeUndefined()
  expect(result.expansion?.angles).toEqual(output.angles)
  expect(result.sources.map((item) => item.url)).toEqual([source.url, external.url])
})

it('拓展没有可用证据时仍保留选题并提示待核实，错误摘录和无出处引用不能成为证据', () => {
  const output = {
    ...expansion,
    sources: [{ ...source, excerpt: '不存在的数字' }],
    angles: [{ ...expansion.angles[0], references: [source.url, 'https://example.org/unknown'] }],
  }
  const result = evaluate('expand', snapshot, output, [], time)
  expect(result.warning).toContain('没有可核实的引用')
  expect(result.sources).toEqual([])
  expect(result.expansion?.angles[0].references).toEqual([])
  expect(result.angles?.[0]).toMatch(/谁会受益.*引用均未核实/)
  expect(JSON.stringify(result)).not.toContain('不存在的数字')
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
  const missing = evaluate('research', { materials: [] }, output, [], time)
  expect(missing.warning).toContain('没有可核实的引用')
  expect(missing.markdown).toContain('无法确认')
  expect(missing.markdown).not.toContain(original.url)
  const bad = { ...original, url: 'https://example.org/broken' }
  const partial = evaluate(
    'research',
    snapshot,
    {
      ...output,
      sources: [bad, original],
      facts: '第一项【来源1】。第二项【来源2】。',
    },
    [original.url],
    time,
    new Map([[bad.url, '网页读取失败']]),
  )
  expect(partial.markdown).toContain('第一项【引用未核实】。第二项【来源1】')
  expect(partial.markdown).toContain('网页读取失败')
  expect(partial.summary).toContain('待核实')
  expect(partial.sources.map((s) => s.url)).toEqual([original.url])
  expect(partial.markdown).not.toContain(bad.url)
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
