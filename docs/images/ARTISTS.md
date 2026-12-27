# Artist images, ids and staff links (`images:artists`)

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
