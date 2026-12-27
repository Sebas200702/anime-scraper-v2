import { sql } from 'drizzle-orm'
import { runAboutFacts } from '../../about-facts/run.js'
import { createAboutStore } from '../../about-facts/store.js'
import type { db as Database } from '../../db.js'
import type { Step } from '../types.js'
import { idsOf, sumFilled } from './shared.js'

export const aboutStep = (db: typeof Database): Step => ({
  name: 'about',
  intervalDays: 30,
  batch: 5_000,
  candidates: () =>
    idsOf(
      db,
      sql`SELECT c.mal_id AS id FROM character c WHERE c.about <> ''
        AND (c.age IS NULL OR c.height IS NULL OR c.weight IS NULL
          OR c.blood_type IS NULL OR c.birthday IS NULL)
        ORDER BY c.mal_id`
    ),
  async run(ids) {
    const report = await runAboutFacts({
      store: createAboutStore(db, [], ids),
      dry: false,
    })
    return { filled: sumFilled(report.fields) }
  },
})
