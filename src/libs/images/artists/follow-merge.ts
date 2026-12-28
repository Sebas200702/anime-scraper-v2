/**
 * Production SQL for after the artist merge: pictures and ids of hidden rows
 * are copied to their kept rows, reading `merged_into` in the target database.
 */

const LEDGER = 'artist_images_follow_ledger'

const COLUMNS = [
  ['animethemes_id', 'integer'],
  ['animethemes_slug', 'text'],
  ['mal_person_id', 'integer'],
  ['anilist_id', 'integer'],
  ['anidb_id', 'integer'],
  ['ann_id', 'integer'],
  ['spotify_id', 'text'],
  ['musicbrainz_id', 'text'],
] as const

const list = COLUMNS.map(([c]) => c).join(', ')
const object = (alias: string) =>
  `jsonb_strip_nulls(jsonb_build_object(${COLUMNS.map(([c]) => `'${c}', ${alias}.${c}`).join(', ')}))`
const typed = (json: string) =>
  COLUMNS.map(([c, type]) => `(${json} ->> '${c}')::${type}`).join(', ')

const START = `\\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '3s';`

export const buildFollowSql = (): string => `${START}

DO $$ BEGIN
  IF to_regclass('public.artist_external_ids') IS NULL
     OR to_regclass('public.artist_media') IS NULL THEN
    RAISE EXCEPTION 'artist images follow-merge: artist_external_ids or artist_media is missing; apply app migration 0054 first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'artist' AND column_name = 'merged_into') THEN
    RAISE EXCEPTION 'artist images follow-merge: artist.merged_into is missing; run this after the merge';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS ${LEDGER} (
  kind text NOT NULL,
  artist_id integer NOT NULL,
  name text NOT NULL,
  row_id integer,
  value jsonb NOT NULL,
  PRIMARY KEY (kind, artist_id, value)
);

-- Every hidden row followed to the end of its chain.
CREATE TEMP TABLE walk ON COMMIT DROP AS
WITH RECURSIVE w(id, at, path) AS (
  SELECT id, merged_into, ARRAY[id] FROM artist WHERE merged_into IS NOT NULL
  UNION ALL
  SELECT w.id, n.merged_into, w.path || n.id
  FROM w JOIN artist n ON n.id = w.at
  WHERE n.id <> ALL (w.path)
)
SELECT * FROM w;
CREATE TEMP TABLE pair ON COMMIT DROP AS
  SELECT id AS hidden_id, path[array_upper(path, 1)] AS kept_id FROM walk WHERE at IS NULL;
CREATE TEMP TABLE broken ON COMMIT DROP AS
  SELECT w.id AS artist_id, CASE WHEN w.at = ANY (w.path) THEN 'cycle' ELSE 'missing target' END AS reason
  FROM walk w
  WHERE w.at = ANY (w.path)
     OR (w.at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM artist a WHERE a.id = w.at));

CREATE TEMP TABLE val ON COMMIT DROP AS
  SELECT m.kept_id, v.key AS col, v.value
  FROM (SELECT kept_id, hidden_id AS id FROM pair
        UNION SELECT kept_id, kept_id FROM pair) m
  JOIN artist_external_ids e ON e.artist_id = m.id
  CROSS JOIN LATERAL jsonb_each(${object('e')}) v;
-- Two AnimeThemes artists in one group may be two people: copy nothing.
CREATE TEMP TABLE split ON COMMIT DROP AS
  SELECT kept_id FROM val WHERE col = 'animethemes_id'
  GROUP BY kept_id HAVING count(DISTINCT value) > 1;
CREATE TEMP TABLE conflict ON COMMIT DROP AS
  SELECT v.kept_id, v.col FROM val v
  LEFT JOIN artist_external_ids e ON e.artist_id = v.kept_id
  WHERE (to_jsonb(e) ->> v.col) IS NULL
  GROUP BY v.kept_id, v.col HAVING count(DISTINCT v.value) > 1;
CREATE TEMP TABLE agreed ON COMMIT DROP AS
  SELECT v.kept_id, jsonb_object_agg(v.col, v.value) AS ids
  FROM (SELECT DISTINCT kept_id, col, value FROM val) v
  LEFT JOIN artist_external_ids e ON e.artist_id = v.kept_id
  WHERE (to_jsonb(e) ->> v.col) IS NULL
    AND v.kept_id NOT IN (SELECT kept_id FROM split)
    AND NOT EXISTS (SELECT 1 FROM conflict c WHERE c.kept_id = v.kept_id AND c.col = v.col)
  GROUP BY v.kept_id;
CREATE TEMP TABLE result (step text, applied bigint) ON COMMIT DROP;

-- Existing rows first, so that rows inserted below are not counted as existing.
INSERT INTO ${LEDGER} (kind, artist_id, name, value)
SELECT 'column', g.kept_id, a.name, jsonb_build_object(f.key, f.value)
FROM agreed g
JOIN artist a ON a.id = g.kept_id
JOIN artist_external_ids e ON e.artist_id = g.kept_id
CROSS JOIN LATERAL jsonb_each(g.ids) f
ON CONFLICT DO NOTHING;
WITH done AS (
  UPDATE artist_external_ids e SET
    ${COLUMNS.map(([c, type]) => `${c} = COALESCE(e.${c}, (g.ids ->> '${c}')::${type})`).join(',\n    ')}
  FROM agreed g WHERE e.artist_id = g.kept_id
  RETURNING g.ids
)
INSERT INTO result
SELECT 'id columns filled', COALESCE(sum((SELECT count(*) FROM jsonb_object_keys(ids))), 0) FROM done;

WITH done AS (
  INSERT INTO artist_external_ids (artist_id, ${list})
  SELECT g.kept_id, ${typed('g.ids')} FROM agreed g
  ON CONFLICT (artist_id) DO NOTHING
  RETURNING artist_id, ${list}
), logged AS (
  INSERT INTO ${LEDGER} (kind, artist_id, name, value)
  SELECT 'ids', d.artist_id, a.name, ${object('d')}
  FROM done d JOIN artist a ON a.id = d.artist_id
  ON CONFLICT DO NOTHING
)
INSERT INTO result SELECT 'id rows added', count(*) FROM done;

-- A picture only where the kept row has none of that type.
WITH pick AS (
  SELECT DISTINCT ON (p.kept_id, m.media_type, m.src)
    p.kept_id, m.media_type, m.src, m.size, m.source, m.priority
  FROM pair p JOIN artist_media m ON m.artist_id = p.hidden_id
  WHERE p.kept_id NOT IN (SELECT kept_id FROM split)
    AND NOT EXISTS (SELECT 1 FROM artist_media x
      WHERE x.artist_id = p.kept_id AND x.media_type = m.media_type)
  ORDER BY p.kept_id, m.media_type, m.src, p.hidden_id
), done AS (
  INSERT INTO artist_media (artist_id, media_type, src, size, source, priority)
  SELECT kept_id, media_type, src, size, source, priority FROM pick
  ON CONFLICT (artist_id, media_type, src) DO NOTHING
  RETURNING id, artist_id, src
), logged AS (
  INSERT INTO ${LEDGER} (kind, artist_id, name, row_id, value)
  SELECT 'image', d.artist_id, a.name, d.id, to_jsonb(d.src)
  FROM done d JOIN artist a ON a.id = d.artist_id
  ON CONFLICT (kind, artist_id, value) DO UPDATE SET row_id = EXCLUDED.row_id
)
INSERT INTO result SELECT 'pictures copied', count(*) FROM done;

-- A copy keeps its credit where the app has the columns for one.
DO $$ BEGIN
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'artist_media'
        AND column_name IN ('license', 'license_url', 'author', 'file_page_url')) = 4 THEN
    UPDATE artist_media k SET license = m.license, license_url = m.license_url,
      author = m.author, file_page_url = m.file_page_url
    FROM ${LEDGER} l, pair p, artist_media m
    WHERE l.kind = 'image' AND k.id = l.row_id AND p.kept_id = k.artist_id
      AND m.artist_id = p.hidden_id AND m.media_type = k.media_type AND m.src = k.src
      AND k.license IS NULL AND m.license IS NOT NULL;
  END IF;
END $$;

SELECT step, applied FROM result;
SELECT (SELECT count(DISTINCT kept_id) FROM pair) AS merge_groups,
  (SELECT count(*) FROM pair) AS hidden_rows,
  (SELECT count(DISTINCT p.kept_id) FROM pair p
     JOIN artist h ON h.id = p.hidden_id JOIN artist k ON k.id = p.kept_id
     WHERE h.mal_id IS NOT NULL AND k.mal_id IS NULL) AS mal_id_only_on_hidden;
SELECT artist_id, reason AS broken_chain FROM broken ORDER BY artist_id;
SELECT kept_id AS artist_id, 'two AnimeThemes artists, nothing copied' AS conflict FROM split
UNION ALL
SELECT kept_id, col FROM conflict WHERE kept_id NOT IN (SELECT kept_id FROM split)
ORDER BY 1, 2;

COMMIT;
`

