"""Miruro seal/unseal — XOR + base64url obfuscation, ported from the client bundle.

Reverse-engineered from `https://miruro.tv/_app/immutable/nodes/20.De5sJIaw.js`
(watch-page node chunk, captured 2026-12-08 against the bundle served that day).
Exact offsets in the minified chunk:

- 22944  `zn = Re.PUBLIC_PROXY_OBF_KEY ? new Uint8Array(Re.PUBLIC_PROXY_OBF_KEY
         .match(/.{2}/g).map(e => parseInt(e, 16))) : null`
- 25111  `Yn(e)` — base64 (Buffer when off-browser, btoa in the browser)
- 25306  `Xn(e)` — base64url, no padding (from `Yn`)
- 25391  `Zn(e)` — base64url of raw bytes, no padding
- 25596  `Qn(e)` / 25758 `$n(e)` — seal: XOR each byte with a repeating 16-byte
         key, then `Zn`
- 25786  `er(e)` — unseal: base64url decode, XOR with the same key, UTF-8 decode
- 25981  `tr = {m3u8: '/pl.m3u8', vtt: '/sub.vtt', segment: '/seg.jpg'}`
- 26040  `nr(e, t, n, r, i = Gn)` — proxy URL builder
- 26293  `ar(e)` — proxy path parser (the runtime caller of `er`)

The constants come from the watch SSR bootstrap
(`globalThis.__sveltekit_<id>.env`, verbatim in the captured SSR):

- `PUBLIC_PROXY_A: 'https://s1.keeply.top/'`
- `PUBLIC_PROXY_B: 'https://s2.keeply.top/'`
- `PUBLIC_PROXY_OBF_KEY: 'a54d389c18527d9fd3e7f0643e27edbe'` (hex → 16 bytes)

What the seal is for: miruro routes player fetches through its HLS proxies
(`s1`/`s2.keeply.top`) when the proxy is enabled. The path is
`<proxy-host><sealed-url>[~<sealed-referer>][~][~anon]<suffix>`; the proxy
server unseals the blob with the same static key and forwards the request.
`er`/`Qn` are pure string transforms — no session material is involved, so the
whole layer is reproducible offline (validated byte-for-byte against the live
proxy on 2026-12-08: `seal('https://strm.cx/')` reproduced the exact referer
blob `zTlM7GtoUrCgk4IJEESVkQ` that the live proxy embeds in its rewritten
playlists, and a sealed subtitle path returned the same WEBVTT bytes the
browser received).

What the seal is NOT: the per-server stream URLs in the SSR
(`https://<provider-host>/m/<token>.m3u8`) are NOT sealed with this key — the
SSR already carries them resolved, together with subtitle/thumbnail URLs. The
scraper consumes those verbatim (S5 V1); the seal layer only matters to build
or decode proxy-routed URLs.
"""

from __future__ import annotations

import base64
import re
import urllib.parse

OBF_KEY_HEX: str = "a54d389c18527d9fd3e7f0643e27edbe"
"""`PUBLIC_PROXY_OBF_KEY` verbatim from the watch SSR bootstrap env (see module docstring)."""

OBF_KEY: bytes = bytes.fromhex(OBF_KEY_HEX)
"""Key bytes, port of the bundle's `zn` (offset 22944)."""

PROXY_A: str = "https://s1.keeply.top/"
"""`PUBLIC_PROXY_A` verbatim; the bundle's `Gn = Ln || Rn || ''` resolves to this."""

PROXY_B: str = "https://s2.keeply.top/"
"""`PUBLIC_PROXY_B` verbatim; equivalent mirror, kept for completeness."""

SUFFIXES: dict[str, str] = {"m3u8": "/pl.m3u8", "vtt": "/sub.vtt", "segment": "/seg.jpg"}
"""Port of the bundle's `tr` map (offset 25981)."""

_B64URL_RE = re.compile(r"^[A-Za-z0-9_-]*$")
_PROXY_HOSTS = (PROXY_A, PROXY_B)


