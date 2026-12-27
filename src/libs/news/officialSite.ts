/** The official site a page links to. */
import { loadHtml } from './markup.js'
import { normalizeUrl } from './url.js'

const SOCIAL =
  /(^|\.)(x\.com|twitter\.com|facebook\.com|instagram\.com|youtube\.com|youtu\.be|tiktok\.com)$/

export const officialSite = (html: string): string | undefined => {
  const $ = loadHtml(html)
  for (const a of $('a[href]').toArray()) {
    const link = $(a)
    const before = (a.prev as { data?: string } | null)?.data ?? ''
    const labelled =
      /official (web ?)?site|sitio (web )?oficial|web oficial/i.test(
        link.text()
      ) || /(official (web ?)?site|sitio oficial):\s*$/i.test(before)
    const url = labelled ? normalizeUrl(link.attr('href') ?? '') : null
    if (url && url.length <= 200 && !SOCIAL.test(new URL(url).hostname))
      return url
  }
  return undefined
}
