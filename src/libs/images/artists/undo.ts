/** SQL that reverts exactly the rows one run wrote. */
import type { IdWrites } from './plan.js'

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`
const int = (value: number) => String(Math.trunc(value))
const snake = (name: string) =>
  name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)

const transaction = (lines: string[]) =>
  lines.length ? `BEGIN;\n${lines.join('\n')}\nCOMMIT;\n` : '-- nothing\n'

export const undoIds = ({ inserts, updates }: IdWrites): string =>
  transaction([
    ...(inserts.length
      ? [
          `DELETE FROM artist_external_ids WHERE artist_id IN (${inserts.map((r) => int(r.artistId)).join(', ')});`,
        ]
      : []),
    ...updates.map(
      (u) =>
        `UPDATE artist_external_ids SET ${Object.keys(u.set)
          .map((k) => `${snake(k)} = NULL`)
          .join(', ')} WHERE artist_id = ${int(u.artistId)};`
    ),
  ])

export const undoImages = (rows: { artistId: number; src: string }[]): string =>
  transaction(
    rows.map(
      (r) =>
        `DELETE FROM artist_media WHERE artist_id = ${int(r.artistId)} AND media_type = 'poster' AND src = ${quote(r.src)};`
    )
  )

export const undoLinks = (
  links: { artistId: number; malId: number }[]
): string =>
  transaction(
    links.map(
      (l) =>
        `UPDATE artist SET mal_id = NULL WHERE id = ${int(l.artistId)} AND mal_id = ${int(l.malId)};`
    )
  )
