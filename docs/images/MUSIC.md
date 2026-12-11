# Music covers (iTunes, MusicBrainz + Cover Art Archive)

Script: `bun src/scripts/images/music.ts [--dry] [--limit N] [--concurrency N]`.
Targets: `music` rows without a `cover` in `music_media` and with an artist.
Sources `itunes` (priority **50**) and `musicbrainz` (priority **55**).

1. iTunes Search (`entity=song`, `term=<title> <first artist>`), storefront JP
   then US; artwork `100x100bb` upscaled to `600x600bb`.
2. MusicBrainz recording search (`recording:"..." AND artist:"..."`), then the
   Cover Art Archive release index (approved front, 500 px thumbnail).

**Similarity filter** (name-based, so strict): normalized title AND normalized
artist (best of all the track's artist names) must both reach **0.85** using
the Levenshtein ratio `1 - distance / max(len)` after NFKC / diacritic /
punctuation normalization. Several passing candidates by different artists =
"ambiguous", skipped and counted. Same song on several releases is not ambiguous.
Misses (e.g. `TK` vs `TK from 凛として時雨`) are accepted losses.

- Proxies only, one in flight per proxy; iTunes 15/min per IP, MusicBrainz 1/s
  per IP and at most 3 MusicBrainz/CAA calls in flight overall (it throttles per
  User-Agent and answers 503 to about half of the proxied requests otherwise);
  provider 5xx retries 3 times, then the track is left for a later run.
- Generic User-Agent `anime-image-backfill/1.0`. Cache `.cache/images/music/`.
- License: store artwork, shown as album art; CAA images are CC-BY-SA/"cover
  art" with per-release terms.
