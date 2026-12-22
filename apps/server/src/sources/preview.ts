import { load } from 'cheerio'
import type { Entry } from '@xflow/contracts'
import { publicDocument } from './public-http'
export { validateUrl } from './public-http'

export function cleanPage(text: string) {
  const $ = load(text)
  $('script,style,noscript,template,iframe,svg,form,[hidden]').remove()
  $('p,br,li,article,h1,h2,h3,div').after(' ')
  return $
}

export function compact(text: string) {
  return text.replace(/\s+/g, ' ').trim()
}

export async function preview(value: string): Promise<Entry> {
  const { url, text } = await publicDocument(value)
  const $ = cleanPage(text)
  $('nav,aside,footer').remove()
  const title =
    compact(
      $('meta[property="og:title"]').attr('content') || $('title').first().text() || $('h1').first().text(),
    ) || url
  if (compact($('h1').first().text()) === title) $('h1').first().remove()
  const content = compact($('article').first().text() || $('main').first().text() || $('body').text())
  const description = compact(
    $('meta[name="description"],meta[property="og:description"]').first().attr('content') ?? '',
  )
  return { url, title, content: content || description, kind: content ? 'full' : 'summary' }
}
