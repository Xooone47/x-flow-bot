import type { Entry, Source } from '@xflow/contracts'
import { articleLink, isoDate } from './feeds'
import { cleanPage, compact } from './preview'
import { SourceError } from './public-http'

export function parsePage(text: string, url: string, selectors: NonNullable<Source['selectors']>): Entry[] {
  const $ = cleanPage(text)
  const failure = new SourceError('网站提取规则失效，请检查选择器并重新试读')
  try {
    const base = new URL($('base[href]').first().attr('href') || url, url).href
    const items: Entry[] = $(selectors.item)
      .toArray()
      .map((element) => {
        const row = $(element)
        const find = (selector: string) => (row.is(selector) ? row : row.find(selector).first())
        const title = compact(find(selectors.title).text())
        const link = find(selectors.link).attr('href')
        if (!title || !link) throw failure
        const when = selectors.time ? find(selectors.time) : undefined
        const content = selectors.content ? compact(find(selectors.content).text()) : ''
        return {
          title,
          url: articleLink(link, base),
          publishedAt: isoDate(when?.attr('datetime') || when?.text()),
          content,
          kind: content ? 'full' : 'summary',
        }
      })
    if (
      !items.length ||
      (selectors.time && !items.some((item) => item.publishedAt)) ||
      (selectors.content && !items.some((item) => item.content))
    )
      throw failure
    return items
  } catch (error) {
    throw error instanceof SourceError ? error : failure
  }
}
