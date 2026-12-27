import type { Pool } from 'pg'

const KEY = 'enrich:refresh'

/**
 * A session advisory lock on its own connection: a run that dies frees it.
 * `null` when another run holds it.
 */
export const withRefreshLock = async <T>(
  pool: Pool,
  run: () => Promise<T>
): Promise<{ value: T } | null> => {
  const client = await pool.connect()
  try {
    const { rows } = await client.query(
      'SELECT pg_try_advisory_lock(hashtext($1)) AS ok',
      [KEY]
    )
    if (!rows[0]?.ok) return null
    try {
      return { value: await run() }
    } finally {
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', [KEY])
    }
  } finally {
    client.release()
  }
}
