"""Unit tests for the sidecar HTTP endpoints.

Every fetch is mocked at the `app.fetchers` seam: no network access and no
browser is launched. The /fetch route must only use the plain fetcher; the
browser path is exercised exclusively by /session/refresh (see README).
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app import config, fetchers
from app.main import app

client = TestClient(app)


def test_health_reports_ok_and_default_domain():
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"ok": True, "domain": "miruro.tv"}


def test_health_reflects_configured_domain(monkeypatch):
    monkeypatch.setattr(config, "MIRURO_DOMAIN", "miruro.example")

    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"ok": True, "domain": "miruro.example"}


def test_fetch_returns_status_final_url_and_html(monkeypatch):
    calls: list[dict] = []

    def fake_fetch_page(url: str, proxy_url: str | None = None) -> fetchers.FetchResult:
        calls.append({"url": url, "proxy_url": proxy_url})
        return fetchers.FetchResult(
            status=200,
            url="https://miruro.tv/final",
            html="<html>ok</html>",
        )

    monkeypatch.setattr(fetchers, "fetch_page", fake_fetch_page)

    response = client.post(
        "/fetch",
        json={"url": "https://miruro.tv/info/token/anime", "proxy_url": "http://proxy:8080"},
    )

    assert response.status_code == 200
    assert response.json() == {
        "status": 200,
        "url": "https://miruro.tv/final",
        "html": "<html>ok</html>",
    }
    assert calls == [{"url": "https://miruro.tv/info/token/anime", "proxy_url": "http://proxy:8080"}]


def test_fetch_passes_no_proxy_when_absent(monkeypatch):
    calls: list[dict] = []

    def fake_fetch_page(url: str, proxy_url: str | None = None) -> fetchers.FetchResult:
        calls.append({"url": url, "proxy_url": proxy_url})
        return fetchers.FetchResult(status=200, url=url, html="<html/>")

    monkeypatch.setattr(fetchers, "fetch_page", fake_fetch_page)

    response = client.post("/fetch", json={"url": "https://miruro.tv/"})

    assert response.status_code == 200
    assert calls == [{"url": "https://miruro.tv/", "proxy_url": None}]


def test_fetch_never_touches_the_browser_path(monkeypatch):
    def forbidden_refresh(url: str) -> list[dict]:
        raise AssertionError("the browser path must only run in /session/refresh")

    monkeypatch.setattr(fetchers, "refresh_session", forbidden_refresh)
    monkeypatch.setattr(
        fetchers,
        "fetch_page",
        lambda url, proxy_url=None: fetchers.FetchResult(status=200, url=url, html="<html/>"),
    )

    response = client.post("/fetch", json={"url": "https://miruro.tv/"})

    assert response.status_code == 200


def test_fetch_maps_upstream_http_error_to_typed_error(monkeypatch):
    monkeypatch.setattr(
        fetchers,
        "fetch_page",
        lambda url, proxy_url=None: fetchers.FetchResult(
            status=403,
            url="https://miruro.tv/challenge",
            html="<html>challenge</html>",
        ),
    )

    response = client.post("/fetch", json={"url": "https://miruro.tv/"})

    assert response.status_code == 502
    error = response.json()["error"]
    assert error["code"] == "upstream_http_error"
    assert "403" in error["message"]


def test_fetch_maps_transport_failure_to_typed_error(monkeypatch):
    def failing_fetch(url: str, proxy_url: str | None = None) -> fetchers.FetchResult:
        raise ConnectionError("connection refused by upstream")

    monkeypatch.setattr(fetchers, "fetch_page", failing_fetch)

    response = client.post("/fetch", json={"url": "https://miruro.tv/"})

    assert response.status_code == 502
    error = response.json()["error"]
    assert error["code"] == "fetch_error"
    assert "connection refused by upstream" in error["message"]


def test_fetch_rejects_missing_url_with_typed_validation_error():
    response = client.post("/fetch", json={"proxy_url": "http://proxy:8080"})

    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "invalid_request"
    assert error["message"]


def test_unexpected_mapping_failure_stays_typed(monkeypatch):
    monkeypatch.setattr(fetchers, "fetch_page", lambda url, proxy_url=None: None)

    # ServerErrorMiddleware re-raises after sending the handler response, so
    # this test asks the test client to return it instead of raising it.
    unraised_client = TestClient(app, raise_server_exceptions=False)

    response = unraised_client.post("/fetch", json={"url": "https://miruro.tv/"})

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"


def test_session_refresh_passes_cookies_through(monkeypatch):
    cookies = [
        {"name": "cf_clearance", "value": "clearance-token", "domain": ".miruro.tv"},
    ]

    def fake_refresh(url: str) -> list[dict]:
        assert url == "https://miruro.tv/"
        return cookies

    monkeypatch.setattr(fetchers, "refresh_session", fake_refresh)

    response = client.post("/session/refresh", json={"url": "https://miruro.tv/"})

    assert response.status_code == 200
    assert response.json() == {"cookies": cookies}


def test_session_refresh_maps_failure_to_typed_error(monkeypatch):
    def failing_refresh(url: str) -> list[dict]:
        raise RuntimeError("browser fetch failed")

    monkeypatch.setattr(fetchers, "refresh_session", failing_refresh)

    response = client.post("/session/refresh", json={"url": "https://miruro.tv/"})

    assert response.status_code == 502
    error = response.json()["error"]
    assert error["code"] == "session_refresh_error"
    assert "browser fetch failed" in error["message"]


def test_session_refresh_rejects_missing_url_with_typed_validation_error():
    response = client.post("/session/refresh", json={})

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"
