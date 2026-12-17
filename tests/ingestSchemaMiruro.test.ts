import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const sql = readFileSync(
  join(process.cwd(), 'scripts', 'ingest-schema.sql'),
  'utf-8'
)

describe('ingest-schema.sql: Miruro staging tables', () => {
  test.each(['miruro_title'])('creates %s idempotently', (table) => {
    expect(sql).toContain(`CREATE TABLE IF NOT EXISTS "${table}"`)
  })

  test.each(['miruro_title_token_unique', 'miruro_title_anilist_id_unique'])(
    'creates unique index %s idempotently',
    (index) => {
      expect(sql).toContain(`CREATE UNIQUE INDEX IF NOT EXISTS "${index}"`)
    }
  )
})
