# Artist images, ids and staff links (`images:artists`)

`enrich:refresh` also fills artists left without a picture, by their
MusicBrainz id, from Wikidata P18: any free file, with its credit, once
`artist_media` has the credit columns; public domain and CC0 only without them. See `src/libs/images/wikidata/photos/`.

Source: the AnimeThemes artist catalog, cached in
`.cache/images/animethemes/` (at most 60 requests/min, User-Agent
`anime-image-backfill/1.0`).

```
bun run images:artists [--dry] [--limit N] [--refresh] [--step ids|images|links]
```

## Rules

- A match is **proven** by name plus a shared anime, or by MAL person id.
  Name-only, ambiguous and disagreeing matches are never written.
- `artist_external_ids`: proven matches; only missing rows or NULL columns.
- `artist_media`: the large cover, `media_type = 'poster'`, source
  `animethemes`.
- `artist.mal_id`: only where NULL; exact name plus shared anime, unique on
  both sides. Skipped: a MAL id another artist row holds, rows that share one
  AnimeThemes artist, and one-word names without a second proof (two shared
  anime or a matching external id), which go to the review list.
- AnimeThemes members and groups are not written here.

## Reviewed exclusions

`src/libs/images/artists/exclusions.ts` lists, by AnimeThemes artist id and
with the reason, covers that show someone else. The import and the production
export both skip them.

## Merged artists

A row with `artist.merged_into` set (followed to the end of the chain) counts
as its kept row. Its name, songs and stored ids are evidence for the kept row,
which gets the ids, image and link where it has none. Hidden rows are never
written.

- Two AnimeThemes artists in one group: nothing is written for it. Any other
  disagreeing id column is left empty. Both are listed in `report.json`.
- A `mal_id` held only by a hidden row is listed and not moved.
- Cycles and missing targets are listed and ignored.
- Databases without the column work unchanged.

After the merge, `follow-merge.sql` copies pictures and ids from hidden rows to
kept rows, reading `merged_into` in the target database. Revert it with
`follow-merge-undo.sql`, before any `undo.sql` of the load.

## Output

Each run writes `.cache/images/artists/<timestamp>/`: `report.json` (counts,
review list, skips, duplicate artist rows; they are never merged),
`undo-ids.sql`, `undo-images.sql`, `undo-links.sql` and `filled-links.json`.
Keep that directory: it is the only record needed to revert a run. Apply undo
files in the order links, images, ids.

A second run writes nothing new. `artist.mal_id` values filled by a run can
prove a few more matches by MAL id on the next one.

## First run (local `anidev`, 2026-12-27)

3,174 external ids, 2,174 images, 498 staff links. Skipped: 601 MAL id already
held, 157 several artists, 58 shared AnimeThemes artist, 29 several staff, 2
disagreeing; 37 names to review; 663 groups of duplicate artist rows. 484
artists stay without a picture because of the skips.

## Production

```
bun run images:artists --export-production .cache/images/artists/<run>
```

Writes `load.sql`, `undo.sql` and `SHA256SUMS` into
`.cache/images/artists/production/`, from the run's own files and the
`snapshot/` there (JSONL dumps of `artist`, `artist_external_ids` and
`artist_media` taken right after the run). Apply with `psql -f`, after app
migration 0054. The load matches artists by id and name, skips merged rows,
never overwrites, and records what it wrote in `artist_images_load_ledger`;
the undo removes only those rows.
