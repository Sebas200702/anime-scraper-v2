/**
 * Wikimedia Commons logos for magazines; see `docs/images/MAGAZINES.md`.
 *
 * Usage: bun run images:magazines [--dry] [--allow-remote]
 *
 * `--export-production <run dir>` only writes `load.sql` and `undo.sql` into
 * `.cache/images/magazines/production/` from the `rows.json` of that run.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CONFIG } from '../../config/config.js'
import { closeDb } from '../../libs/db.js'
import { assertWritableTarget } from '../../libs/images/anidb/db-guard.js'
import { fileLogos, logoFiles } from '../../libs/images/magazines/commons.js'
import { exportProduction } from '../../libs/images/magazines/export.js'
import { REVIEWED_LOGOS } from '../../libs/images/magazines/reviewed.js'
import {
  parseMagazineArgs,
  runMagazines,
} from '../../libs/images/magazines/run.js'
import { loadMagazines, writeLogos } from '../../libs/images/magazines/store.js'

const CACHE = '.cache/images/magazines'

const main = async () => {
  const argv = process.argv.slice(2)
  if (argv[0] === '--export-production') {
    if (!argv[1]) throw new Error('--export-production needs the run directory')
    console.log(await exportProduction(argv[1], join(CACHE, 'production')))
    return
  }
  const args = parseMagazineArgs(argv.filter((a) => a !== '--allow-remote'))
  if (!args.dry) {
    const remote = assertWritableTarget(
      CONFIG.DATABASE_URL,
      argv.includes('--allow-remote')
    )
    if (remote) console.log(`writing to remote database ${remote}`)
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const out = join(CACHE, `${stamp}${args.dry ? '-dry' : ''}`)
  await mkdir(out, { recursive: true })
  const counts = await runMagazines(args, {
    magazines: loadMagazines,
    files: logoFiles,
    logos: fileLogos,
    reviewed: REVIEWED_LOGOS,
    write: writeLogos,
    save: (name, text) => writeFile(join(out, name), text),
  })
  console.log(counts, `-> ${out}`)
}

await main().finally(closeDb)
