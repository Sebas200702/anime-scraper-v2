import fs from 'node:fs'
import { closeDb, pool } from '../libs/db.js'

/**
 * Fills `character.about` from AniList for characters that still have none.
 *
 * MAL has no API for manga casts, so manga-only characters can only be filled
 * one HTML page at a time. AniList returns 50 characters per GraphQL request
 * (`Page { characters(id_in: …) }`), and every proxy has its own rate budget,
 * so this is orders of magnitude faster. The stored text keeps AniList's
 * markdown (`__Label:__`, links, `~!spoiler!~`), the same format as the
 * existing AniList-origin rows.
 *
 * Only NULL `about` is written (never overwrites), and only when exactly one
 * catalog character maps to the AniList id (conflicting ids are skipped).
 *
 *   bun src/scripts/fillCharacterAboutAnilist.ts --scope=manga-only [--dry] [--limit=N]
 *   bun src/scripts/fillCharacterAboutAnilist.ts --scope=all
 *
 * Env: FILL_ANILIST_DELAY_MS (per-proxy spacing, default 2500 ≈ 24 req/min/IP).
 */

const PAGE_SIZE = 50
const DELAY_MS = Number(process.env.FILL_ANILIST_DELAY_MS ?? 2_500)

const QUERY = `query ($ids: [Int]) {
  Page(perPage: ${PAGE_SIZE}) {
    characters(id_in: $ids) { id description(asHtml: false) }
  }
}`

const args = process.argv.slice(2)
const argValue = (name: string) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
const scope = argValue('scope') ?? 'manga-only'
const dry = args.includes('--dry')
const limit = Number(argValue('limit') ?? 0)

if (scope !== 'manga-only' && scope !== 'all') {
  throw new Error('--scope must be manga-only or all')
}

const proxies: string[] = JSON.parse(
  fs.readFileSync(new URL('../../proxies.json', import.meta.url), 'utf8')
)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const stats = {
  requests: 0,
  retries: 0,
  rateLimited: 0,
  errors: 0,
  found: 0,
  empty: 0,
  written: 0,
}

type Target = { anilistId: number; characterId: number }

const loadTargets = async (): Promise<Target[]> => {
  // AniList id: character_external first (curated by the cast rebuild), then
  // character.anilist_id, then the synthetic id (1e9 + AniList id).
  const { rows } = await pool.query<{ anilist_id: number; mal_id: number }>(
    `
    WITH cand AS (
      SELECT c.mal_id,
             COALESCE(e.anilist_id, c.anilist_id,
                      CASE WHEN c.mal_id >= 1000000000 AND c.mal_id < 2000000000
                           THEN c.mal_id - 1000000000 END) AS anilist_id
      FROM "character" c
      LEFT JOIN character_external e ON e.character_id = c.mal_id
      WHERE c.about IS NULL
        AND c.mal_id NOT BETWEEN 999000000 AND 999999999
        AND ($1 = 'all' OR NOT EXISTS (
              SELECT 1 FROM anime_character ac WHERE ac.character_id = c.mal_id))
    ), uniq AS (
      SELECT anilist_id FROM cand WHERE anilist_id IS NOT NULL
      GROUP BY anilist_id HAVING count(*) = 1
    )
    SELECT cand.anilist_id, cand.mal_id
    FROM cand JOIN uniq USING (anilist_id)
    ORDER BY cand.anilist_id
    `,
    [scope]
  )
  const targets = rows.map((r) => ({
    anilistId: r.anilist_id,
    characterId: r.mal_id,
  }))
  return limit > 0 ? targets.slice(0, limit) : targets
}

const fetchPage = async (
  ids: number[],
  proxy: string,
  nextAt: { value: number }
): Promise<{ id: number; description: string | null }[] | null> => {
  for (let attempt = 1; attempt <= 6; attempt++) {
    const wait = nextAt.value - Date.now()
    if (wait > 0) await sleep(wait)
    nextAt.value = Date.now() + DELAY_MS
    stats.requests++
    try {
      const res = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query: QUERY, variables: { ids } }),
        proxy: `http://${proxy}`,
        signal: AbortSignal.timeout(40_000),
      } as RequestInit)

      if (res.status === 429) {
        stats.rateLimited++
        const retryAfter = Number(res.headers.get('retry-after') ?? 60)
        nextAt.value = Date.now() + Math.min(retryAfter, 70) * 1_000
        continue
      }
      if (!res.ok) {
        stats.retries++
        await sleep(1_000 * attempt)
        continue
      }
      const json = (await res.json()) as {
        data?: {
          Page?: { characters?: { id: number; description: string | null }[] }
        }
        errors?: { message: string }[]
      }
      if (json.errors?.length || !json.data?.Page?.characters) {
        stats.retries++
        await sleep(1_000 * attempt)
        continue
      }
      return json.data.Page.characters
    } catch {
      stats.retries++
      await sleep(1_000 * attempt)
    }
  }
  stats.errors++
  return null
}

const writeAbouts = async (rows: { characterId: number; about: string }[]) => {
  if (rows.length === 0 || dry) return 0
  const { rowCount } = await pool.query(
    `UPDATE "character" c SET about = v.about
     FROM unnest($1::int[], $2::text[]) AS v(id, about)
     WHERE c.mal_id = v.id AND c.about IS NULL`,
    [rows.map((r) => r.characterId), rows.map((r) => r.about)]
  )
  return rowCount ?? 0
}

const main = async () => {
  const targets = await loadTargets()
  const byAnilist = new Map(targets.map((t) => [t.anilistId, t.characterId]))
  const pages: number[][] = []
  for (let i = 0; i < targets.length; i += PAGE_SIZE) {
    pages.push(targets.slice(i, i + PAGE_SIZE).map((t) => t.anilistId))
  }
  console.log(
    `scope=${scope}${dry ? ' DRY' : ''}: ${targets.length} characters, ${pages.length} requests, ${proxies.length} proxies, ${DELAY_MS} ms/proxy`
  )

  const started = Date.now()
  let cursor = 0
  const progress = setInterval(() => {
    const mins = (Date.now() - started) / 60_000
    console.log(
      `[${mins.toFixed(1)} min] pages ${Math.min(cursor, pages.length)}/${pages.length} · found ${stats.found} · empty ${stats.empty} · written ${stats.written} · 429 ${stats.rateLimited} · retries ${stats.retries} · failed pages ${stats.errors}`
    )
  }, 15_000)

  const worker = async (proxy: string) => {
    const nextAt = { value: 0 }
    while (cursor < pages.length) {
      const ids = pages[cursor++]!
      const chars = await fetchPage(ids, proxy, nextAt)
      if (!chars) continue
      const rows: { characterId: number; about: string }[] = []
      for (const ch of chars) {
        const characterId = byAnilist.get(ch.id)
        const about = ch.description?.trim()
        if (characterId === undefined) continue
        if (!about) {
          stats.empty++
          continue
        }
        stats.found++
        rows.push({ characterId, about })
      }
      // Read the counter after the await: `x += await f()` would load `x`
      // before awaiting and lose the other workers' increments.
      const written = await writeAbouts(rows)
      stats.written += written
    }
  }

  await Promise.all(proxies.map((p) => worker(p)))
  clearInterval(progress)
  const mins = (Date.now() - started) / 60_000
  console.log(
    `done in ${mins.toFixed(1)} min: requests ${stats.requests} · found ${stats.found} · empty ${stats.empty} · written ${stats.written} · 429 ${stats.rateLimited} · failed pages ${stats.errors}`
  )
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(closeDb)
