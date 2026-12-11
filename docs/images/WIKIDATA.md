# Wikidata images

Script: `bun src/scripts/images/wikidata.ts [--dry] [--limit N] [--only staff,anime,producer]`
(`--limit` is per kind). Source name `wikidata`, priority **50**.

| Kind | MAL id property | Image property | Table / type |
| --- | --- | --- | --- |
| staff | P4084 (MyAnimeList people ID) | P18 image | `staff_media` poster |
| anime | P4086 (MyAnimeList anime ID) | P154 logo image | `anime_media` clearlogo |
| producer | P11490 (MyAnimeList company ID) | P154 logo image | `producer_media` logo |

Properties were confirmed by label query on query.wikidata.org (P11490 is the
MAL *company* id, i.e. our producer id). Wikidata holds ~394 anime logos, ~240
producer logos and ~2,600 staff photos in total.

- Queries: SPARQL `VALUES` chunks of at most 500 ids, POST, generic
  `anime-image-backfill/1.0` User-Agent, 1 s between queries, backoff on
  429/5xx (honours `Retry-After`), stop on 403. Single client, no proxies.
- Image URL: `https://commons.wikimedia.org/wiki/Special:FilePath/<file>?width=600`
  (SVG logos render to PNG). Only commons URLs with jpg/png/gif/svg/webp.
- Extra ids (P11227 AniList staff id, P4985 TMDB person id) are written to
  `.cache/images/wikidata/ids.json` (report only, no DB write).
- Cache: `.cache/images/wikidata/` (one file per query hash, `processed.json`
  written only by real runs).
- **License**: Commons files carry per-file licenses (CC BY / CC BY-SA /
  public domain, some non-free logos under fair use on Wikipedia but hosted on
  Commons only when free). Attribution (author + license) may be required
  by CC BY/BY-SA and is NOT stored; before displaying prominently, resolve it via
  the Commons `File:` page / `imageinfo` API. Logos can be trademarks.
