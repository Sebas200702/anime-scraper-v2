# ani.zip images

Script: `bun src/scripts/images/anizip.ts [--dry] [--limit N] [--concurrency N] [--mal-id 1,2]`.
Source `anizip`, priority **45** (it mirrors TVDB artwork, which is 30).

`GET https://api.ani.zip/mappings?mal_id=<id>` (keyless). `images[].coverType`:
Poster -> `poster`, Banner -> `banner`, Fanart -> `background`,
Clearlogo -> `clearlogo`. The answer must carry `mappings.mal_id` equal to the id
asked. TVDB's `banners/blank/` art (no-banner placeholder) is dropped.
Images exist only for series ani.zip maps to TVDB, so anime with a known
`tvdb_id` and the most gaps go first.

- Every request goes through the proxy pool (one in flight per proxy, 2/s and
  90/min per IP through `RateGate`); never direct. Default workers = pool size.
- Rows whose normalized URL the anime already has (any type) are filtered out
  before `saveMedia`, so TVDB rows are never relabelled or re-prioritised.
- Cache `.cache/images/anizip/mal-<id>.json` (trimmed: no episodes block).
- License: artwork belongs to TVDB/rights holders; same status as TVDB rows.