class UnsealError(ValueError):
    """Raised when a blob is not valid sealed material (bad base64url or payload not valid UTF-8)."""


def seal(text: str) -> str:
    """Port of the bundle's `$n`/`Qn`/`Zn` (offsets 25596-25786): XOR with the repeating key, then unpadded base64url."""
    data = _xor(text.encode("utf-8"))
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def unseal(blob: str) -> str:
    """Port of the bundle's `er` (offset 25786): base64url decode, XOR with the repeating key, UTF-8 decode.

    Divergence from the bundle, on purpose: `er` decodes with a non-strict
    TextDecoder, so invalid UTF-8 yields U+FFFD replacement characters. Here any
    blob that is not valid sealed material raises :class:`UnsealError` instead —
    for the scraper a silent replacement would be a corrupted URL. The set of
    accepted inputs is identical to the bundle's.
    """
    if not _B64URL_RE.fullmatch(blob):
        raise UnsealError("blob contains characters outside the base64url alphabet")
    if len(blob) % 4 == 1:
        raise UnsealError(f"blob length {len(blob)} cannot be valid base64")
    try:
        padded = blob.replace("-", "+").replace("_", "/") + "=" * (-len(blob) % 4)
        data = base64.b64decode(padded, validate=True)
    except (ValueError, base64.binascii.Error) as exc:
        raise UnsealError(f"invalid base64url blob: {exc}") from exc
    try:
        return _xor(data).decode("utf-8", "strict")
    except UnicodeDecodeError as exc:
        raise UnsealError("unsealed payload is not valid UTF-8") from exc


def build_proxy_url(
    kind: str,
    url: str,
    referer: str | None = None,
    *,
    rotate: bool = False,
    proxy: str = PROXY_A,
) -> str:
    """Port of the bundle's `nr` (offset 26040): build a proxy-routed fetch URL.

    Shape: ``<proxy><sealed-url>[~<sealed-referer>][~][~anon]<suffix>``. The
    sealed referer is what the proxy forwards upstream (`Referer` header); the
    validated upstream referers are the source headers from the SSR
    (`https://ultracloud.cc/`) and `https://strm.cx/` — both accepted by the
    live proxy on 2026-12-08.
    """
    if url.startswith("data:") or url.startswith("blob:"):
        return url
    if kind not in SUFFIXES:
        raise ValueError(f"unknown kind: {kind!r} (expected one of {sorted(SUFFIXES)})")
    suffix = SUFFIXES[kind]
    parts = [proxy, seal(url)]
    if referer:
        parts.append(f"~{seal(referer)}")
    elif rotate:
        parts.append("~")
    if rotate:
        parts.append("~anon")
    parts.append(suffix)
    return "".join(parts)


def parse_proxy_path(url: str) -> str:
    """Port of the bundle's `ar` (offset 26293): unseal a proxy-routed URL back to its upstream target.

    Returns the input unchanged when it is not routed through a known proxy
    host (mirroring `ar`'s early return), and the URI-encoded plaintext variant
    the bundle special-cases (`https%3a%2f%2f...`).
    """
    prefix = next((host for host in _PROXY_HOSTS if url.startswith(host)), None)
    if prefix is None:
        return url
    segment = re.match(r"^[^~/]+", url[len(prefix):])
    if segment is None:
        return url
    first = segment.group(0)
    try:
        if re.match(r"^https?%3a%2f%2f", first, re.IGNORECASE):
            return urllib.parse.unquote(first)
        return unseal(first)
    except (UnsealError, ValueError, UnicodeDecodeError):
        return url


def _xor(data: bytes) -> bytes:
    """Repeating-key XOR, port of the loops in `Qn`/`er`."""
    if not OBF_KEY:
        return bytes(data)
    return bytes(b ^ OBF_KEY[i % len(OBF_KEY)] for i, b in enumerate(data))
