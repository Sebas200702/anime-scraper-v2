/**
 * What the two author steps remember, in `ingest.task.payload`: the strikes
 * and the replaced or retired pictures (the undo) of a person, and the
 * requests of a day.
 */
import { sql } from 'drizzle-orm'
import type { db as Database } from '../../db.js'
import { REFRESH_SOURCE } from '../../enrich-refresh/state.js'

export const CHECK_STEP = 'images:authors:check'
const BUDGET = 'images:authors:requests'

export interface Memory {
  /** Day the picture was first seen gone. */
  gone?: string
  /** Day the profile first answered 404 for a gone picture. */
  missed?: string
  undo?: { src: string; day: string; to?: string }[]
}

export const readMemory = async (
  db: typeof Database,
  staffId: number
): Promise<Memory> => {
  const { rows } = await db.execute(sql`
    SELECT payload FROM ingest.task
    WHERE source = ${REFRESH_SOURCE} AND task_type = ${CHECK_STEP}
      AND entity_id = ${String(staffId)}`)
  return (rows[0]?.payload as Memory | null) ?? {}
}

export const writeMemory = async (
  db: typeof Database,
  staffId: number,
  memory: Memory
) =>
  db.execute(sql`
    INSERT INTO ingest.task (source, task_type, entity_id, status, payload)
    VALUES (${REFRESH_SOURCE}, ${CHECK_STEP}, ${String(staffId)},
      'completed', ${JSON.stringify(memory)}::jsonb)
    ON CONFLICT (source, task_type, entity_id) DO UPDATE SET
      payload = EXCLUDED.payload, updated_at = now()`)

/** Counts one request of `day`; false once the cap is spent. */
export const takeRequest = async (
  db: typeof Database,
  day: string,
  cap: number
): Promise<boolean> => {
  const { rows } = await db.execute(sql`
    INSERT INTO ingest.task AS t
      (source, task_type, entity_id, status, payload)
    VALUES (${REFRESH_SOURCE}, ${BUDGET}, ${day}, 'completed', '{"n": 1}')
    ON CONFLICT (source, task_type, entity_id) DO UPDATE SET
      payload = jsonb_build_object('n', (t.payload->>'n')::int + 1),
      updated_at = now()
    WHERE (t.payload->>'n')::int < ${cap}
    RETURNING 1`)
  return rows.length === 1
}
