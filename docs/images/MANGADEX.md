# MangaDex covers

Script: `bun src/scripts/images/mangadex.ts [--dry] [--limit N] [--mode missing|alternatives] [--concurrency N]`.
Source `mangadex`, priority **35**, `manga_media` type `cover`.

The `/manga` endpoint cannot filter by `links.mal`, so the manga is searched by
title (`title`, `title_english`, `title_japanese`, `includes[]=cover_art`) and
accepted ONLY if its own `attributes.links.mal` equals our MAL id. Two different
MangaDex manga claiming one MAL id are "ambiguous" and skipped. Covers: main
cover plus volume covers from `/cover?manga[]=` (volume ascending), max 5 per
manga, URL `https://uploads.mangadex.org/covers/<mangaId>/<file>.512.jpg`.

- `saveMedia` has no `manga` route, so rows go through a small writer in
  `src/libs/images/mangadex/media.ts` (same S1 placeholder check, skip rows
  already present, `ON CONFLICT DO NOTHING`).
- Limits: 5 req/s per IP; the gate allows 4/s and 240/min per proxy; one request
  in flight per proxy; proxies only. 403/429 stops the run.
- Cache `.cache/images/mangadex/` (one file per request hash).
- License: covers are uploader-submitted scans of copyrighted work; no
  attribution field exists. Use like the other cover sources.
