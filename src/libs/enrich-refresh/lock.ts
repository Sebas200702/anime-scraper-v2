import type { Pool } from 'pg'

const KEY = 'enrich:refresh'
/** Exit code of a run that did nothing because another holds its lock. */
export const LOCKED_EXIT = 3

/** Both author steps write the same pictures and share FxEmbed's budget. */
const lockKey = (step: string) =>
  `${KEY}:${step.startsWith('images:authors') ? 'images:authors' : step}`

/**
 * A session advisory lock per step, on their own connection: a run that dies
 * frees them. `null` when another run holds any of them, so runs of different
 * steps may go together.
 */
export const withRefreshLock = async <T>(
  pool: Pool,
  run: () => Promise<T>,
  steps: string[] = ['all']
): Promise<{ value: T } | null> => {
  const client = await pool.connect()
  const held: string[] = []
  try {
    for (const key of new Set(steps.map(lockKey))) {
      const { rows } = await client.query(
        'SELECT pg_try_advisory_lock(hashtext($1)) AS ok',
        [key]
      )
      if (!rows[0]?.ok) return null
      held.push(key)
    }
    return { value: await run() }
  } finally {
    for (const key of held)
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', [key])
    client.release()
  }
}
