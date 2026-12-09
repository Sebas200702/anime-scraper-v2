# Miruro fetch sidecar

FastAPI service that wraps [Scrapling](https://github.com/D4Vinci/Scrapling) for
the Miruro scraping pipeline. The TS scheduler/queue calls this sidecar over
HTTP; the sidecar returns clean HTML, final URLs, and (once per session) the
Cloudflare clearance cookies.

## Invariant: the browser runs only in `/session/refresh`

The fetch ladder has three rungs (see `docs/miruro-scraping-methodology.md`, F2):

1. **Plain fetch** — `FetcherSession(impersonate='chrome')` + optional proxy.
   Exposed by `POST /fetch`. Never launches a browser.
2. **Persistent session cookies** — the cookies returned by rung 3 are reused
   by the TS side in plain sessions.
3. **Browser refresh** — `StealthyFetcher.fetch(url, solve_cloudflare=True)`.
   Exposed by `POST /session/refresh`, and it is the **only** endpoint allowed
   to run a browser. Browsers are 10–100x more expensive than HTTP, so they
   never belong in the main loop.

## Run

```bash
cd sidecar
python -m venv .venv
.venv/bin/pip install -e '.[dev]'
.venv/bin/uvicorn app.main:app --port 8080
```

Configuration (environment variables):

| Variable       | Default     | Purpose                          |
| -------------- | ----------- | -------------------------------- |
| `MIRURO_DOMAIN`| `miruro.tv` | Domain reported by `/health`.    |
| `SIDECAR_PORT` | `8080`      | Port to bind uvicorn to.         |

## Endpoints

### `GET /health`

```bash
curl http://localhost:8080/health
# {"ok":true,"domain":"miruro.tv"}
```

### `POST /fetch` — plain, non-browser fetch

Body: `{"url": string, "proxy_url"?: string}`.

```bash
curl -X POST http://localhost:8080/fetch \
  -H 'Content-Type: application/json' \
  -d '{"url": "https://miruro.tv/info/o8FU9Se7l1zWPEIo28kel7S1tthb6ldF/one-piece"}'
# {"status":200,"url":"https://miruro.tv/...","html":"<!DOCTYPE html>..."}
```

Returns `{"status": <int>, "url": <final url>, "html": <body>}` on a 2xx
upstream response. On an upstream HTTP failure or a transport error it returns
a typed error envelope instead:

```json
{"error": {"code": "upstream_http_error", "message": "Upstream returned HTTP 403"}}
```

Error codes: `invalid_request` (422), `fetch_error` (502, transport),
`upstream_http_error` (502, non-2xx upstream), `internal_error` (500).

### `POST /session/refresh` — browser-only Cloudflare solve

Body: `{"url": string}`.

```bash
curl -X POST http://localhost:8080/session/refresh \
  -H 'Content-Type: application/json' \
  -d '{"url": "https://miruro.tv/"}'
# {"cookies":[{"name":"cf_clearance","value":"...","domain":".miruro.tv"}]}
```

Returns `{"cookies": [...]}` so the TS side can persist `cf_clearance` and
reuse it in plain sessions. On failure the same typed envelope is returned
with code `session_refresh_error` (502).

## Tests

```bash
cd sidecar
.venv/bin/pytest
```

The suite mocks the `app.fetchers` seam: no network access, no browser, and
Scrapling is only imported lazily inside the seam functions.
