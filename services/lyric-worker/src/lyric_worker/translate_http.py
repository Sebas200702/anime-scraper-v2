"""LibreTranslate-compatible HTTP translator (stdlib only), pivoting through en.

Mirrors the AniDev web app (`lyrics-translation/libre-translate.ts`): many
installs lack a direct ja to es model, so non-English sources reach Spanish
via English. A length-mismatched answer is retried once as one joined text.
"""

from __future__ import annotations

import json
import urllib.request

PIVOT = "en"


class HttpTranslator:
    def __init__(self, url: str, api_key: str = "", timeout_s: float = 30.0) -> None:
        self._url = url.rstrip("/") + "/translate"
        self._key, self._timeout = api_key, timeout_s

    def _post(self, q: str | list[str], src: str, dst: str):
        body = {"q": q, "source": src, "target": dst, "format": "text"}
        if self._key:
            body["api_key"] = self._key
        req = urllib.request.Request(
            self._url, json.dumps(body).encode(),
            {"content-type": "application/json"},
        )  # fmt: skip
        with urllib.request.urlopen(req, timeout=self._timeout) as resp:  # noqa: S310
            return json.load(resp).get("translatedText")

    def _once(self, lines: list[str], src: str, dst: str) -> list[str]:
        answer = self._post(lines, src, dst)
        if isinstance(answer, list) and len(answer) == len(lines):
            return [str(x) for x in answer]
        joined = self._post("\n".join(lines), src, dst)
        split = joined.split("\n") if isinstance(joined, str) else []
        if len(split) != len(lines):
            raise ValueError("translation answer does not match the request")
        return split

    def translate(self, lines: list[str], src: str, dst: str) -> list[str]:
        if not lines:
            return []
        if dst == "es" and src not in (PIVOT, "es"):
            return self._once(self._once(lines, src, PIVOT), PIVOT, dst)
        return self._once(lines, src, dst)

    def close(self) -> None:
        """Stateless; nothing to free."""
