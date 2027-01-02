-- One-shot idempotent cleanup: removes manga/comic chapter sources that were
-- mistakenly persisted under Light Novels / Novels before media-format.ts
-- normalized spaced media types (e.g. 'Light novel' vs 'light_novel').
--
-- Usage (production Postgres):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/cleanup-novel-comic-chapters.sql

BEGIN;

DELETE FROM manga_chapter_source s
USING manga_chapter c, manga m
WHERE s.chapter_id = c.id
  AND c.manga_id = m.mal_id
  AND lower(regexp_replace(trim(m.type), '[\s-]+', '_', 'g')) IN (
    'light_novel',
    'novel',
    'web_novel'
  )
  AND s.provider NOT IN (
    -- Text-format novel-only providers
    'ranobelib',
    'freewebnovel',
    'novelbin',
    'novelfull',
    'novelfullcom',
    'readnovelfull',
    'chireads',
    'xiaowaz',
    'novelmania',
    'tsundoku',
    'syosetu',
    'kakuyomu',
    'quanben',
    'rewayatclub',
    'bakainua',
    -- Madara novel providers
    'tunovelaligera',
    'wbnovel',
    'lightnovelheaven',
    'turkcelightnovels',
    'novellucky',
    -- Dual comic + novel providers
    'manhwaweb',
    'olympus'
  );

DELETE FROM manga_chapter c
USING manga m
WHERE c.manga_id = m.mal_id
  AND lower(regexp_replace(trim(m.type), '[\s-]+', '_', 'g')) IN (
    'light_novel',
    'novel',
    'web_novel'
  )
  AND NOT EXISTS (
    SELECT 1 FROM manga_chapter_source s WHERE s.chapter_id = c.id
  );

COMMIT;
