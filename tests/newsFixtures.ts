/** Fixtures sintéticas de noticias: nada copiado de terceros. */
import type { CatalogRow } from '../src/libs/news/titles.js'
import type { NewsFacts } from '../src/types/news.js'

export const rss = (items: string) => `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:media="http://search.yahoo.com/mrss/"><channel>${items}</channel></rss>`

export const item = (link: string, title: string, extra = '') =>
  `<item><title>${title}</title><link>${link}</link>
  <pubDate>Sat, 26 Dec 2026 10:00:00 GMT</pubDate>${extra}</item>`

export const row = (
  id: number,
  titles: string[],
  extra: Partial<CatalogRow> = {}
): CatalogRow => ({
  type: 'anime',
  id,
  titles,
  members: 50_000,
  isAdult: false,
  ...extra,
})

/** Values of a kind whatever their label: what was read, not if it is news. */
export const readOf = (facts: NewsFacts, kind: string): string[] => {
  const list = (key: string) => [(facts[key] as string | string[]) ?? []].flat()
  return [
    ...list(kind),
    ...[...list('background'), ...list('unknown')].flatMap((item) =>
      item.startsWith(`${kind}|`) ? [item.slice(kind.length + 1)] : []
    ),
  ]
}
