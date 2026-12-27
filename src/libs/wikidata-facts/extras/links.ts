/** Links of an item: known sites only, without tracking parameters. */
import type { EntityLinkRow } from '../../../types/wikidataExtras.js'

export type Link = Omit<EntityLinkRow, 'id'>

const TRACKING =
  /^(utm_\w+|fbclid|gclid|igshid|igsh|si|ref|ref_src|ref_url|mc_cid|mc_eid)$/i
const DEAD = /(^|\.)(web\.archive\.org|archive\.(org|today|ph|is))$/i

export const cleanUrl = (raw: string): string | null => {
  if (!URL.canParse(raw) || raw.length > 300) return null
  const url = new URL(raw)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username || url.password || DEAD.test(url.hostname)) return null
  for (const key of [...url.searchParams.keys()])
    if (TRACKING.test(key)) url.searchParams.delete(key)
  url.hash = ''
  return url.toString()
}

const PROFILES: Record<
  string,
  [site: string, handle: RegExp, url: (handle: string) => string]
> = {
  x: ['X', /^\w{1,15}$/, (h) => `https://x.com/${h}`],
  instagram: [
    'Instagram',
    /^[\w.]{1,30}$/,
    (h) => `https://www.instagram.com/${h}/`,
  ],
  youtube: [
    'YouTube',
    /^UC[\w-]{22}$/,
    (h) => `https://www.youtube.com/channel/${h}`,
  ],
  tiktok: ['TikTok', /^[\w.]{2,24}$/, (h) => `https://www.tiktok.com/@${h}`],
  facebook: [
    'Facebook',
    /^[\w.-]{2,75}$/,
    (h) => `https://www.facebook.com/${h}`,
  ],
}

/** Accounts kept per site. */
const PER_SITE = 2

/** The same page over http or https, with or without a trailing slash. */
const pageKey = (url: string) =>
  url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')

export const websitesOf = (values: string[]): string[] => {
  const pages = new Map<string, string>()
  for (const raw of values) {
    const url = cleanUrl(raw)
    if (!url) continue
    const key = pageKey(url)
    if (!pages.has(key) || url.startsWith('https:')) pages.set(key, url)
  }
  return [...pages.values()].sort()
}

/** `[property, value]` pairs to link rows, one Wikipedia (English first). */
export const linksOf = (claims: [string, string][]): Link[] => {
  const of = (prop: string) =>
    claims.filter(([name]) => name === prop).map(([, value]) => value)
  const links: Link[] = websitesOf(of('website'))
    .slice(0, PER_SITE)
    .map((url) => ({ site: 'Official website', url, type: 'INFO' }))
  for (const [prop, [site, handle, build]] of Object.entries(PROFILES)) {
    const handles = of(prop)
      .filter((h) => handle.test(h))
      .sort()
    for (const h of handles.slice(0, PER_SITE))
      links.push({ site, url: build(h), type: 'SOCIAL' })
  }
  const article = [...of('wikipedia_en'), ...of('wikipedia_ja')]
    .map(cleanUrl)
    .find((url) => url !== null)
  if (article) links.push({ site: 'Wikipedia', url: article, type: 'INFO' })
  return links
}
