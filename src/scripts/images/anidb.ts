import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createAnidbCache } from '../../libs/anidb/cache.js'
import { buildMalToAnidbMap } from '../../libs/anidb/dump.js'
import { defaultFetchResponse } from '../../libs/anidb/source.js'
import { createCharacterSource } from '../../libs/images/anidb/client.js'
import { assertWritableTarget } from '../../libs/images/anidb/db-guard.js'
import { matchCast } from '../../libs/images/anidb/match.js'
import { parseAnidbCharacters } from '../../libs/images/anidb/parse.js'

/**
 * AniDB character images (see docs/images/ANIDB.md). Cached XML first, then
 * the HTTP API (<= 1 request / 2.5 s, no proxy, stops on a ban).
 *
 *   bun src/scripts/images/anidb.ts [--dry] [--limit N] [--from-cache-only]
 *     [--max-requests N]
 *     [--allow-remote]
 *
 * Writes are refused unless DATABASE_URL points at localhost; `--allow-remote`
 * opts in to a remote DB (e.g. production via a Tailscale forward to
 * `anidev-db:5432`) and prints the target host (never the password).
 */

const DUMP_FILE = '.cache/anime-offline-database-minified.json'
const SPACING_SECONDS = 2.5

const numberFlag = (argv: string[], name: string): number | undefined => {
  const index = argv.indexOf(name)
  if (index < 0) return undefined
  const value = Number(argv[index + 1])
  if (!Number.isInteger(value) || value <= 0)
    throw new Error(`${name} must be a positive integer`)
  return value
}

const main = async () => {
  const argv = process.argv.slice(2)
  const dry = argv.includes('--dry')
  const fromCacheOnly = argv.includes('--from-cache-only')
  const limit = numberFlag(argv, '--limit')
  const maxRequests = numberFlag(argv, '--max-requests')
  const client = process.env.ANIDB_CLIENT?.trim()
  const clientver = process.env.ANIDB_CLIENTVER?.trim()
  if (!fromCacheOnly && (!client || !clientver))
    throw new Error('ANIDB_CLIENT and ANIDB_CLIENTVER are required')
  if (!dry) {
    const remoteHost = assertWritableTarget(
      process.env.DATABASE_URL,
      argv.includes('--allow-remote')
    )
    if (remoteHost) console.log(`REMOTE target: ${remoteHost}`)
  }
  if (!existsSync(DUMP_FILE)) throw new Error(`${DUMP_FILE} is missing`)

  const malToAnidb = buildMalToAnidbMap(
    JSON.parse(await readFile(DUMP_FILE, 'utf8'))
  )
  const store = await import('../../libs/images/anidb/store.js')
  const { closeDb } = await import('../../libs/db.js')
  try {
    const cache = createAnidbCache()
    const mapped = (await store.loadCastAnimeIds()).filter((id) =>
      malToAnidb.has(id)
    )
    const cached = mapped.filter((id) => cache.has(malToAnidb.get(id)!))
    const uncached = mapped.filter((id) => !cache.has(malToAnidb.get(id)!))
    const order = fromCacheOnly ? cached : [...cached, ...uncached]
    const targets = limit ? order.slice(0, limit) : order
    console.log(
      `${dry ? 'DRY ' : ''}mapped anime with cast ${mapped.length}: cached ${cached.length}, uncached ${uncached.length} (~${((uncached.length * SPACING_SECONDS) / 3600).toFixed(1)} h at ${SPACING_SECONDS}s/request); targets ${targets.length}`
    )

    const source = createCharacterSource({
      client: client ?? '',
      clientver: clientver ?? '',
      cache,
      fetchResponse: defaultFetchResponse,
      fromCacheOnly,
      maxRequests,
    })
    const ids = await store.loadAnidbIds()
    const t = {
      anime: 0,
      matched: 0,
      ambiguous: 0,
      noPicture: 0,
      inserted: 0,
      anidbIdSet: 0,
      idConflict: 0,
    }
    for (const malId of targets) {
      const xml = await source.get(malToAnidb.get(malId)!)
      if (source.stopReason || source.budgetReached) break
      if (!xml) continue
      t.anime++
      const result = matchCast(
        await store.loadCast(malId),
        parseAnidbCharacters(xml)
      )
      t.ambiguous += result.ambiguous
      t.noPicture += result.noPicture
      for (const m of result.matches) {
        t.matched++
        const current = ids.byCharacter.get(m.characterId)
        if (current !== undefined && current !== m.anidbId) {
          t.idConflict++
          continue
        }
        if (dry) continue
        t.inserted += await store.saveAnidbImage(m.characterId, m.picture)
        if (current === undefined && !ids.byAnidb.has(m.anidbId)) {
          if (await store.setAnidbId(m.characterId, m.anidbId)) {
            t.anidbIdSet++
            ids.byCharacter.set(m.characterId, m.anidbId)
            ids.byAnidb.set(m.anidbId, m.characterId)
          }
        }
      }
    }
    if (source.stopReason) console.error(`STOPPED: ${source.stopReason}`)
    if (source.budgetReached) console.log('max-requests budget reached')
    console.log(
      `done${dry ? ' (dry: nothing written)' : ''}: anime processed ${t.anime}, characters matched ${t.matched}, ambiguous ${t.ambiguous}, no-picture ${t.noPicture}, id-conflict ${t.idConflict}, inserted ${t.inserted}, anidb_id set ${t.anidbIdSet}; requests ${source.stats.requested}, cached reads ${source.stats.cached}`
    )
  } finally {
    await closeDb()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
