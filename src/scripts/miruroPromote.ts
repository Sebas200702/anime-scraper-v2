/**
 * Promotes staged Miruro video sources (`miruro_episode`) and subtitles
 * (`miruro_episode_subtitle`) into the mirrored catalog tables
 * (`episode_source` and `episode_subtitle`).
 *
 * Title resolution: primary via `anime_external_ids.anilist_id` (S2), fallback
 * via `anime.mal_id` when `miruro_title.mal_id` is non-null. Unresolved titles
 * and missing episodes are reported explicitly — never silently dropped.
 *
 * Usage: bun src/scripts/miruroPromote.ts [--dry] [--limit N] [--token T]
 *                     [--anilist-id N] [--create-missing-episodes]
 */
import { closeDb, db } from '../libs/db.js'
import { promoteMiruroToCatalog } from '../libs/miruro/miruro-promote.js'
import type { MiruroPromoteOptions } from '../libs/miruro/miruro-types.js'

export interface PromoteArgs extends MiruroPromoteOptions {
  readonly dry: boolean
  readonly createMissingEpisodes: boolean
}

export const parsePromoteArgs = (argv: readonly string[]): PromoteArgs => {
  const flagValue = (flag: string): string | undefined => {
    const index = argv.indexOf(flag)
    if (index === -1) return undefined
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`${flag} requires a value`)
    }
    return value
  }
  const hasFlag = (flag: string): boolean => argv.includes(flag)

  let limit: number | undefined
  const limitArg = flagValue('--limit')
  if (limitArg !== undefined) {
    limit = Number(limitArg)
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new Error(`--limit must be an integer > 0 (got: ${limitArg})`)
    }
  }

  let anilistId: number | undefined
  const anilistArg = flagValue('--anilist-id')
  if (anilistArg !== undefined) {
    anilistId = Number(anilistArg)
    if (!Number.isInteger(anilistId) || anilistId <= 0) {
      throw new Error(
        `--anilist-id must be an integer > 0 (got: ${anilistArg})`
      )
    }
  }

  const token = flagValue('--token')
  if (token !== undefined && token.trim() === '') {
    throw new Error('--token must be a non-empty string')
  }

  return {
    dry: hasFlag('--dry'),
    createMissingEpisodes: hasFlag('--create-missing-episodes'),
    limit,
    token,
    anilistId,
  }
}

const main = async (): Promise<void> => {
  const args = parsePromoteArgs(process.argv.slice(2))
  try {
    const report = await promoteMiruroToCatalog(db, args)
    console.log(JSON.stringify(report, null, 2))
    console.log(
      `✓ miruro promote${report.dry ? ' (dry)' : ''}: titles ${report.matchedTitles}/${report.scannedTitles} (anilist ${report.matchedByAnilistId} · mal ${report.matchedByMalId}) · sources ${report.promotedSources} · collapsed ${report.collapsedDuplicateServers} · subs ${report.promotedSubtitles} · createdEps ${report.createdEpisodes} · missingAnime ${report.missingAnime.length} · missingEps ${report.missingEpisodes.length}`
    )
  } finally {
    await closeDb()
  }
}

if (import.meta.main) {
  await main()
}
