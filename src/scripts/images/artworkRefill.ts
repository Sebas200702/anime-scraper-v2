/**
 * Bookkeeping around the artwork refill, on the local database only.
 *
 * Usage: bun src/scripts/images/artworkRefill.ts
 *   baseline | targets | coverage | audit | sql [cleanup report directory]
 *
 * `baseline` (the only one that writes to the DB) keeps media and ids as they
 * are; `targets` writes id lists; `audit` judges the added rows; `sql` writes
 * `refill.sql` and `refill-undo.sql`. Files go to `foreign-artwork/v2`.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import pg from 'pg'
import { CONFIG } from '../../config/config.js'
import { auditRows } from '../../libs/images/artworkRefill/audit.js'
import { baselineSql } from '../../libs/images/artworkRefill/baseline.js'
import {
  readBadPosters,
  readNewIds,
  readNewMedia,
} from '../../libs/images/artworkRefill/collect.js'
import { readCoverage } from '../../libs/images/artworkRefill/coverage.js'
import {
  buildRefillSql,
  buildRefillUndoSql,
} from '../../libs/images/artworkRefill/sql.js'
import { readTargets } from '../../libs/images/artworkRefill/targets.js'
import { CACHE_DIR } from '../../libs/images/foreignArtwork/ownerCache.js'

const OUT = `${CACHE_DIR}/v2`
const COMMANDS = ['baseline', 'targets', 'coverage', 'audit', 'sql']

const main = async () => {
  const command = process.argv[2] ?? ''
  if (!COMMANDS.includes(command))
    throw new Error(`Use one of: ${COMMANDS.join(', ')}`)
  const { hostname } = new URL(CONFIG.DATABASE_URL)
  if (hostname !== 'localhost' && hostname !== '127.0.0.1')
    throw new Error(`Refusing non-local database host: ${hostname}`)
  await mkdir(OUT, { recursive: true })
  const client = new pg.Client({ connectionString: CONFIG.DATABASE_URL })
  await client.connect()
  const save = (name: string, text: string) => writeFile(`${OUT}/${name}`, text)
  try {
    if (command === 'baseline') await client.query(baselineSql)
    if (command === 'targets')
      for (const [name, ids] of Object.entries(await readTargets(client))) {
        await save(`ids-${name}.txt`, ids.join('\n'))
        console.log(name, ids.length)
      }
    if (command === 'coverage') {
      const coverage = await readCoverage(client)
      await save('coverage.json', JSON.stringify(coverage, null, 2))
      console.log(JSON.stringify(coverage, null, 2))
    }
    if (command === 'audit') {
      const result = await auditRows(await readNewMedia(client))
      await save('refill-audit.json', JSON.stringify(result, null, 2))
      console.log({ ...result, flagged: result.flagged.length })
    }
    if (command === 'sql') {
      const path = `${process.argv[3] ?? OUT}/report.json`
      const report = JSON.parse(await readFile(path, 'utf8'))
      const media = await readNewMedia(client)
      const ids = await readNewIds(client)
      const posters = await readBadPosters(client, report.entries)
      await save('refill.sql', buildRefillSql(media, ids, posters))
      await save('refill-undo.sql', buildRefillUndoSql())
      console.log({
        media: media.length,
        ids: ids.length,
        replacedPosters: posters.length,
      })
    }
  } finally {
    await client.end()
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
