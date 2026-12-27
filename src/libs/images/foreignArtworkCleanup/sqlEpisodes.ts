/** Foreign episode thumbnails and titles. */
import { SUFFIX, insertValues, whenTables } from './sqlText.js'
import type { ThumbKey, TitleKey } from './types.js'

const THUMBS = `ingest.episode_media_${SUFFIX}`
const TITLES = `ingest.episode_title_${SUFFIX}`
/** `Episode NN`; `lpad` alone would cut three-digit numbers. */
const PLACEHOLDER = `'Episode ' || lpad(e.number::text, greatest(2, length(e.number::text)), '0')`

export const cleanupEpisodes = (
  thumbs: readonly ThumbKey[],
  titles: readonly TitleKey[]
): string => `-- episodes
CREATE TEMP TABLE fa_thumb (anime_id int, number int, media_type text, source text, src text) ON COMMIT DROP;
${insertValues(
  'fa_thumb',
  thumbs.map((t) => [t.animeId, t.number, t.mediaType, t.source, t.src])
)}
CREATE TEMP TABLE fa_title (anime_id int, number int, title text) ON COMMIT DROP;
${insertValues(
  'fa_title',
  titles.map((t) => [t.animeId, t.number, t.title])
)}
CREATE TABLE IF NOT EXISTS ${THUMBS} (
  anime_id int NOT NULL, number int NOT NULL, id int NOT NULL,
  media_type text NOT NULL, src text NOT NULL, size text, source text,
  priority int NOT NULL, PRIMARY KEY (anime_id, number, media_type, src));
CREATE TEMP TABLE fa_thumb_hit ON COMMIT DROP AS
  SELECT m.id, e.anime_id, e.number FROM public.episode_media m
  JOIN public.episode e ON e.id = m.episode_id
  JOIN fa_thumb f ON f.anime_id = e.anime_id AND f.number = e.number
    AND f.media_type = m.media_type AND f.source = m.source AND f.src = m.src;
INSERT INTO ${THUMBS}
  SELECT h.anime_id, h.number, m.id, m.media_type, m.src, m.size, m.source, m.priority
  FROM public.episode_media m JOIN fa_thumb_hit h ON h.id = m.id
  ON CONFLICT DO NOTHING;
DELETE FROM public.episode_media m USING fa_thumb_hit h WHERE m.id = h.id;

CREATE TABLE IF NOT EXISTS ${TITLES} (
  anime_id int NOT NULL, number int NOT NULL, previous_title text NOT NULL,
  new_title text NOT NULL, PRIMARY KEY (anime_id, number));
INSERT INTO ${TITLES}
  SELECT e.anime_id, e.number, e.title, ${PLACEHOLDER}
  FROM public.episode e JOIN fa_title f
    ON f.anime_id = e.anime_id AND f.number = e.number AND f.title = e.title
  ON CONFLICT DO NOTHING;
UPDATE public.episode e SET title = ${PLACEHOLDER}
  FROM fa_title f
  WHERE f.anime_id = e.anime_id AND f.number = e.number AND f.title = e.title;`

export const undoEpisodes = (): string =>
  [
    whenTables(
      [THUMBS],
      `INSERT INTO public.episode_media (id, episode_id, media_type, src, size, source, priority)
  SELECT b.id, e.id, b.media_type, b.src, b.size, b.source, b.priority
  FROM ${THUMBS} b
  JOIN public.episode e ON e.anime_id = b.anime_id AND e.number = b.number
  ON CONFLICT DO NOTHING;`
    ),
    whenTables(
      [TITLES],
      `UPDATE public.episode e SET title = b.previous_title
  FROM ${TITLES} b
  WHERE e.anime_id = b.anime_id AND e.number = b.number AND e.title = b.new_title;`
    ),
  ].join('\n')
