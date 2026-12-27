/**
 * Sets `duplicate_of` on copies of a picture a character, staff or artist
 * already has. No row is deleted and the hero is never marked. Fingerprints are
 * cached in `.cache/images/duplicates/`; see `docs/images/DUPLICATES.md`.
 *
 * Usage: bun run images:duplicates [--dry] [--limit N] [--allow-remote]
 *
 * Only this script reaches `sharp` (through `duplicates/hash.ts`): the server
 * never loads it.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CONFIG } from '../../config/config.js'
import { closeDb } from '../../libs/db.js'
import { assertWritableTarget } from '../../libs/images/anidb/db-guard.js'
import { openCache } from '../../libs/images/duplicates/cache.js'
import {
  HOST_SPACING_MS,
  createFetcher,
} from '../../libs/images/duplicates/download.js'
import { fingerprint } from '../../libs/images/duplicates/hash.js'
import {
  parseDuplicateArgs,
  runDuplicates,
} from '../../libs/images/duplicates/run.js'
import * as store from '../../libs/images/duplicates/store.js'

const main = async () => {
  const argv = process.argv.slice(2)
  const args = parseDuplicateArgs(argv.filter((a) => a !== '--allow-remote'))
  if (!args.dry) {
    const remote = assertWritableTarget(
      CONFIG.DATABASE_URL,
      argv.includes('--allow-remote')
    )
    if (remote) console.log(`writing to remote database ${remote}`)
  }
  const get = createFetcher({
    fetch,
    now: Date.now,
    sleep: (ms) => Bun.sleep(ms),
    spacingMs: (host) => HOST_SPACING_MS[host] ?? 1000,
  })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const root = '.cache/images/duplicates'
  const out = join(root, `${stamp}${args.dry ? '-dry' : ''}`)
  await mkdir(out, { recursive: true })
  const counts = await runDuplicates(args, {
    entities: store.loadEntities,
    rows: store.loadRows,
    cache: await openCache(join(root, 'hashes.jsonl')),
    load: async (url) => fingerprint(await get(url)),
    mark: store.markDuplicates,
    save: (name, text) => writeFile(join(out, name), text),
    log: console.log,
  })
  console.log(args.dry ? 'dry' : 'marked', counts, `-> ${out}`)
}

await main().finally(closeDb)
