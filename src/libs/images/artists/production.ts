/** SQL that carries one local import to production, and reverts it there. */
import { EXCLUDED_IMAGES } from './exclusions.js'

export interface Snapshot {
  artists: { id: number; name: string }[]
  ids: Record<string, unknown>[]
  media: {
    artist_id: number
    media_type: string
    src: string
    [k: string]: unknown
  }[]
}

export interface RunFiles {
  idArtists: number[]
  images: { artistId: number; src: string }[]
  links: { artistId: number; malId: number }[]
}

export const ID_COLUMNS = [
  'animethemes_id',
  'animethemes_slug',
  'mal_person_id',
  'anilist_id',
  'anidb_id',
  'ann_id',
] as const

const LEDGER = 'artist_images_load_ledger'

/** The rows the run wrote, each with the artist name that must match. */
export const selectImported = (snapshot: Snapshot, run: RunFiles) => {
  const names = new Map(snapshot.artists.map((a) => [a.id, a.name]))
  const need = <T>(value: T | undefined, what: string): T => {
    if (value === undefined) throw new Error(`snapshot lacks ${what}`)
    return value
  }
  const ids = new Map(snapshot.ids.map((r) => [Number(r.artist_id), r]))
  const media = new Map(
    snapshot.media.map((r) => [`${r.artist_id}|${r.src}`, r])
  )
  const name = (id: number) => need(names.get(id), `artist ${id}`)
  return {
    ids: run.idArtists.map((artistId) => ({
      artistId,
      name: name(artistId),
      row: need(ids.get(artistId), `ids of artist ${artistId}`),
    })),
    images: run.images
      .filter(
        (i) => !EXCLUDED_IMAGES.has(Number(ids.get(i.artistId)?.animethemes_id))
      )
      .map((i) => ({
        artistId: i.artistId,
        name: name(i.artistId),
        row: need(media.get(`${i.artistId}|${i.src}`), `image ${i.src}`),
      })),
    links: run.links.map((l) => ({ ...l, name: name(l.artistId) })),
  }
}

type Imported = ReturnType<typeof selectImported>

const literal = (value: unknown): string => {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') return String(value)
  return `'${String(value).replace(/'/g, "''")}'`
}

const staging = (table: string, columns: string, rows: unknown[][]) => {
  const out = [`CREATE TEMP TABLE ${table} (${columns}) ON COMMIT DROP;`]
  for (let i = 0; i < rows.length; i += 500)
    out.push(
      `INSERT INTO ${table} VALUES\n${rows
        .slice(i, i + 500)
        .map((r) => `(${r.map(literal).join(', ')})`)
        .join(',\n')};`
    )
  return out.join('\n')
}

const START = `\\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '3s';`

/** Same artist, by id and name, and not merged into another row. */
const sameArtist = `a.id = s.artist_id AND a.name = s.name
      AND to_jsonb(a) ->> 'merged_into' IS NULL`

const idColumns = ID_COLUMNS.join(', ')
const idValues = ID_COLUMNS.map((c) => `s.${c}`).join(', ')

