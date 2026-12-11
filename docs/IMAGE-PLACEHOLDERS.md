# Provider image placeholders

Providers return a stand-in image when an entity has no art. We never store or
serve those. One module owns the rules: `src/shared/imagePlaceholders.ts`.
TypeScript checks and the SQL cleanup read the same patterns.

## URL rules (case-insensitive, host + path, query and fragment ignored)

| Provider | Rule |
|---|---|
| MAL | `*myanimelist*/**/images/questionmark_*.gif` (with or without `?s=`, with or without the `/r/WxH/` resize prefix) |
| MAL | `*myanimelist*/**/images/qm_50.gif`, `na.gif`, `na_series.gif` (watch-list, not stored today) |
| MAL | `*myanimelist*/**/img/sp/icon/*` (site logo, e.g. `apple-touch-icon-256.png`, seen as `og:image` of people without a photo) |
| AniList | `*anilist.co/**/anilistcdn/**/default.jpg|png` (anime cover, character, staff, manga) |
| TheTVDB | `*thetvdb.com/**/icons/*` (series icon thumbnails that ani.zip lists as `clearlogo`; real clearlogos are `.../banners/v4/series/<id>/clearlogo/<hash>.png`) |

A real file whose name or folder merely contains `default` (for example
`.../character/large/my-default.jpg` or `.../default/b123-xyz.png`) is not a
placeholder: only a final path segment exactly `default.jpg|png` counts.

## Hashes (sha256 of the bytes, for providers whose URL does not give it away)

| Hash | What |
|---|---|
| `fa112e82f914a568...3583a` | MAL `questionmark_23.gif` (23x32) |
| `15ac52b5246265196...81eb9` | MAL `apple-touch-icon-256.png` |
| `6b5e14881d6c9d5b4...96fc` | AniList anime cover `default.jpg` |
| `5f55501648849b1ac...6aee7a` | Kitsu poster placeholder, original size (225x335, 30,953 bytes) |
| `62db54869b3315d60...f10f3` | Kitsu placeholder, `small` variant |
| `6023a720304230f97...26dae` | Kitsu placeholder, `medium` variant |
| `6e6ccf1f574fa2197...fdb3e` | Kitsu placeholder, `large` variant |

Full values live in `PROVIDER_PLACEHOLDER_SHA256`. Kitsu serves the same bytes
under many URLs, so a Kitsu image must be checked with
`isProviderPlaceholderBytes(buf)` after download, before it is inserted.

Not placeholders: TVDB episode stills reused across episodes, and music covers
shared by the tracks of one album.

## API

- `isProviderPlaceholderUrl(url)`: URL rules.
- `isProviderPlaceholderBytes(bytes)`: hash list.
- `isProviderPlaceholder(url, bytes?)`: either one.
- `isRealImageUrl(url)`: non-empty and not a placeholder (type guard).
- `PLACEHOLDER_URL_PATTERNS`: the rules as regex sources, shared with SQL (`src ~* ANY (...)`).

## Where it is enforced

Every write path into `*_media` filters through the module: `saveMedia`
(`repositories/media.ts`) and the writers that bypass it (`malHtml`,
`malPerson`, `malCharacters`, `malManga`, `mal/mangaRefreshSql`,
`anilistMangaLink`, `musicMeta`, `libs/episodes/anizip-enrich`), plus the
processors `malPeople` (og:image), `malHtml`, `malPerson` and `anilist`. A new
source must insert through `saveMedia`, or call `isRealImageUrl` itself.

## Add a placeholder

1. URL-detectable: append a regex to `PLACEHOLDER_URL_PATTERNS`. Use only syntax
   common to JS and PostgreSQL ARE (no lookahead, no `\d`/`\w`). Add a positive
   and a negative case in `tests/imagePlaceholders.test.ts`.
2. Only byte-detectable: download it once, `sha256sum` it, and add the full hash
   with a label to `PROVIDER_PLACEHOLDER_SHA256`.
3. Run the cleanup (below) to delete the rows already stored.

## Cleanup of stored rows

```bash
bun run media:cleanup-placeholders --dry   # per-table counts, deletes nothing
bun run media:cleanup-placeholders         # one transaction per table
```

Covers `anime_media`, `episode_media`, `character_media`, `manga_media`,
`producer_media`, `music_media`, `staff_media`. Idempotent: a second run finds
nothing. It matches URL rules only (hash rules need the bytes). It targets the
database in `DATABASE_URL`: check the host before a real run.
