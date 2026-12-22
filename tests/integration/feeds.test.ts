import { expect, it } from 'vitest'
import { parseFeed } from '../../apps/server/src/sources/feeds'
import { parsePage } from '../../apps/server/src/sources/static-page'

const url = 'https://news.example.org/updates/feed'
it('RSS 保留长 ID 和摘要，清理 HTML 及缺失日期', () => {
  const [item] = parseFeed(
    `<rss version="2.0"><channel><item><title>一 &amp; 二</title><guid>009007199254740993</guid>
 <author>Research</author><category>AI</category><link>./story</link>
 <description><![CDATA[<p>摘要</p><script>alert(1)</script>]]></description></item></channel></rss>`,
    url,
  )
  expect(item).toMatchObject({
    title: '一 & 二',
    url: 'https://news.example.org/updates/story',
    externalId: '009007199254740993',
    author: 'Research',
    tags: ['AI'],
    content: '摘要',
    kind: 'summary',
  })
  expect(item.publishedAt).toBeUndefined()
})
it('Atom 使用替代链接和全文，解析时区与作者名', () => {
  const [item] = parseFeed(
    `<feed xmlns="http://www.w3.org/2005/Atom" xml:base="../"><entry><id>urn:story:02</id>
 <title>新消息</title><published>2026-01-01T08:00:00+08:00</published>
 <author><name>D</name></author><link rel="self" href="entry.xml"/><link rel="alternate" href="article" />
 <summary>导语</summary><content type="html">&lt;p&gt;正文&lt;/p&gt;</content></entry></feed>`,
    url,
  )
  expect(item).toMatchObject({
    externalId: 'urn:story:02',
    url: 'https://news.example.org/article',
    publishedAt: '2026-01-01T00:00:00.000Z',
    author: 'D',
    kind: 'full',
    content: '正文',
  })
})
it('RSS content:encoded 比描述优先', () => {
  expect(
    parseFeed(
      '<rss><channel><item><title>A</title><description>B</description><content:encoded>C</content:encoded></item></channel></rss>',
      url,
    )[0],
  ).toMatchObject({ content: 'C', kind: 'full' })
})
it.each([
  '<html>登录</html>',
  '<rss><channel><item></channel></rss>',
  '<!DOCTYPE x><rss><channel></channel></rss>',
])('拒绝无效或不安全的订阅 %s', (xml) => {
  expect(() => parseFeed(xml, url)).toThrow(/订阅/)
})

const selectors = { item: '.entry', title: 'h2', link: 'a', time: 'time', content: 'p' }
const page =
  '<li class="entry"><h2><a href="../article">文章</a></h2><time datetime="2026-01-01">今天</time><p>正文</p><script>bad()</script></li>'
it('静态页按列表项解析内容、链接和时间', () => {
  expect(parsePage(page, url, selectors)).toMatchObject([
    {
      title: '文章',
      url: 'https://news.example.org/article',
      content: '正文',
      kind: 'full',
      publishedAt: '2026-01-01T00:00:00.000Z',
    },
  ])
})
it.each(['item', 'title', 'link', 'time', 'content'])('静态页 %s 选择器失效要报错', (field) => {
  expect(() => parsePage(page, url, { ...selectors, [field]: '.missing' })).toThrow(/规则/)
})
it('不接收脚本协议的原文链接', () => {
  expect(() => parsePage(page.replace('../article', 'javascript:alert()'), url, selectors)).toThrow(/公开/)
})
