/**
 * AnimeThemes artists: GraphQL download with a resumable page cache, and the
 * reduced shape the matching needs. Raw pages are kept untouched.
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const AT_CACHE_DIR = '.cache/images/animethemes'
export const AT_URL = 'https://graphql.animethemes.moe/'
export const AT_USER_AGENT = 'anime-image-backfill/1.0'
/** At most 60 requests per minute. */
export const AT_SPACING_MS = 1100
const PAGE_SIZE = 100
const PAGE_FILE = /^artists-100-page-\d+\.json$/

export interface AtArtist {
  id: number
  slug: string
  names: string[]
  animeIds: number[]
  titles: string[]
  malPeople: number[]
  anilist: number[]
  anidb: number[]
  ann: number[]
  /** Largest cover; the small one is the same picture. */
  image?: string
}

interface Edges<T> {
  edges: { node: T }[]
}
interface Resource {
  site: string
  externalId: number | null
  link: string | null
}
interface RawPerformance {
  song: {
    title: { romaji: string | null; native: string | null } | null
    animethemes: { anime: { resources: Edges<Resource> } | null }[] | null
  } | null
}
export interface RawArtist {
  id: number
  slug: string
  name: { main: string; native: string | null }
  synonyms: { text: string }[] | null
  images: Edges<{ facet: string; link: string }>
  resources: Edges<Resource>
  performances: RawPerformance[] | null
  memberPerformances: RawPerformance[] | null
}

export const parseArtist = (raw: RawArtist): AtArtist => {
  const resources = raw.resources.edges.map((e) => e.node)
  const ids = (site: string, path?: string) => [
    ...new Set(
      resources
        .filter((r) => r.site === site && r.externalId)
        .filter((r) => !path || r.link?.includes(path))
        .map((r) => Number(r.externalId))
    ),
  ]
  const animeIds = new Set<number>()
  const titles = new Set<string>()
  for (const p of [
    ...(raw.performances ?? []),
    ...(raw.memberPerformances ?? []),
  ]) {
    const title = p.song?.title
    for (const t of [title?.romaji, title?.native]) if (t) titles.add(t)
    for (const theme of p.song?.animethemes ?? [])
      for (const { node } of theme.anime?.resources.edges ?? [])
        if (node.site === 'MAL' && node.externalId)
          animeIds.add(Number(node.externalId))
  }
  return {
    id: raw.id,
    slug: raw.slug,
    names: [
      raw.name.main,
      raw.name.native,
      ...(raw.synonyms ?? []).map((s) => s.text),
    ].filter((n): n is string => Boolean(n)),
    animeIds: [...animeIds],
    titles: [...titles],
    malPeople: ids('MAL', '/people/'),
    anilist: ids('ANILIST', '/staff/'),
    anidb: ids('ANIDB'),
    ann: ids('ANN'),
    image: raw.images.edges.find((e) => e.node.facet === 'LARGE_COVER')?.node
      .link,
  }
}

const ANIME = 'anime{ id slug resources{edges{node{site externalId}}} }'
const SONG = `song{ id title{romaji native} animethemes{ type ${ANIME} } }`
const NODE = 'node{id slug name{main native}}'

export const artistQuery = (page: number): string =>
  `{ artistPagination(first:${PAGE_SIZE},page:${page}){
 paginatorInfo{ total currentPage lastPage hasMorePages perPage }
 data{ id slug name{main native} information synonyms{ id text language }
 images{edges{node{facet link}}} resources{edges{node{site externalId link}}}
 members{edges{alias as notes ${NODE}}} groups{edges{alias as notes ${NODE}}}
 performances{ alias as memberAlias memberAs member{id slug} ${SONG} }
 memberPerformances{ ${SONG} } } } }`

export interface FetchDeps {
  fetch: typeof fetch
  sleep: (ms: number) => Promise<void>
}

const pageName = (page: number) =>
  `artists-${PAGE_SIZE}-page-${String(page).padStart(4, '0')}.json`

const MAX_RETRIES = 3

/** Downloads every page into `dir`; pages already there are not asked again. */
export const downloadArtists = async (
  dir: string,
  deps: FetchDeps
): Promise<number> => {
  await mkdir(dir, { recursive: true })
  let requests = 0
  let retries = 0
  for (let page = 1; ; ) {
    const file = join(dir, pageName(page))
    let text: string
    if (existsSync(file)) text = await readFile(file, 'utf8')
    else {
      await deps.sleep(AT_SPACING_MS)
      requests++
      const res = await deps.fetch(AT_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': AT_USER_AGENT,
        },
        body: JSON.stringify({ query: artistQuery(page) }),
      })
      if (res.status === 429) {
        const wait = Number(res.headers.get('retry-after'))
        if (++retries > MAX_RETRIES || !wait || wait > 120)
          throw new Error('AnimeThemes answered 429, stopping')
        await deps.sleep((wait + 1) * 1000)
        continue
      }
      if (!res.ok) throw new Error(`AnimeThemes HTTP ${res.status}`)
      text = await res.text()
      if (JSON.parse(text).errors)
        throw new Error('AnimeThemes returned GraphQL errors')
      await writeFile(`${file}.tmp`, text)
      await rename(`${file}.tmp`, file)
    }
    if (!JSON.parse(text).data.artistPagination.paginatorInfo.hasMorePages)
      return requests
    page++
  }
}

/** Downloads a new copy beside the cache, then replaces it page by page. */
export const refreshArtists = async (
  dir: string,
  deps: FetchDeps
): Promise<number> => {
  const staging = join(dir, 'refresh')
  const requests = await downloadArtists(staging, deps)
  for (const name of await readdir(staging))
    if (PAGE_FILE.test(name)) await rename(join(staging, name), join(dir, name))
  return requests
}

export const loadArtists = async (dir: string): Promise<AtArtist[]> => {
  if (!existsSync(dir)) return []
  const out = new Map<number, AtArtist>()
  for (const name of (await readdir(dir))
    .filter((f) => PAGE_FILE.test(f))
    .sort()) {
    const page = JSON.parse(await readFile(join(dir, name), 'utf8'))
    for (const raw of page.data.artistPagination.data as RawArtist[])
      out.set(raw.id, parseArtist(raw))
  }
  return [...out.values()]
}
