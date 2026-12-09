# Tatakai source — Toko API sidecar runbook

How the `tatakai` video provider resolves stream sources, and how to operate
the Toko API sidecar it depends on.

Feature doc: `odd/tasks/tatakai-source.md` (spec S6; S2 defines the API
contract the provider consumes).

## Architecture

```text
anime-scraper-v2 (tatakai-provider.ts)
        │  GET {TOKO_API_URL}/api/v3/toko/sources
        │      ?anilistId={id}&episode={n}&stream=0
        ▼
toko-sidecar (Docker, Toko API server from Snozxyx/Toko)
        │  headless provider fan-out (82 stream providers, plain HTTP)
        ▼
upstream CDNs (m3u8 / mp4 manifests + subtitle tracks)
```

- The provider never scrapes tatakai.me — the site exposes no public video
  API. Sources come from the self-hosted Toko extension bundle running inside
  the sidecar.
- The sidecar is stateless: an in-memory LRU cache (10 min for streams, 30 min
  for torrents) is its only state. Restarting it is always safe.
- The provider maps the JSON response to scraper rows and promotes them via
  `ProviderRegistry.resolveAndPromote` (see S3/S4 in the feature doc).

## Run locally

```bash
docker compose -f toko-sidecar/docker-compose.yml up -d --build
docker compose -f toko-sidecar/docker-compose.yml ps   # wait for `healthy`
curl -fsS http://127.0.0.1:8099/api/v3/health
```

Then run the scraper with `TOKO_API_URL=http://127.0.0.1:8099` (the config
default). When both run as containers on the same Docker network, use
`http://toko-api:8099` instead.

## Pinned version

The sidecar builds from a **release tag + exact commit**, never `main`:

- Tag `toko-v4.5.11` — latest stable release (published 2026-11-14,
  `prerelease: false`)
- Commit `bc99281f5d1ef50fc212e51c1d91fe463b434e47`

Both are asserted in `toko-sidecar/Dockerfile` (the clone fails fast if the
tag moves) and mirrored as build args in `toko-sidecar/docker-compose.yml`.

## Updating the pinned version

1. Check the latest **stable** release (skip `prerelease: true` entries):
   `https://github.com/Snozxyx/Toko/releases` — or
   `https://api.github.com/repos/Snozxyx/Toko/releases`.
2. Resolve the tag's commit:
   `https://api.github.com/repos/Snozxyx/Toko/git/ref/tags/<tag>` → the
   `object` entry may be a `tag` (annotated tag); follow that sha to
   `/repos/Snozxyx/Toko/git/tags/<sha>` whose `object` is the `commit`.
3. Update `TOKO_TAG` / `TOKO_COMMIT` in **both** `toko-sidecar/Dockerfile`
   (defaults and the header comment) and `toko-sidecar/docker-compose.yml`
   (build args + `image` tag).
4. Rebuild and probe: `docker compose -f toko-sidecar/docker-compose.yml up
   -d --build`, then one live `GET .../sources?anilistId=...&stream=0` and
   re-verify the JSON shape before trusting the mapping (S2: verify against
   Toko's `api/src/server.js` + SDK types before changing provider code).

## Port note

The sidecar listens on **8099** (`PORT` env, default baked into Toko's
`api/src/server.js`). The retired miruro sidecar default was also 8099, but
miruro fetching is in-process now, so the port is free again — no collision.

## Cloudflare-challenge limitation (v1)

The sidecar intentionally ships **without a browser runtime** (v1 scope).
Toko loads `puppeteer-real-browser` lazily and degrades gracefully: without a
Chrome binary its challenge solver returns no result, so providers behind
Cloudflare challenges contribute no sources. The core stream providers are
plain HTTP and work normally. If a challenge-gated source becomes critical,
that is a v2 change (install Chrome + the browser runtime in the image), not
a runtime tweak.

## Raw URL + headers contract

Source rows carry upstream CDN URLs and the headers needed to fetch them
(Referer/Origin/User-Agent, plus `refererCandidates` when the contract
exposes them). Rules:

- **Persist the raw CDN URL + headers**, never any tatakai.me proxy URL:
  proxy links embed expirable tokens and die within minutes; raw manifests
  are long-lived.
- The player must replay the stored headers when fetching the manifest and
  media segments — CDNs may reject requests without the expected
  Referer/Origin/User-Agent.
- If a stored source stops resolving, re-query the sidecar for that episode
  rather than trying to refresh the proxy URL.
