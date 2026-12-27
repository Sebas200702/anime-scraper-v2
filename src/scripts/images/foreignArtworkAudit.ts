/**
 * READ-ONLY audit of TVDB / TMDB / ani.zip artwork that belongs to another
 * title.
 *
 * `--out <dir>` writes the report somewhere else.
 *
 * Usage: bun src/scripts/images/foreignArtworkAudit.ts [--mal-id 1,2]
 *   [--reference anime-list-full.json]
 *
 * Writes `report.json` and `report.tsv` in `.cache/images/foreign-artwork`.
 * Provider answers are cached there, so a rerun is free. Refuses a
 * DATABASE_URL that is not local. With `TVDB_API_KEY` and `TMDB_API_KEY` it
 * asks the providers (`--reference` then adds the mappings as a second
 * signal and replacement ids); without them `--reference` (a `Fribb/anime-lists`
 * download) starts the keyless audit: public mappings and Wikidata.
 */
import { readFile } from 'node:fs/promises'
import { CONFIG } from '../../config/config.js'
import {
  tmdbIds,
  tvdbKeys,
} from '../../libs/images/foreignArtwork/attribute.js'
import { traceBanners } from '../../libs/images/foreignArtwork/bannerTrace.js'
import { addCauses } from '../../libs/images/foreignArtwork/causes.js'
import { loadCatalogue } from '../../libs/images/foreignArtwork/data.js'
import { measureEpisodes } from '../../libs/images/foreignArtwork/episodes.js'
import {
  type Finding,
  evaluate,
} from '../../libs/images/foreignArtwork/evaluate.js'
import {
  applyJudged,
  loadJudged,
} from '../../libs/images/foreignArtwork/judged.js'
import { auditKeyless } from '../../libs/images/foreignArtwork/keyless.js'
import {
  CACHE_DIR,
  failedLookups,
  fetchMissing,
  ownerKey,
} from '../../libs/images/foreignArtwork/ownerCache.js'
import {
  type Reference,
  parseReference,
} from '../../libs/images/foreignArtwork/reference.js'
import { writeReport } from '../../libs/images/foreignArtwork/report.js'
import {
  addReferenceSignal,
  addReplacements,
} from '../../libs/images/foreignArtwork/signals.js'
import {
  TMDB_CONCURRENCY,
  loadTmdbOwner,
} from '../../libs/images/foreignArtwork/tmdbOwner.js'
import {
  TVDB_CONCURRENCY,
  loadTvdbOwner,
} from '../../libs/images/foreignArtwork/tvdbOwner.js'
import { tmdbApiKey } from '../../services/tmdb.js'

const assertLocalDb = () => {
  const { hostname } = new URL(CONFIG.DATABASE_URL)
  if (hostname !== 'localhost' && hostname !== '127.0.0.1')
    throw new Error(`Refusing non-local database host: ${hostname}`)
}

const main = async () => {
  assertLocalDb()
  const option = (name: string) => {
    const flag = process.argv.indexOf(name)
    return flag < 0 ? null : (process.argv[flag + 1] ?? null)
  }
  const keyed = !!(tmdbApiKey() && CONFIG.TVDB_API_KEY)
  const referencePath = option('--reference')
  if (!keyed && !referencePath)
    throw new Error('Set TMDB_API_KEY and TVDB_API_KEY, or pass --reference')
  const reference = referencePath
    ? parseReference(JSON.parse(await readFile(referencePath, 'utf8')))
    : null
  const only = option('--mal-id')?.split(',').map(Number)
  const outDir = option('--out') ?? CACHE_DIR

  const catalogue = await loadCatalogue()
  const ids = (
    only ?? [
      ...new Set([...catalogue.media.keys(), ...catalogue.stored.keys()]),
    ]
  ).filter((id) => catalogue.anime.has(id))
  console.log(`${ids.length} anime to audit`)

  if (!keyed) {
    const result = await auditKeyless(catalogue, reference as Reference, ids)
    const summary = await writeReport(
      catalogue,
      result.findings,
      result.causes,
      [],
      undefined,
      outDir
    )
    console.log(JSON.stringify(summary, null, 2))
    return
  }

  await fetchMissing(
    ids.flatMap((id) => tvdbKeys(catalogue, id)),
    loadTvdbOwner,
    TVDB_CONCURRENCY
  )
  const tmdb: string[] = []
  for (const id of ids)
    for (const tmdbId of await tmdbIds(catalogue, id))
      tmdb.push(
        ownerKey('tmdb', 'tv', tmdbId),
        ownerKey('tmdb', 'movie', tmdbId)
      )
  await fetchMissing(tmdb, loadTmdbOwner, TMDB_CONCURRENCY)
  await traceBanners(catalogue, ids, reference)

  const byAnime = new Map<number, Finding[]>()
  for (const id of ids) byAnime.set(id, await evaluate(catalogue, id))
  const findings = [...byAnime.values()].flat()
  const referencesOf =
    reference && (await addReferenceSignal(catalogue, reference, ids, findings))
  applyJudged(findings, await loadJudged())
  const causes = await addCauses(catalogue, byAnime)
  if (referencesOf) await addReplacements(catalogue, findings, referencesOf)
  const episodes = await measureEpisodes(catalogue, ids, findings)
  const summary = await writeReport(
    catalogue,
    findings,
    causes,
    [...failedLookups()],
    episodes,
    outDir
  )
  console.log(JSON.stringify(summary, null, 2))
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
