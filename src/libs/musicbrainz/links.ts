/** Official website and own profiles of an artist, and its Wikidata item. */
import { type Link, cleanUrl } from '../wikidata-facts/extras/links.js'
import type { MbRelation } from './api.js'

const SITES: [string, RegExp][] = [
  ['X', /^(www\.)?(x|twitter)\.com$/],
  ['Instagram', /^(www\.)?instagram\.com$/],
  ['Facebook', /^(www\.)?facebook\.com$/],
  ['TikTok', /^(www\.)?tiktok\.com$/],
  ['YouTube', /^(www\.)?youtube\.com$/],
]
const SOCIAL_TYPES = new Set(['social network', 'youtube'])
const PER_SITE = 2

type Site = [string, NonNullable<Link['type']>]

const siteOf = (type: string, url: string): Site | null => {
  if (type === 'official homepage') return ['Official website', 'INFO']
  if (!SOCIAL_TYPES.has(type)) return null
  const { hostname } = new URL(url)
  const site = SITES.find(([, hosts]) => hosts.test(hostname))?.[0]
  return site ? [site, 'SOCIAL'] : null
}

export const officialLinks = (relations: MbRelation[]): Link[] => {
  const out: Link[] = []
  for (const relation of relations) {
    const url = relation.ended ? null : cleanUrl(relation.url?.resource ?? '')
    const site = url ? siteOf(relation.type, url) : null
    if (!url || !site) continue
    const [name, type] = site
    if (out.filter((l) => l.site === name).length >= PER_SITE) continue
    out.push({ site: name, url, type })
  }
  return out
}

export const wikidataIdOf = (relations: MbRelation[]): string | null => {
  const ids = relations.flatMap((r) => {
    const id =
      r.type === 'wikidata' &&
      /\/wiki\/(Q[1-9]\d*)$/.exec(r.url?.resource ?? '')?.[1]
    return id ? [id] : []
  })
  return new Set(ids).size === 1 ? (ids[0] as string) : null
}
