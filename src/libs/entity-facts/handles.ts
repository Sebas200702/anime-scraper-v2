/** Profile links from the social lines of a biography. */
import type { ProfileLink } from '../../types/entityFacts.js'
import { cleanUrl } from '../wikidata-facts/extras/links.js'

interface Site {
  site: string
  hosts: RegExp
  handle: RegExp
  url: (handle: string) => string
}

const X: Site = {
  site: 'X',
  hosts: /^(www\.)?(x|twitter)\.com$/,
  handle: /^@(\w{1,15})$/,
  url: (h) => `https://x.com/${h}`,
}

const SITES: Record<string, Site> = {
  x: X,
  twitter: X,
  pixiv: {
    site: 'Pixiv',
    hosts: /^(www\.)?pixiv\.net$/,
    handle: /^#(\d{1,10})$/,
    url: (h) => `https://www.pixiv.net/users/${h}`,
  },
  instagram: {
    site: 'Instagram',
    hosts: /^(www\.)?instagram\.com$/,
    handle: /^@([\w.]{1,30})$/,
    url: (h) => `https://www.instagram.com/${h}/`,
  },
  youtube: {
    site: 'YouTube',
    hosts: /^(www\.)?youtube\.com$/,
    handle: /^(@[\w.-]{3,30}|UC[\w-]{22})$/,
    url: (h) =>
      h.startsWith('@')
        ? `https://www.youtube.com/${h}`
        : `https://www.youtube.com/channel/${h}`,
  },
}

const read = (site: Site, part: string): string | null => {
  const token = part.replace(/\/$/, '')
  if (/^https?:\/\//i.test(token)) {
    const url = cleanUrl(token)
    if (!url) return null
    const { hostname, pathname } = new URL(url)
    return site.hosts.test(hostname) && pathname.length > 1 ? url : null
  }
  const handle = site.handle.exec(token)?.[1]
  return handle ? site.url(handle) : null
}

/** Empty unless the label is exactly a site's name. */
export const linksFromLine = (label: string, value: string): ProfileLink[] => {
  const site = SITES[label.replace(/ (?:channel|id)$/, '')]
  if (!site) return []
  return value.split(/[,\s]+/).flatMap((part) => {
    const url = read(site, part)
    return url ? [{ site: site.site, url }] : []
  })
}
