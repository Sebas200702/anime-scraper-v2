"""FastAPI sidecar exposing Scrapling fetchers as an HTTP service.

Endpoints:
- GET  /health           liveness plus the configured Miruro domain.
- POST /fetch            plain non-browser fetch (fetch ladder rung 1).
- POST /session/refresh  browser-only Cloudflare solve (fetch ladder rung 3).

The browser runs exclusively in /session/refresh: /fetch always uses the
plain FetcherSession path, never StealthyFetcher.

Every failure is returned as a typed envelope
`{"error": {"code": ..., "message": ...}}` with an appropriate HTTP status —
never a bare traceback.
"""

from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app import config, fetchers

app = FastAPI(
    title="Miruro fetch sidecar",
    description=(
        "Plain fetches via a persistent Scrapling FetcherSession; the browser "
        "runs only for /session/refresh."
    ),
)


class FetchRequest(BaseModel):
    url: str
    proxy_url: str | None = None


class RefreshRequest(BaseModel):
    url: str


def _typed_error(status_code: int, code: str, message: str) -> JSONResponse:
    """Build the uniform error envelope `{"error": {"code", "message"}}`."""
    return JSONResponse(
        status_code=status_code,
        content={"error": {"code": code, "message": message}},
    )


@app.get("/health")
def health():
    return {"ok": True, "domain": config.MIRURO_DOMAIN}


@app.post("/fetch")
def fetch(request: FetchRequest):
    """Fetch a page with Chrome impersonation and an optional proxy."""
    try:
        result = fetchers.fetch_page(request.url, request.proxy_url)
    except Exception as exc:  # typed envelope instead of a bare traceback
        return _typed_error(502, "fetch_error", f"Upstream request failed: {exc}")

    if not 200 <= result.status < 300:
        return _typed_error(
            502,
            "upstream_http_error",
            f"Upstream returned HTTP {result.status}",
        )

    return {"status": result.status, "url": result.url, "html": result.html}


@app.post("/session/refresh")
def session_refresh(request: RefreshRequest):
    """Browser-only endpoint: solve Cloudflare and return session cookies."""
    try:
        cookies = fetchers.refresh_session(request.url)
    except Exception as exc:  # typed envelope instead of a bare traceback
        return _typed_error(502, "session_refresh_error", f"Session refresh failed: {exc}")

    return {"cookies": cookies}


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    return _typed_error(422, "invalid_request", "Request body failed validation.")


@app.exception_handler(Exception)
async def unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
    return _typed_error(500, "internal_error", "Internal sidecar error.")
