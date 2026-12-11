# Music dedupe

`bun src/scripts/music/dedupeTracks.ts [--dry] [--limit N]` merges duplicate
`music` rows (spec S4 in `odd/tasks/image-coverage.md`).

## Detection

Two tracks are duplicates when all three match:

- normalized title: NFKC, lowercase, trailing `feat./ft./featuring` part
  stripped (also inside brackets; `with` only inside brackets, so "Dance with
  the Devil" is untouched), then everything except letters/digits removed
  (CJK and kana are letters and stay);
- normalized primary artist (`music_artist` -> `artist.name`, cut at
  `feat./ft./featuring/&/,`); any overlapping artist key matches;
- same `type` (OP and ED are never merged).

Same anime and different anime are both merged. Guards: title key shorter
than 2 characters is skipped, tracks without artist are skipped, groups of
more than 6 tracks are reported as suspicious and never merged.

## Survivor and merge

Survivor = most media + streams + versions, tie -> lower id. One transaction
per group, rows locked with `SELECT ... FOR UPDATE`.

- `anime_music`: insert into survivor, `ON CONFLICT (anime_id, music_id) DO
  UPDATE` fills null `episodes`/`sequence`.
- `music_artist`: insert `ON CONFLICT DO NOTHING`.
- `music_media` (unique `music_id, media_type, src`), `music_stream` (unique
  `music_id, provider`): `UPDATE ... WHERE NOT EXISTS`; leftovers cascade away.
  For `music_stream`, per provider the best link of the group survives first:
  a row with `external_id` beats one without, a direct URL beats a search URL
  (`/search` or `?k=`/`?q=`-style), a tie keeps the survivor's row. The better
  duplicate's `url`/`external_id`/`country` are copied onto the survivor's row
  before the duplicate is deleted.
- `music_version`: plain `UPDATE` (`version_id` is globally unique).
- Null survivor fields (`title`, `album`, `duration`, `lyrics`, `release_date`,
  `source`) are filled from the duplicate, then the duplicate row is deleted.

## Safety

- Real run only against local `anidev` on 127.0.0.1/localhost.
- Snapshot first: `ingest.music_dedupe_before (tbl text, row jsonb)` holds
  every affected `music` row and its child rows. The script fails if the table
  already exists; drop it by hand to re-run. An interrupted run leaves
  `ingest.music_dedupe_before` in place and the next run refuses until it is
  renamed or dropped, e.g.
  `ALTER TABLE ingest.music_dedupe_before RENAME TO music_dedupe_before_<date>`.
- `--dry` writes only `.cache/music-dedupe/groups.json` (groups, suspicious
  groups, ids, titles, artists, anime ids). It overwrites that file on every
  run.
- Production gets the result through the maintainer's dump restore.
