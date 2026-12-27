/** Inserts of ids, facts, links and members, each only where nothing is. */
import type { Row } from './resolve.js'
import { SAME, statements, text, who } from './sqlBase.js'

/** A MusicBrainz id two of our rows resolve to is stored for neither. */
export const idLoads = (rows: Row[]) => {
  const uses = new Map<string, number>()
  for (const r of rows)
    if (r.record)
      uses.set(
        r.record.musicbrainzId,
        (uses.get(r.record.musicbrainzId) ?? 0) + 1
      )
  return statements(
    rows.flatMap((r) =>
      r.record && uses.get(r.record.musicbrainzId) === 1
        ? [[...who(r), text(r.record.musicbrainzId)]]
        : []
    ),
    'id, name, mbid',
    `INSERT INTO artist_external_ids AS e (artist_id, musicbrainz_id)
  SELECT a.id, v.mbid FROM v JOIN artist a ON ${SAME}
  WHERE NOT EXISTS (SELECT 1 FROM artist_external_ids o WHERE o.musicbrainz_id = v.mbid)
  ON CONFLICT (artist_id) DO UPDATE
    SET musicbrainz_id = excluded.musicbrainz_id, updated_at = now()
    WHERE e.musicbrainz_id IS NULL
  RETURNING artist_id, musicbrainz_id, (xmax = 0) AS created`,
    `SELECT artist_id, 'mbid', CASE WHEN created THEN 'row' ELSE 'value' END,
  musicbrainz_id FROM done`
  )
}

const factsOf = (r: Row) => {
  const aliases = (r.record?.aliases ?? []).map((value, position) => ({
    kind: 'alias',
    value,
    position,
    source: 'musicbrainz',
    details: undefined,
  }))
  const seen = new Set<string>()
  return [...r.wikidataFacts, ...aliases].filter((f) => {
    const key = `${f.kind}|${f.value}`
    return seen.has(key) ? false : !!seen.add(key)
  })
}

/** Only kinds the artist has nothing of. */
export const factLoads = (rows: Row[]) =>
  statements(
    rows.flatMap((r) =>
      factsOf(r).map((f) => [
        ...who(r),
        text(f.kind),
        text(f.value),
        `${f.position ?? 0}`,
        text(f.source),
        text(f.details && JSON.stringify(f.details)),
      ])
    ),
    'id, name, kind, value, position, source, details',
    `INSERT INTO artist_fact (artist_id, kind, value, position, source, details)
  SELECT a.id, v.kind, v.value, v.position, v.source, v.details::jsonb
  FROM v JOIN artist a ON ${SAME}
  WHERE NOT EXISTS (SELECT 1 FROM artist_fact f
    WHERE f.artist_id = a.id AND f.kind = v.kind)
  ON CONFLICT DO NOTHING RETURNING artist_id, kind, value`,
    `SELECT artist_id, 'fact', kind || '|' || value, value FROM done`
  )

/** Only sites the artist has no link of. */
export const linkLoads = (rows: Row[]) =>
  statements(
    rows.flatMap((r) =>
      (r.record?.links ?? []).map((l) => [
        ...who(r),
        text(l.site),
        text(l.url),
        text(l.type),
      ])
    ),
    'id, name, site, url, type',
    `INSERT INTO artist_external_link (artist_id, site, url, type, source)
  SELECT a.id, v.site, v.url, v.type, 'musicbrainz' FROM v JOIN artist a ON ${SAME}
  WHERE NOT EXISTS (SELECT 1 FROM artist_external_link l
    WHERE l.artist_id = a.id AND l.site = v.site)
  ON CONFLICT DO NOTHING RETURNING artist_id, url`,
    `SELECT artist_id, 'link', url, url FROM done`
  )

export const memberLoads = (members: { group: number; member: number }[]) =>
  statements(
    members.map((m) => [`${m.group}`, `${m.member}`]),
    'g, m',
    `INSERT INTO artist_member (group_id, member_id, source)
  SELECT g.id, m.id, 'musicbrainz' FROM v
  JOIN artist g ON g.id = v.g JOIN artist m ON m.id = v.m
  ON CONFLICT DO NOTHING RETURNING group_id, member_id`,
    `SELECT group_id, 'member', member_id::text, member_id::text FROM done`
  )
