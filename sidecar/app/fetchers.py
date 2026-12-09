"""Thin seam around Scrapling imports.

All Scrapling usage lives here with lazy imports, so the application can be
imported without Scrapling installed, and the endpoints can be tested by
mocking this module — no network access and no browser downloads involved.

The browser is only ever launched by `refresh_session`, which backs the
`/session/refresh` endpoint exclusively (fetch ladder rung 3). Plain fetches
go through `fetch_page` (rung 1: persistent `FetcherSession`, no browser).
"""

from __future__ import annotations

from dataclasses import dataclass

# StealthyFetcher timeouts are milliseconds; the Scrapling documentation
# recommends at least 60 seconds when the Cloudflare solver is enabled.
CLOUDFLARE_SOLVE_TIMEOUT_MS = 120_000


@dataclass(frozen=True)
class FetchResult:
    """Decoded result of a plain (non-browser) fetch."""

    status: int
    url: str
    html: str


def fetch_page(url: str, proxy_url: str | None = None) -> FetchResult:
    """Fetch a page through a persistent plain FetcherSession (no browser)."""
    from scrapling.fetchers import FetcherSession

    with FetcherSession(impersonate="chrome", proxy=proxy_url) as session:
        response = session.get(url)
        encoding = response.encoding or "utf-8"
        return FetchResult(
            status=response.status,
            url=str(response.url),
            html=response.body.decode(encoding, errors="replace"),
        )


def refresh_session(url: str) -> list[dict]:
    """Run the browser once to solve Cloudflare and collect session cookies.

    This is the only function in the application allowed to launch a browser;
    the resulting cookies (notably `cf_clearance`) are returned so the TS side
    can persist them and reuse them in plain sessions.
    """
    from scrapling.fetchers import StealthyFetcher

    response = StealthyFetcher.fetch(
        url,
        solve_cloudflare=True,
        timeout=CLOUDFLARE_SOLVE_TIMEOUT_MS,
    )
    return _normalize_cookies(response.cookies)


def _normalize_cookies(cookies: object) -> list[dict]:
    """Normalize Scrapling cookies (dict or list) into a list of dicts."""
    if isinstance(cookies, dict):
        return [{"name": name, "value": value} for name, value in cookies.items()]
    if isinstance(cookies, list):
        return [dict(cookie) for cookie in cookies]
    return []
