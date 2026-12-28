/**
 * Pictures (Wikidata P18) of the confirmed artists of a run that have none:
 * `.cache/musicbrainz/artists/{photos.sql,photos-undo.sql,photos.jsonl}`.
 * Reads the local database only.
 *
 * Usage: DATABASE_URL=... bun src/scripts/musicbrainz/photos.ts [--name full]
 */
import { mkdir, writeFile } from 'node:fs/promises'
import pg from 'pg'
import { CONFIG } from '../../config/config.js'
import { createSparqlClient } from '../../libs/images/wikidata/client.js'
import { transportGet } from '../../libs/images/wikidata/http.js'
import { createCommonsPost } from '../../libs/images/wikidata/photos/commons.js'
import { findPhotos } from '../../libs/images/wikidata/photos/find.js'
import {
  photoSql,
  photoUndoSql,
} from '../../libs/images/wikidata/photos/sql.js'
import type { Row } from '../../libs/musicbrainz/decide.js'
import { assertLocalDatabase } from '../../libs/wikidata-facts/args.js'
import { DIR, log, option, readRows } from './options.js'

const withPicture = async (url: string): Promise<Set<number>> => {
  assertLocalDatabase(url, false)
  const client = new pg.Client({
    connectionString: url,
    options: '-c default_transaction_read_only=on',
  })
  await client.connect()
  const { rows } = await client.query(
    'SELECT DISTINCT artist_id AS id FROM artist_media'
  )
  await client.end()
  return new Set(rows.map((r) => Number(r.id)))
}

const main = async () => {
  const run = `${DIR}/${option('--name') ?? 'full'}`
  const rows = await readRows<Row>(`${run}/results.jsonl`)
  const has = await withPicture(CONFIG.DATABASE_URL)
  const subjects = rows.flatMap((r) =>
    r.record?.wikidataId && !has.has(r.id)
      ? [{ id: r.id, name: r.name, item: r.record.wikidataId }]
      : []
  )
  log(`${subjects.length} confirmed artists with an item and no picture`)
  const cache = new Map<string, unknown>()
  const sparql = createSparqlClient({
    http: transportGet,
    store: {
      get: async <T>(key: string) => cache.get(key) as T | undefined,
      set: async (key, value) => void cache.set(key, value),
    },
    maxAttempts: 8,
    requireBindings: true,
  })
  const { photos, skipped } = await findPhotos(subjects, {
    sparql,
    post: createCommonsPost(),
  })
  const out = `${DIR}/artists`
  await mkdir(out, { recursive: true })
  await writeFile(
    `${out}/photos.jsonl`,
    photos.map((p) => `${JSON.stringify(p)}\n`).join('')
  )
  await writeFile(`${out}/photos.sql`, photoSql(photos))
  await writeFile(`${out}/photos-undo.sql`, photoUndoSql())
  const licences: Record<string, number> = {}
  for (const p of photos) licences[p.license] = (licences[p.license] ?? 0) + 1
  log(JSON.stringify({ found: photos.length, licences, skipped }))
}

if (import.meta.main) await main()
