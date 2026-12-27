/** A start year our own credits contradict is not written. */
import { sql } from 'drizzle-orm'
import { STAFF_CREDITS } from './correct-plan.js'
import { startContradicted } from './corrections.js'
import type { Db } from './load.js'
import type { Built } from './run.js'

const year = (value: unknown): number | null => {
  const found = /(1[89]\d\d|20\d\d)/.exec(String(value ?? ''))
  return found ? Number(found[1]) : null
}

const ARTIST_CREDITS = `WITH credits AS (${STAFF_CREDITS}), own AS (
    SELECT x.artist_id AS id,
      coalesce(a.year, extract(year FROM a.aired_from)::int) AS y
    FROM music_artist x JOIN anime_music am ON am.music_id = x.music_id
    JOIN anime a ON a.mal_id = am.anime_id
    UNION SELECT r.id, c.y FROM artist r JOIN credits c ON c.id = r.mal_id)
  SELECT id, y FROM own`

export const dropContradictedStarts = async (
  db: Db,
  records: Built['records']
): Promise<void> => {
  const started = records.filter(
    (r) =>
      (r.kind === 'staff' || r.kind === 'artist') &&
      r.draft.columns.active_from !== undefined
  )
  if (!started.length) return
  const kind = started[0]!.kind
  const source =
    kind === 'artist'
      ? ARTIST_CREDITS
      : `SELECT id, y FROM (${STAFF_CREDITS}) c(id, y)`
  const { rows } = await db.execute(sql`SELECT id, y FROM (${sql.raw(source)}) t
    WHERE y IS NOT NULL AND id IN (${sql.join(
      started.map((r) => sql`${r.target.id}::int`),
      sql`, `
    )})`)
  const credits = new Map<number, number[]>()
  for (const row of rows as { id: number; y: number }[])
    credits.set(Number(row.id), [
      ...(credits.get(Number(row.id)) ?? []),
      Number(row.y),
    ])
  for (const { target, draft } of started) {
    const { current } = target
    const born = year(
      current.date_of_birth ??
        draft.columns.date_of_birth ??
        current.birthday ??
        draft.columns.birthday
    )
    const start = Number(draft.columns.active_from)
    if (startContradicted(start, born, credits.get(target.id) ?? []))
      delete draft.columns.active_from
  }
}
