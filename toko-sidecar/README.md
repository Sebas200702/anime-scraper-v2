# toko-sidecar

Self-contained Docker sidecar that runs the **Toko API server** — the
headless HTTP surface of [Snozxyx/Toko](https://github.com/Snozxyx/Toko), the
official unified Tatakai extension. The scraper's `tatakai` video provider
calls it to resolve anime stream sources.

## What it runs

`api/src/server.js` from the pinned Toko release (Express, port `8099`):

| Route | Purpose |
|:--|:--|
| `GET /api/v3/health` | Health check (`{ ok, service, toko, ... }`) |
| `GET /api/v3/toko/sources?anilistId=&episode=&stream=0` | All sources for one AniList episode (JSON with `stream=0`) |
| `GET /api/v3/toko/stream?...` | Stream sources only |
| `GET /download/:anilistId/:episode` | Download-ready sources |

SSE is the default response mode; add `stream=0` for one final JSON body.

## Build and run

```bash
docker compose -f toko-sidecar/docker-compose.yml build   # several minutes the first time
docker compose -f toko-sidecar/docker-compose.yml up -d
docker compose -f toko-sidecar/docker-compose.yml ps      # wait for `healthy`
```

Smoke test:

```bash
curl -fsS http://127.0.0.1:8099/api/v3/health
```

## Pinned version

`Dockerfile` pins **tag `toko-v4.5.11`** and asserts the exact commit
`bc99281f5d1ef50fc212e51c1d91fe463b434e47` right after the shallow clone — the
build fails if the tag ever moves. Update procedure:
[docs/tatakai-source.md](../docs/tatakai-source.md#updating-the-pinned-version).

## Wiring into the scraper

Point the provider at the sidecar with `TOKO_API_URL` (default
`http://127.0.0.1:8099`). Compose services on the same Docker network can use
`http://toko-api:8099`; the scraper default targets loopback for side-by-side
local runs.

## Known limitation (v1)

No browser runtime is installed. Toko loads `puppeteer-real-browser` lazily
and returns no challenge solve without a Chrome binary, so providers behind
Cloudflare challenges return nothing; the plain-HTTP stream providers
(the core anime sources) work normally. Do not persist proxy URLs from the
API — see the runbook for the raw-url + headers contract.
