import { type SQL, sql } from 'drizzle-orm'
import { PLACEHOLDER_TITLE_PATTERN } from '../libs/mal/episodeList.js'
import { buildFillEpisodeTitlesSql } from '../repositories/malEpisodeTitles.js'

/**
 * Last-resort episode titles from AniList `streamingEpisodes`.
 *
 * Batches 50 MAL ids per request (`Page { media(idMal_in: …) }`) at most 1
 * request/second and fills only episodes whose title is empty or placeholder
 * shaped (same rules as the MAL episode-list source: never overwrites a real
 * title, never inserts rows). `streamingEpisodes.title` looks like
 * `Episode 12 - Title`; the prefix is stripped.
 *
 *   bun src/scripts/fillEpisodeTitlesAnilist.ts [--mal-id N] [--limit N] [--dry]
 */

const PAGE_SIZE = 50
const REQUEST_SPACING_MS = 1_000
const ANILIST_URL = 'https://graphql.anilist.co'

export interface AnilistArgs {
  malId: number | undefined
  limit: number | undefined
  dry: boolean
}

const readValue = (argv: string[], name: string): string | undefined => {
  const eq = argv.find((arg) => arg.startsWith(`${name}=`))
  if (eq) return eq.slice(name.length + 1)
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : undefined
}

const positiveInt = (raw: string | undefined, flag: string) => {
  if (raw === undefined) return undefined
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0)
    throw new Error(`${flag} inválido: ${raw}`)
  return value
}

export const parseAnilistArgs = (argv: string[]): AnilistArgs => ({
  malId: positiveInt(readValue(argv, '--mal-id'), '--mal-id'),
  limit: positiveInt(readValue(argv, '--limit'), '--limit'),
  dry: argv.includes('--dry'),
})

export const buildAnilistTitlesQuery = () => `query ($ids: [Int]) {
  Page(perPage: ${PAGE_SIZE}) {
    media(idMal_in: $ids, type: ANIME) { idMal streamingEpisodes { title } }
  }
}`

const EPISODE_PREFIX = /^Episode\s+(\d+)\s*[-–—:]\s*(.+)$/i

/** `Episode N - Title` → `{ number, title }`; the first entry per number wins. */
export const parseStreamingEpisodes = (
  entries: { title: string | null }[] | null | undefined
): { number: number; title: string }[] => {
  const seen = new Map<number, string>()
  for (const entry of entries ?? []) {
    const match = EPISODE_PREFIX.exec((entry.title ?? '').trim())
    if (!match) continue
    const number = Number(match[1])
    const title = match[2]!.trim()
    if (number < 1 || title.length === 0 || seen.has(number)) continue
    seen.set(number, title)
  }
  return [...seen].map(([number, title]) => ({ number, title }))
}

const candidatesSql = (args: AnilistArgs): SQL => {
  const one = args.malId ? sql` AND a.mal_id = ${args.malId}` : sql``
  const cap = args.limit ? sql` LIMIT ${args.limit}` : sql``
  return sql`
    SELECT a.mal_id FROM anime a
    WHERE EXISTS (SELECT 1 FROM episode e WHERE e.anime_id = a.mal_id
                  AND btrim(e.title) ~* ${PLACEHOLDER_TITLE_PATTERN})${one}
    ORDER BY a.members DESC NULLS LAST, a.mal_id${cap}`
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const fetchPage = async (ids: number[]) => {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await fetch(ANILIST_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        query: buildAnilistTitlesQuery(),
        variables: { ids },
      }),
      signal: AbortSignal.timeout(40_000),
    })
    if (res.status === 429) {
      await sleep(
        Math.min(Number(res.headers.get('retry-after') ?? 60), 70) * 1_000
      )
      continue
    }
    if (!res.ok) {
      await sleep(1_000 * attempt)
      continue
    }
    const json = (await res.json()) as {
      data?: {
        Page?: {
          media?: {
            idMal: number | null
            streamingEpisodes: { title: string | null }[] | null
          }[]
        }
      }
    }
    return json.data?.Page?.media ?? []
  }
  throw new Error('AniList: sin respuesta tras 5 intentos')
}

const main = async () => {
  const args = parseAnilistArgs(process.argv.slice(2))
  const { db, closeDb } = await import('../libs/db.js')
  try {
    const { rows } = await db.execute(candidatesSql(args))
    const ids = rows.map((r) => Number((r as { mal_id: number }).mal_id))
    console.log(
      `${args.dry ? 'DRY ' : ''}${ids.length} anime with placeholder episodes, ${Math.ceil(ids.length / PAGE_SIZE)} requests`
    )

    let found = 0
    let nextAt = 0
    for (let i = 0; i < ids.length; i += PAGE_SIZE) {
      const wait = nextAt - Date.now()
      if (wait > 0) await sleep(wait)
      nextAt = Date.now() + REQUEST_SPACING_MS

      const media = await fetchPage(ids.slice(i, i + PAGE_SIZE))
      const fills = media.flatMap((m) =>
        m.idMal
          ? parseStreamingEpisodes(m.streamingEpisodes).map((e) => ({
              animeId: m.idMal as number,
              number: e.number,
              title: e.title,
              aired: null,
            }))
          : []
      )
      found += fills.length
      if (fills.length > 0 && !args.dry)
        await db.execute(buildFillEpisodeTitlesSql(fills))
    }
    console.log(
      `done: ${found} candidate titles${args.dry ? ' (not written)' : ''}`
    )
  } finally {
    await closeDb()
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
