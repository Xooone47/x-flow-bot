import { load } from 'cheerio'
import { XMLValidator } from 'fast-xml-parser'
import type { Entry } from '@xflow/contracts'
import { cleanPage, compact } from './preview'
import { SourceError, validateUrl } from './public-http'

export function isoDate(value?: string) {
  const time = value ? Date.parse(value) : NaN
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined
}

export function articleLink(link: string, base: string) {
  const url = URL.parse(link, base)
  if (!url) throw new SourceError('原文链接格式无效')
  validateUrl(url.href)
  return url.href
}

function plain(value: string) {
  return compact(cleanPage(value)('body').text())
}

export function parseFeed(xml: string, url: string): Entry[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml) || XMLValidator.validate(xml) !== true)
    throw new SourceError('订阅 XML 格式无效')
  const $ = load(xml, { xml: true })
  const root = $.root().children().first()
  const atom = root.is('feed')
  if (!atom && !root.is('rss,rdf\\:RDF')) throw new SourceError('未识别 RSS 或 Atom 订阅')
  const base = new URL(root.attr('xml:base') || url, url).href
  const rows = atom ? root.children('entry') : $('channel > item,rdf\\:RDF > item')
  if (!rows.length && !atom && !$('channel').length) throw new SourceError('订阅缺少频道')
  return rows.toArray().map((element) => {
    const row = $(element)
    const text = (selector: string) => row.children(selector).first().text().trim()
    const link = atom
      ? row.children('link[rel="alternate"],link:not([rel])').first().attr('href')
      : text('link')
    const externalId = text(atom ? 'id' : 'guid')
    const original = link || (!atom && /^https?:\/\//i.test(externalId) ? externalId : undefined)
    const full = row.children(atom ? 'content' : 'content\\:encoded').first()
    const content = plain(full.attr('type') === 'xhtml' ? full.html() || '' : full.text())
    const summary = plain(text(atom ? 'summary' : 'description'))
    const title = compact(text('title')) || (content || summary).slice(0, 100) || original
    if (!title) throw new SourceError('订阅条目缺少可读内容')
    return {
      title,
      externalId: externalId || undefined,
      url: original ? articleLink(original, new URL(row.attr('xml:base') || base, base).href) : undefined,
      content: content || summary,
      kind: content ? 'full' : 'summary',
      author: (atom ? row.find('author > name').first().text() : text('dc\\:creator,author')) || undefined,
      publishedAt: isoDate(text(atom ? 'published' : 'pubDate,dc\\:date') || text('updated')),
      tags: row
        .children('category')
        .toArray()
        .map((tag) => compact($(tag).attr('term') || $(tag).text()))
        .filter(Boolean),
    }
  })
}
