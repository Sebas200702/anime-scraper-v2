/**
 * Fusiona pistas de música duplicadas (mismo título normalizado + artista
 * principal + tipo OP/ED), dentro de un anime o entre animes.
 *
 * Uso: bun src/scripts/music/dedupeTracks.ts [--dry] [--limit N]
 *   --dry      solo detecta y escribe `.cache/music-dedupe/groups.json`.
 *   --limit N  procesa solo los primeros N grupos.
 *
 * Real run: solo DB local (127.0.0.1/localhost, base `anidev`), snapshot
 * `ingest.music_dedupe_before` primero, una transacción por grupo.
 * Ver docs/MUSIC-DEDUPE.md.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { CONFIG } from '../../config/config.js'
import { closeDb, db } from '../../libs/db.js'
import { buildGroups } from '../../libs/music/dedupe/groups.js'
import { loadTracks } from '../../libs/music/dedupe/load.js'
import { mergeGroup } from '../../libs/music/dedupe/merge.js'
import { writeSnapshot } from '../../libs/music/dedupe/snapshot.js'
import type { MergeCounts, MergeGroup } from '../../libs/music/dedupe/types.js'

const GROUPS_FILE = '.cache/music-dedupe/groups.json'
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

const assertLocalDb = (): void => {
  const url = new URL(CONFIG.DATABASE_URL)
  const name = url.pathname.replace(/^\//, '')
  if (!LOCAL_HOSTS.has(url.hostname) || name !== 'anidev') {
    throw new Error(
      `refusing to write: DATABASE_URL must be local db "anidev" (got ${url.hostname}/${name})`
    )
  }
}

const parseArgs = () => {
  const args = process.argv.slice(2)
  const at = args.indexOf('--limit')
  const limit = at >= 0 ? Number(args[at + 1]) : Number.POSITIVE_INFINITY
  if (Number.isNaN(limit) || limit < 1) throw new Error('--limit needs N >= 1')
  return { dry: args.includes('--dry'), limit }
}

const describeGroup = (g: MergeGroup) => ({
  kind: g.kind,
  survivor: g.survivor,
  type: g.tracks[0]?.type,
  tracks: g.tracks.map((t) => ({
    id: t.id,
    title: t.title,
    artists: t.artists,
    animeIds: t.animeIds,
  })),
})

const main = async () => {
  const { dry, limit } = parseArgs()
  if (!dry) assertLocalDb()
  const tracks = await loadTracks()
  const found = buildGroups(tracks)
  const groups = found.groups.slice(0, limit)
  const same = groups.filter((g) => g.kind === 'same-anime').length
  console.log(`tracks: ${tracks.length}`)
  console.log(
    `groups: ${groups.length} (same-anime ${same}, cross-anime ${groups.length - same})`
  )
  console.log(`suspicious (> 6, skipped): ${found.suspicious.length}`)
  for (const g of found.suspicious) {
    console.log(
      `  suspicious: ${g.tracks.length} tracks "${g.tracks[0]?.title}" ids ${g.tracks.map((t) => t.id).join(',')}`
    )
  }
  if (dry) {
    await mkdir('.cache/music-dedupe', { recursive: true })
    await writeFile(
      GROUPS_FILE,
      JSON.stringify(
        {
          groups: groups.map(describeGroup),
          suspicious: found.suspicious.map(describeGroup),
        },
        null,
        2
      )
    )
    console.log(`DRY RUN: nothing written but ${GROUPS_FILE}`)
    return
  }
  if (groups.length === 0) return
  const ids = groups.flatMap((g) => g.tracks.map((t) => t.id))
  await db.transaction((tx) => writeSnapshot(tx, ids))
  const totals: MergeCounts = {
    anime_music: 0,
    music_artist: 0,
    music_media: 0,
    music_stream: 0,
    music_version: 0,
    deleted: 0,
  }
  for (const group of groups) {
    const moved = await db.transaction((tx) => mergeGroup(tx, group))
    for (const key of Object.keys(totals) as (keyof MergeCounts)[]) {
      totals[key] += moved[key]
    }
  }
  console.log('rows moved per table / tracks deleted:', totals)
}

try {
  await main()
} finally {
  await closeDb()
}
