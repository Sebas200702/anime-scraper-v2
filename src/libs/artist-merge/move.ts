/** Everything that points to a losing artist, moved or deduplicated. */
import { sql } from 'drizzle-orm'
import { type Recorder, type Row, type Tx, rowsOf } from './ops.js'

/** Referencing columns this code handles; any other one stops the run. */
const HANDLED = [
  'artist.merged_into',
  'artist_external_ids.artist_id',
  'artist_external_link.artist_id',
  'artist_fact.artist_id',
  'artist_media.artist_id',
  'artist_member.group_id',
  'artist_member.member_id',
  'music_artist.artist_id',
]

export const assertKnownReferences = async (tx: Tx): Promise<void> => {
  const { rows } = await tx.execute(sql`
    SELECT c.conrelid::regclass::text || '.' || a.attname AS ref
    FROM pg_constraint c JOIN pg_attribute a
      ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.contype = 'f' AND c.confrelid = 'artist'::regclass`)
  const unknown = rows
    .map((r) => (r as { ref: string }).ref)
    .filter((ref) => !HANDLED.includes(ref))
  if (unknown.length > 0)
    throw new Error(`Unknown references to artist: ${unknown.join(', ')}`)
}

/** Repoints each row, unless the kept artist already has its twin. */
const move = async (
  tx: Tx,
  log: Recorder,
  table: string,
  column: string,
  [keep, drop]: [number, number],
  twin: (row: Row) => unknown,
  onTwin: 'delete' | 'leave'
) => {
  const held = new Set((await rowsOf(tx, table, column, keep)).map(twin))
  for (const row of await rowsOf(tx, table, column, drop)) {
    const next = { ...row, [column]: keep }
    const self = next.group_id !== undefined && next.group_id === next.member_id
    if (self || held.has(twin(row))) {
      if (onTwin === 'delete') await log.delete(table, row)
      continue
    }
    held.add(twin(row))
    await log.update(table, row, { [column]: keep })
  }
}

/** Ids that name one artist elsewhere are never copied to a second row. */
const OWN_IDS = new Set([
  'artist_id',
  'animethemes_id',
  'animethemes_slug',
  'mal_person_id',
  'created_at',
  'updated_at',
])

const moveExternalIds = async (
  tx: Tx,
  log: Recorder,
  keep: number,
  drop: number
) => {
  const table = 'artist_external_ids'
  const [mine] = await rowsOf(tx, table, 'artist_id', keep)
  const [theirs] = await rowsOf(tx, table, 'artist_id', drop)
  if (!theirs) return
  if (!mine) return log.update(table, theirs, { artist_id: keep })
  const fill = Object.entries(theirs).filter(
    ([c, v]) => !OWN_IDS.has(c) && v !== null && mine[c] === null
  )
  if (fill.length > 0) await log.update(table, mine, Object.fromEntries(fill))
}

const FIXED = new Set(['id', 'name', 'mal_id', 'merged_into'])
const blank = (v: unknown) => v === null || v === undefined || v === ''

/** Songs credited to `drop` become the kept artist's. */
export const moveCredits = (
  tx: Tx,
  log: Recorder,
  keep: number,
  drop: number
): Promise<void> =>
  move(
    tx,
    log,
    'music_artist',
    'artist_id',
    [keep, drop],
    (r) => r.music_id,
    'delete'
  )

export const mergeArtist = async (
  tx: Tx,
  log: Recorder,
  keep: number,
  drop: number
): Promise<void> => {
  const pair: [number, number] = [keep, drop]
  await moveCredits(tx, log, keep, drop)
  await move(
    tx,
    log,
    'artist_external_link',
    'artist_id',
    pair,
    (r) => r.url,
    'delete'
  )
  // A repeated picture stays on the hidden row; `duplicate_of` is not touched.
  await move(
    tx,
    log,
    'artist_media',
    'artist_id',
    pair,
    (r) => `${r.media_type}|${r.src}`,
    'leave'
  )
  await move(
    tx,
    log,
    'artist_fact',
    'artist_id',
    pair,
    (r) => `${r.kind}|${r.value}`,
    'delete'
  )
  await move(
    tx,
    log,
    'artist_member',
    'group_id',
    pair,
    (r) => r.member_id,
    'delete'
  )
  await move(
    tx,
    log,
    'artist_member',
    'member_id',
    pair,
    (r) => r.group_id,
    'delete'
  )
  await moveExternalIds(tx, log, keep, drop)
  // No chain: whatever pointed to the loser points to the kept row.
  for (const child of await rowsOf(tx, 'artist', 'merged_into', drop))
    await log.update('artist', child, { merged_into: keep })

  const [mine] = await rowsOf(tx, 'artist', 'id', keep)
  const [theirs] = await rowsOf(tx, 'artist', 'id', drop)
  const fill = Object.entries(theirs!).filter(
    ([c, v]) => !FIXED.has(c) && !blank(v) && blank(mine![c])
  )
  if (fill.length > 0)
    await log.update('artist', mine!, Object.fromEntries(fill))
  await log.update('artist', theirs!, { merged_into: keep })
}