export const buildLoadSql = (data: Imported): string => `${START}

DO $$ BEGIN
  IF to_regclass('public.artist_external_ids') IS NULL
     OR to_regclass('public.artist_media') IS NULL THEN
    RAISE EXCEPTION 'artist images load: artist_external_ids or artist_media is missing; apply app migration 0054 first';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS ${LEDGER} (
  kind text NOT NULL,
  artist_id integer NOT NULL,
  row_id integer,
  value jsonb NOT NULL,
  PRIMARY KEY (kind, artist_id, value)
);

${staging(
  'load_ids',
  'artist_id integer, name text, animethemes_id integer, animethemes_slug text, mal_person_id integer, anilist_id integer, anidb_id integer, ann_id integer',
  data.ids.map((r) => [r.artistId, r.name, ...ID_COLUMNS.map((c) => r.row[c])])
)}
${staging(
  'load_images',
  'artist_id integer, name text, media_type text, src text, size text, source text, priority integer',
  data.images.map(({ artistId, name, row }) => [
    artistId,
    name,
    row.media_type,
    row.src,
    row.size,
    row.source,
    row.priority,
  ])
)}
${staging(
  'load_links',
  'artist_id integer, name text, mal_id integer',
  data.links.map((l) => [l.artistId, l.name, l.malId])
)}
CREATE TEMP TABLE load_result (step text, in_file bigint, applied bigint, already_there bigint) ON COMMIT DROP;

WITH done AS (
  INSERT INTO artist_external_ids (artist_id, ${idColumns})
  SELECT s.artist_id, ${idValues}
  FROM load_ids s JOIN artist a ON ${sameArtist}
  ON CONFLICT (artist_id) DO NOTHING
  RETURNING artist_id, ${idColumns}
), logged AS (
  INSERT INTO ${LEDGER} (kind, artist_id, value)
  SELECT 'ids', artist_id, jsonb_strip_nulls(to_jsonb(done) - 'artist_id') FROM done
  ON CONFLICT DO NOTHING
)
INSERT INTO load_result
SELECT 'artist_external_ids', (SELECT count(*) FROM load_ids), (SELECT count(*) FROM done),
  (SELECT count(*) FROM load_ids s JOIN artist a ON ${sameArtist}
   JOIN artist_external_ids e ON e.artist_id = a.id);

WITH done AS (
  INSERT INTO artist_media (artist_id, media_type, src, size, source, priority)
  SELECT s.artist_id, s.media_type, s.src, s.size, s.source, s.priority
  FROM load_images s JOIN artist a ON ${sameArtist}
  ON CONFLICT (artist_id, media_type, src) DO NOTHING
  RETURNING id, artist_id, src
), logged AS (
  INSERT INTO ${LEDGER} (kind, artist_id, row_id, value)
  SELECT 'image', artist_id, id, to_jsonb(src) FROM done
  ON CONFLICT (kind, artist_id, value) DO UPDATE SET row_id = EXCLUDED.row_id
)
INSERT INTO load_result
SELECT 'artist_media', (SELECT count(*) FROM load_images), (SELECT count(*) FROM done),
  (SELECT count(*) FROM load_images s JOIN artist a ON ${sameArtist}
   JOIN artist_media m ON m.artist_id = a.id AND m.media_type = s.media_type AND m.src = s.src);

WITH done AS (
  UPDATE artist a SET mal_id = s.mal_id
  FROM load_links s
  WHERE ${sameArtist}
    AND a.mal_id IS NULL
    AND EXISTS (SELECT 1 FROM staff st WHERE st.mal_id = s.mal_id)
    AND NOT EXISTS (SELECT 1 FROM artist x WHERE x.mal_id = s.mal_id)
  RETURNING a.id, a.mal_id
), logged AS (
  INSERT INTO ${LEDGER} (kind, artist_id, value)
  SELECT 'link', id, to_jsonb(mal_id) FROM done
  ON CONFLICT DO NOTHING
)
INSERT INTO load_result
SELECT 'artist.mal_id', (SELECT count(*) FROM load_links), (SELECT count(*) FROM done),
  (SELECT count(*) FROM load_links s JOIN artist a ON ${sameArtist} AND a.mal_id = s.mal_id);

SELECT step, in_file, applied, already_there,
  in_file - applied - already_there AS skipped
FROM load_result;

COMMIT;
`

export const buildUndoSql = (): string => `${START}

DO $$ BEGIN
  IF to_regclass('public.${LEDGER}') IS NULL THEN
    RAISE EXCEPTION 'artist images undo: ${LEDGER} is missing, the load wrote nothing here';
  END IF;
END $$;

-- Only the rows in the ledger, and only while they still hold what was written.
WITH done AS (
  UPDATE artist a SET mal_id = NULL FROM ${LEDGER} l
  WHERE l.kind = 'link' AND a.id = l.artist_id AND to_jsonb(a.mal_id) = l.value
  RETURNING a.id
)
DELETE FROM ${LEDGER} l USING done WHERE l.kind = 'link' AND l.artist_id = done.id;

WITH done AS (
  DELETE FROM artist_media m USING ${LEDGER} l
  WHERE l.kind = 'image' AND m.id = l.row_id AND to_jsonb(m.src) = l.value
  RETURNING m.id
)
DELETE FROM ${LEDGER} l USING done WHERE l.kind = 'image' AND l.row_id = done.id;

WITH done AS (
  DELETE FROM artist_external_ids e USING ${LEDGER} l
  WHERE l.kind = 'ids' AND e.artist_id = l.artist_id
    AND jsonb_strip_nulls(to_jsonb(e) - 'artist_id' - 'created_at' - 'updated_at') = l.value
  RETURNING e.artist_id
)
DELETE FROM ${LEDGER} l USING done WHERE l.kind = 'ids' AND l.artist_id = done.artist_id;

-- What is left was changed or moved after the load: it stays, for a person.
SELECT kind, count(*) AS left_in_place FROM ${LEDGER} GROUP BY kind;
SELECT NOT EXISTS (SELECT 1 FROM ${LEDGER}) AS empty \\gset
\\if :empty
DROP TABLE ${LEDGER};
\\endif

COMMIT;
`
