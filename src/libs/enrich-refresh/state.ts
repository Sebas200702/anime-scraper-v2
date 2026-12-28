/**
 * What was tried, one `ingest.task` row per step and entity. The rows are
 * `completed` with no `refresh_after`, so no worker ever leases them.
 * `mark` leaves `attempts` and `payload` alone: they belong to the step.
 */
import { sql } from 'drizzle-orm'
import { chunk } from '../../utils/chunk.js'
import type { db as Database } from '../db.js'
import type { State, Step } from './types.js'

export const REFRESH_SOURCE = 'enrichRefresh'

const DAY_MS = 86_400_000

export const createState = (
  db: typeof Database,
  now: () => number = Date.now
): State => {
  const interval = async (step: Step): Promise<number> => {
    const { rows } = await db.execute(sql`
      SELECT refresh_interval_seconds AS s FROM ingest.task_policy
      WHERE source = ${REFRESH_SOURCE} AND task_type = ${step.name}`)
    const seconds = rows[0]?.s as number | null | undefined
    return seconds ? seconds * 1_000 : step.intervalDays * DAY_MS
  }

  return {
    async due(step: Step, ids: number[]) {
      const { rows } = await db.execute(sql`
        SELECT entity_id,
          (extract(epoch FROM last_scraped_at) * 1000)::float8 AS at
        FROM ingest.task
        WHERE source = ${REFRESH_SOURCE} AND task_type = ${step.name}
          AND last_scraped_at IS NOT NULL`)
      const tried = new Map(
        rows.map((r) => [Number(r.entity_id), Number(r.at)])
      )
      const limit = now() - (await interval(step))
      const stale = ids
        .filter((id) => (tried.get(id) ?? Number.POSITIVE_INFINITY) <= limit)
        .sort((a, b) => tried.get(a)! - tried.get(b)!)
      return [...ids.filter((id) => !tried.has(id)), ...stale]
    },

    async mark(step: Step, ids: number[], dueInDays?: number) {
      // Due sooner is a try dated back: `refresh_after` would let a worker in.
      const back =
        dueInDays === undefined
          ? 0
          : Math.max(0, (await interval(step)) - dueInDays * DAY_MS)
      const at = new Date(now() - back).toISOString()
      for (const part of chunk(ids, 1_000)) {
        const values = sql.join(
          part.map(
            (id) => sql`(${REFRESH_SOURCE}, ${step.name}, ${String(id)},
              'completed', ${at}::timestamptz)`
          ),
          sql`, `
        )
        await db.execute(sql`
          INSERT INTO ingest.task
            (source, task_type, entity_id, status, last_scraped_at)
          VALUES ${values}
          ON CONFLICT (source, task_type, entity_id) DO UPDATE SET
            status = 'completed', last_scraped_at = EXCLUDED.last_scraped_at,
            updated_at = now()`)
      }
    },
  }
}
