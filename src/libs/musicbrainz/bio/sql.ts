/**
 * The biographies as SQL. Needs `artist.about` and `artist.about_url`, which
 * no migration adds yet: without them the file changes nothing.
 */
import { JOURNAL, SAME, statements, text } from '../sqlBase.js'

export interface Biography {
  id: number
  name: string
  about: string
  url: string
}

export const CREDIT = 'Wikipedia, CC BY-SA 4.0'

const file = (body: string[]) =>
  ['\\set ON_ERROR_STOP on', 'BEGIN;', ...body, 'COMMIT;', ''].join('\n')

export const bioSql = (rows: Biography[]): string =>
  file([
    `CREATE TABLE IF NOT EXISTS ${JOURNAL} (artist_id integer NOT NULL,
  target text NOT NULL, key text NOT NULL, value text NOT NULL,
  PRIMARY KEY (artist_id, target, key));`,
    ...statements(
      rows.map((r) => [
        `${r.id}`,
        text(r.name),
        text(`${r.about}\n\n(Source: ${CREDIT})`),
        text(r.url),
      ]),
      'id, name, about, url',
      `UPDATE artist a SET about = v.about, about_url = v.url FROM v
  WHERE ${SAME} AND a.about IS NULL RETURNING a.id, v.url AS val`,
      `SELECT id, 'about', 'about', val FROM done`
    ),
  ])

export const bioUndoSql = (): string =>
  file([
    `UPDATE artist a SET about = NULL, about_url = NULL FROM ${JOURNAL} j
  WHERE j.target = 'about' AND a.id = j.artist_id AND a.about_url = j.value;`,
    `DELETE FROM ${JOURNAL} WHERE target = 'about';`,
  ])