export const buildFollowUndoSql = (): string => `${START}

DO $$ BEGIN
  IF to_regclass('public.${LEDGER}') IS NULL THEN
    RAISE EXCEPTION 'artist images follow-merge undo: ${LEDGER} is missing, nothing was copied here';
  END IF;
END $$;

-- Only ledger rows, on the same artist, while they still hold what was written.
WITH hit AS (
  SELECT l.artist_id, k.key AS col, l.value
  FROM ${LEDGER} l
  JOIN artist a ON a.id = l.artist_id AND a.name = l.name
  JOIN artist_external_ids e ON e.artist_id = l.artist_id
  CROSS JOIN LATERAL jsonb_each(l.value) k
  WHERE l.kind = 'column' AND to_jsonb(e) -> k.key = k.value
), cols AS (
  SELECT artist_id, array_agg(col) AS c FROM hit GROUP BY artist_id
), done AS (
  UPDATE artist_external_ids e SET
    ${COLUMNS.map(([c]) => `${c} = CASE WHEN '${c}' = ANY (cols.c) THEN NULL ELSE e.${c} END`).join(',\n    ')}
  FROM cols WHERE e.artist_id = cols.artist_id
)
DELETE FROM ${LEDGER} l USING hit
WHERE l.kind = 'column' AND l.artist_id = hit.artist_id AND l.value = hit.value;

WITH done AS (
  DELETE FROM artist_media m USING ${LEDGER} l, artist a
  WHERE l.kind = 'image' AND a.id = l.artist_id AND a.name = l.name
    AND m.id = l.row_id AND m.artist_id = l.artist_id AND to_jsonb(m.src) = l.value
  RETURNING m.id
)
DELETE FROM ${LEDGER} l USING done WHERE l.kind = 'image' AND l.row_id = done.id;

WITH done AS (
  DELETE FROM artist_external_ids e USING ${LEDGER} l, artist a
  WHERE l.kind = 'ids' AND a.id = l.artist_id AND a.name = l.name
    AND e.artist_id = l.artist_id AND ${object('e')} = l.value
  RETURNING e.artist_id
)
DELETE FROM ${LEDGER} l USING done WHERE l.kind = 'ids' AND l.artist_id = done.artist_id;

SELECT kind, count(*) AS left_in_place FROM ${LEDGER} GROUP BY kind;
SELECT NOT EXISTS (SELECT 1 FROM ${LEDGER}) AS empty \\gset
\\if :empty
DROP TABLE ${LEDGER};
\\endif

COMMIT;
`
