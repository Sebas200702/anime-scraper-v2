# Studio logos from TMDB

`bun run images:studios [--dry]` adds one logo to studios that have none in
`producer_media`. Needs `TMDB_API_KEY`; writes only to a local database unless
`--allow-remote` is passed.

## Matching

The TMDB company id comes from shared productions: an anime of the studio that
has a `tmdb_id` must list the company, and the company name must agree with a
title of the studio after normalization (case, accents, punctuation and legal
suffixes such as `Inc.` or `Co., Ltd.`). Two or more shared anime, or one with
the exact name. A name alone is never enough, and a co-production company with
another name is never taken.

Doubtful cases are listed and not written: one anime without the exact name,
several companies with the same name, one company claimed by two studios, or a
name that differs by a generic word (`Studio`, `Animation`, ...).

A TMDB id names a series and a movie at once, so only a record with the
Animation genre counts (the kind the anime type suggests is asked first).

## Logo

The best rated PNG or SVG of `/company/{id}/images` (rating, votes, width),
as TMDB serves it, stored as `media_type = 'logo'`, `source = 'tmdb'`.

## Review and output

Run with `--dry`, look at every logo next to the studio name, and add wrong
ones to `src/libs/images/studios/exclusions.ts`. A doubtful match that is right
goes into `REVIEWED_STUDIOS` there, with its TMDB company and the reason. Each run writes into
`.cache/images/studios/<time>/`: `rows.json`, `doubtful.json`, `report.json`
and, for a real run, `undo.sql`. TMDB responses are cached in
`.cache/images/studios/tmdb/`; delete it to ask again. The run stops on any
HTTP error other than 404, 429 included.

## Production

`bun run images:studios --export-production <run dir>...` (every run that wrote
rows) writes `load.sql`,
`undo.sql` and `SHA256SUMS` into `.cache/images/studios/production/`. The load
matches a studio by MAL id and default title, inserts only where it still has
no logo, and records its rows in `studio_logos_load_ledger`; the undo removes
those rows only.
