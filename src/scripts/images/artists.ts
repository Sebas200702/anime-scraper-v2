/**
 * Images, external ids and staff links of music artists, from the cached
 * AnimeThemes catalog. Only proven matches are written; see
 * `docs/images/ARTISTS.md`.
 *
 * Usage: bun run images:artists [--dry] [--limit N] [--refresh]
 *   [--step ids|images|links] [--allow-remote]
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CONFIG } from '../../config/config.js'
import { closeDb } from '../../libs/db.js'
import { assertWritableTarget } from '../../libs/images/anidb/db-guard.js'
import {
  AT_CACHE_DIR,
  downloadArtists,
  loadArtists,
  refreshArtists,
} from '../../libs/images/artists/animethemes.js'
import { parseArtistArgs, runArtists } from '../../libs/images/artists/run.js'
import * as store from '../../libs/images/artists/store.js'
import { mediaRepository } from '../../repositories/media.js'

const main = async () => {
  const argv = process.argv.slice(2)
  const args = parseArtistArgs(argv.filter((a) => a !== '--allow-remote'))
  if (!args.dry) {
    const remote = assertWritableTarget(
      CONFIG.DATABASE_URL,
      argv.includes('--allow-remote')
    )
    if (remote) console.log(`writing to remote database ${remote}`)
  }
  const http = { fetch, sleep: (ms: number) => Bun.sleep(ms) }
  const requests = args.refresh
    ? await refreshArtists(AT_CACHE_DIR, http)
    : await downloadArtists(AT_CACHE_DIR, http)
  console.log(`AnimeThemes requests: ${requests}`)

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const out = join('.cache/images/artists', `${stamp}${args.dry ? '-dry' : ''}`)
  await mkdir(out, { recursive: true })
  const written = await runArtists(args, {
    at: () => loadArtists(AT_CACHE_DIR),
    artists: store.loadArtistRows,
    staff: store.loadStaffRows,
    externalIds: store.loadExternalIds,
    media: store.loadArtistMedia,
    writeIds: store.writeExternalIds,
    writeImages: (rows) => mediaRepository.saveMedia(rows, 'animethemes'),
    writeLinks: store.writeLinks,
    save: (name, text) => writeFile(join(out, name), text),
    log: console.log,
  })
  console.log(args.dry ? 'planned' : 'written', written, `-> ${out}`)
}

await main().finally(closeDb)
