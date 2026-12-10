# AniDB episode titles

`bun run episodes:titles-anidb` fills placeholder/empty episode titles from the
AniDB HTTP API. It is fill-only (same SQL and placeholder regex as the MAL and
AniList sources): it only updates existing `episode` rows whose title is empty
or placeholder-shaped, and never inserts rows.

## Registration requirement

AniDB requires a registered client before any API use
(https://anidb.net/software/add, project type "HTTP API"). Unregistered or
abusive clients get banned. Set the registered name and version:

```
ANIDB_CLIENT=<registered client name>
ANIDB_CLIENTVER=<integer version>
```

The script fails fast with a clear message when either is missing.

## Rate and caching

- At most one request every 2.5 s, strictly sequential.
- Every raw response is cached at `.cache/anidb/<aid>.xml.gz` (gitignored) and
  an aid already cached is never requested again (AniDB forbids repeated
  requests for the same data). "Anime not found" answers are cached too.
- The loop stops immediately on an `<error>` containing "banned" or on two
  consecutive HTTP 5xx, printing the reason. Other errors and a single 5xx skip
  that aid without caching it.
- Responses are gzip XML (`Accept-Encoding: gzip`).

## Targets

Anime with at least one placeholder/empty episode title, ordered by members
descending, restricted to those with an AniDB id. The id comes from the
anime-offline-database dump (`sources` URLs `https://anidb.net/anime/<aid>`),
read from `.cache/anime-offline-database-minified.json` (created by
`bun src/scripts/loadAnimeMappingReference.ts`).

Only regular episodes (`<epno type="1">`) are used; `epno` maps to our episode
`number`. Title preference: English, unless generic ("Episode N") or
placeholder-shaped, then `x-jat` romaji. Specials/credits are ignored.

## Usage

```
bun run episodes:titles-anidb -- --dry --limit 5        # no DB writes
bun run episodes:titles-anidb -- --mal-id 1,20          # specific MAL ids
bun run episodes:titles-anidb -- --limit 200
bun run episodes:titles-anidb -- --from-cache-only      # apply cache, no network
```

Final summary: requested, cached, anime with titles, titles written.
