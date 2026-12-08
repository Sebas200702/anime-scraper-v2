"""Unit tests for `app.unseal` — the Miruro proxy seal layer.

Fixtures are constants. The golden vectors were produced by executing the
verbatim minified bundle functions (`$n`/`Qn`/`Zn`/`er`/`nr`/`ar` from chunk
`_app/immutable/nodes/20.De5sJIaw.js`) under bun with the SSR env key; the
live-captured pair is a proxy-rewritten master playlist component captured
from the deployed proxy on 2026-12-08. No test touches the network.
"""

from __future__ import annotations

import pytest

from app.unseal import (
    OBF_KEY,
    OBF_KEY_HEX,
    PROXY_A,
    PROXY_B,
    SUFFIXES,
    UnsealError,
    build_proxy_url,
    parse_proxy_path,
    seal,
    unseal,
)

# --- Golden vectors: verbatim bundle code executed with the SSR env key (bun, 2026-12-08) ---
GOLDEN_SEAL: list[tuple[str, str]] = [
    ("a",
     "xA"),
    ("abcd",
     "xC9b-A"),
    ("xxxxxxxxxxxxxxxx",
     "3TVA5GAqBeern4gcRl-Vxg"),
    ("xxxxxxxxxxxxxxxxx",
     "3TVA5GAqBeern4gcRl-Vxt0"),
    ("https://strm.cx/",
     "zTlM7GtoUrCgk4IJEESVkQ"),
    ("https://ultracloud.cc/",
     "zTlM7GtoUrCmi4QWX0SB0dApFv97fQ"),
    ("https://miruro.tv/",
     "zTlM7GtoUrC-joIRTEjDytNi"),
    ("?a=1&b=2",
     "miwFrT4wQK0"),
    ("日本語テスト🌐",
     "Q9qdeoT-lTVNBHPi3aVUXSbFyAOUwg"),
    (
     "https://echomeadow.glowmoon.top/a/49f17c664335f66a2b8e3a625d58955e14dd7d41b57570d3d508de0355b08c"
     "146.jpeg",
     "zTlM7GtoUrC2hJgLU0KM2so6Fvt0PQryvIieSkpInZHEYgylfmNK_OXRxFcNEouIkywK_iA3Tv7l1cUACx_Ui5Ao"
     "Cah8Nkr759aSUQkS2o7BflypKGoZ-uPUxVFcF9XdlHkOsnIiGPg"),
    (
     "https://echomeadow.glowmoon.top/m/AdxaUegfVML_8Bn6O2mz15-ueT-J2_lL50obYGnQccG1YAiLHBX_cdgLk4rNIm"
     "tsNVySzpzlFfRmzo1i06WFb1LgsGHblfcnQxJGzZwQOooNuvf8h3cBg9JlJO_FvnSxUKIabGye3Qa22mdWQHxp1xVET5gqPY"
     "0BSqGpdgErwfZTDH6BMnLUuRSb2xvbn_Go7kPSP7zdqYdiatNonQVajW-FPB8y2CXKoS9lDLB6xBB2sTUtA8c-m-SogGPb5M"
     "OU3cLKKadeQ7PK8RhIZf8moY03GHEPGDSBhQdZU4QMj-Wshm_gy4-uRASl4l288VDP8qcl_iqFGBY4Kg.m3u8",
     "zTlM7GtoUrC2hJgLU0KM2so6Fvt0PQryvIieSkpInZHIYnn4YDMo-rSBpilyeNX8y3t3rnUoTKr-kpUwE23f4ckB"
     "Dax3MCTYvbaTB3kWtP_MAXDeQA0e-7Srm1BMaaTT0T52ymEBB--pi7YCbEqX0ZQkCKpPFB-un4CDI3ZFgdjGI2nk"
     "UhUHxaS2vwtRaZjIw3VQr3sQGqaZi7orYWGb0PY1bddRMx_YqoLDNV8V39PBGmnUYCJM54WipFFZVr3nlQ9r7V8i"
     "GfiWlYcCZHOp9pMPdfJUBwjNgIXCHEhFg-HiIg_3SAEtqKmDgT1aTozK6yJWzU4zF8j-oaAmBl7f_f0GV88hPjnT"
     "kdGIJnwVnurwOXmke38QsoCIlyNuRdjz6hgL_1QZNv63gqFTbmzV7M0EYvogPxLG49S3LHt3qvr2D1DNfAgoq4Kq"
     "mklpVIXT-ipBqDUnL96Ai8QIDB_V6OEdAO17PiL2oqG3JmcTptmLIAvpIA"),
]

SUBS_URL, SUBS_SEALED = GOLDEN_SEAL[9]
MASTER_URL, MASTER_SEALED = GOLDEN_SEAL[10]

GOLDEN_UNSEAL: list[tuple[str, str]] = [(sealed, text) for text, sealed in GOLDEN_SEAL]

GOLDEN_PROXY_URLS: dict[str, str] = {
    "m3u8_with_referer": (
     "https://s1.keeply.top/zTlM7GtoUrC2hJgLU0KM2so6Fvt0PQryvIieSkpInZHIYnn4YDMo-rSBpilyeNX8y3"
     "t3rnUoTKr-kpUwE23f4ckBDax3MCTYvbaTB3kWtP_MAXDeQA0e-7Srm1BMaaTT0T52ymEBB--pi7YCbEqX0ZQkCK"
     "pPFB-un4CDI3ZFgdjGI2nkUhUHxaS2vwtRaZjIw3VQr3sQGqaZi7orYWGb0PY1bddRMx_YqoLDNV8V39PBGmnUYC"
     "JM54WipFFZVr3nlQ9r7V8iGfiWlYcCZHOp9pMPdfJUBwjNgIXCHEhFg-HiIg_3SAEtqKmDgT1aTozK6yJWzU4zF8"
     "j-oaAmBl7f_f0GV88hPjnTkdGIJnwVnurwOXmke38QsoCIlyNuRdjz6hgL_1QZNv63gqFTbmzV7M0EYvogPxLG49"
     "S3LHt3qvr2D1DNfAgoq4KqmklpVIXT-ipBqDUnL96Ai8QIDB_V6OEdAO17PiL2oqG3JmcTptmLIAvpIA~zTlM7Gt"
     "oUrCgk4IJEESVkQ/pl.m3u8"
    ),
    "vtt_with_referer": (
     "https://s1.keeply.top/zTlM7GtoUrC2hJgLU0KM2so6Fvt0PQryvIieSkpInZHEYgylfmNK_OXRxFcNEouIky"
     "wK_iA3Tv7l1cUACx_Ui5AoCah8Nkr759aSUQkS2o7BflypKGoZ-uPUxVFcF9XdlHkOsnIiGPg~zTlM7GtoUrCmi4"
     "QWX0SB0dApFv97fQ/sub.vtt"
    ),
    "m3u8_rotate": (
     "https://s1.keeply.top/zTlM7GtoUrC2hJgLU0KM2so6Fvt0PQryvIieSkpInZHIYnn4YDMo-rSBpilyeNX8y3"
     "t3rnUoTKr-kpUwE23f4ckBDax3MCTYvbaTB3kWtP_MAXDeQA0e-7Srm1BMaaTT0T52ymEBB--pi7YCbEqX0ZQkCK"
     "pPFB-un4CDI3ZFgdjGI2nkUhUHxaS2vwtRaZjIw3VQr3sQGqaZi7orYWGb0PY1bddRMx_YqoLDNV8V39PBGmnUYC"
     "JM54WipFFZVr3nlQ9r7V8iGfiWlYcCZHOp9pMPdfJUBwjNgIXCHEhFg-HiIg_3SAEtqKmDgT1aTozK6yJWzU4zF8"
     "j-oaAmBl7f_f0GV88hPjnTkdGIJnwVnurwOXmke38QsoCIlyNuRdjz6hgL_1QZNv63gqFTbmzV7M0EYvogPxLG49"
     "S3LHt3qvr2D1DNfAgoq4KqmklpVIXT-ipBqDUnL96Ai8QIDB_V6OEdAO17PiL2oqG3JmcTptmLIAvpIA~zTlM7Gt"
     "oUrCgk4IJEESVkQ~anon/pl.m3u8"
    ),
    "vtt_no_referer": (
     "https://s1.keeply.top/zTlM7GtoUrC2hJgLU0KM2so6Fvt0PQryvIieSkpInZHEYgylfmNK_OXRxFcNEouIky"
     "wK_iA3Tv7l1cUACx_Ui5AoCah8Nkr759aSUQkS2o7BflypKGoZ-uPUxVFcF9XdlHkOsnIiGPg/sub.vtt"
    ),
    "nr_data_passthrough": "data:text/vtt;base64,V0VCVlRU",
    "nr_blob_passthrough": "blob:https://strm.cx/x",
}

GOLDEN_PARSE_PROXY: list[tuple[str, str]] = [
    # (input, expected) — port of the bundle's `ar`
    (
        GOLDEN_PROXY_URLS["vtt_with_referer"],
        "https://echomeadow.glowmoon.top/a/49f17c664335f66a2b8e3a625d58955e14dd7d41b57570d3d508de0355b08c146.jpeg",
    ),
    ("https://other.example/abc/pl.m3u8", "https://other.example/abc/pl.m3u8"),
    (
        f"{PROXY_A}https%3a%2f%2fechomeadow.glowmoon.top%2fa%2f49f17c664335f66a2b8e3a625d58955e14dd7d41b57570d3d508de0355b08c146.jpeg/sub.vtt",
        "https://echomeadow.glowmoon.top/a/49f17c664335f66a2b8e3a625d58955e14dd7d41b57570d3d508de0355b08c146.jpeg",
    ),
]

# --- Captured from the live proxy (2026-12-08): rewritten master playlist component ---
LIVE_SEALED_URL_BLOB = (
     "zTlM7GtoUrC2hJgLU0KM2so6Fvt0PQryvIieSkpInZHIYnnLNTAprJCDyScKYbT24AhI-iETGfKxiZpXT3GHxOsS"
     "Sv50AA6pl46zVVptssrieXTyfyQ08KqJlQhJU6OO6D8V9FNqL_uyyqkoaheu39cjTOxbFCzWi9aSFkpltMrjPlyv"
     "RwMz9qOWvhVmH7LY7HRgwyk3BfrnrrkMYXff3f96XNJtFhbX66qWIgkVmNLheGzDWWUI1pGCwyFEEpz6yQR09ygq"
     "N8XhtKkVUUOK-dE7adVMEyT6srW2CE5Q2o3xHn-xIThMpp2skQEKULTI8SZ65nIwJ-Wr36YecXSl5MkSeq5QEx_X"
     "kNfDPXJKtdzMJ0Kqcz4X9f6pxw1XTLTHkHlU6y0aS_mprMNVcX6F7ukCT9lzM0_R4oWUIGdKtcicCFz1dx8O1Z2J"
     "lUlKRazWnCdozVEZCvKJ1KQQWUna384pVaVhP0nloYqlHW4fnu-LIAvpIA"
)
LIVE_UNSEALED_URL = (
     "https://echomeadow.glowmoon.top/m/AW-bT3Cd9C4FYHEEpf9Admbnj3qVjzN_rblRs6DiC1dJ_tG4LngvIo"
     "ynelwtN0Mr-hK8Rda-YLT0CarntpCFQIX1brtBYtFsd3_QNipqNqX8_fI9X_1exe4IIh_P2cZ7dNuDkH8MfF72ul"
     "D5T_A7uIBe3Ez5qDlILk0xJZ2SYqodgGtvQITAYeaRFlpw73TSG-9j19NKae4wYvTkBzjbZzx8VzOSHZl_B2HAbH"
     "C03YLmXbijz6kljj-N7iikYy54lw5H6fzK31OYhPLOwEka2N1bdDYmXv9EdioMsJNne-tbAh9jPQIKwmZ3Ttgn7a"
     "kdm9ym4zrmUyP8sQ.m3u8"
)

# Payload decodes but is not text: bytes 0xCF 0xF0 ^ key -> b'j\xbd' (invalid UTF-8)
INVALID_UTF8_BLOB = "z_A"


def test_constants_match_captured_ssr_env():
    """The constants are the verbatim SSR bootstrap values captured 2026-12-08."""
    assert OBF_KEY_HEX == "a54d389c18527d9fd3e7f0643e27edbe"
    assert OBF_KEY == bytes.fromhex(OBF_KEY_HEX)
    assert len(OBF_KEY) == 16
    assert PROXY_A == "https://s1.keeply.top/"
    assert PROXY_B == "https://s2.keeply.top/"
    assert SUFFIXES == {"m3u8": "/pl.m3u8", "vtt": "/sub.vtt", "segment": "/seg.jpg"}


@pytest.mark.parametrize(("text", "expected"), GOLDEN_SEAL, ids=[t[:24] for t, _ in GOLDEN_SEAL])
def test_seal_matches_bundle_golden(text, expected):
    """`seal` reproduces the bundle's `$n` byte-for-byte (golden from verbatim bundle code)."""
    assert seal(text) == expected


def test_seal_reproduces_live_proxy_referer_blob():
    """Byte-level check against the deployed proxy: its rewritten playlists embed this exact blob."""
    assert seal("https://strm.cx/") == "zTlM7GtoUrCgk4IJEESVkQ"


@pytest.mark.parametrize(("blob", "expected"), GOLDEN_UNSEAL, ids=[b[:24] for b, _ in GOLDEN_UNSEAL])
def test_unseal_matches_bundle_golden(blob, expected):
    """`unseal` reproduces the bundle's `er` byte-for-byte."""
    assert unseal(blob) == expected


def test_unseal_captured_proxy_component_is_byte_exact():
    """The live-captured sealed URL blob unseals to the exact captured upstream URL."""
    assert unseal(LIVE_SEALED_URL_BLOB) == LIVE_UNSEALED_URL


def test_seal_unseal_roundtrip():
    for text, sealed in GOLDEN_SEAL:
        assert unseal(sealed) == text
        assert seal(unseal(sealed)) == sealed


@pytest.mark.parametrize(
    ("blob", "message_part"),
    [
        ("A", "cannot be valid base64"),  # length % 4 == 1, like JS atob
        ("AA=A", "base64url alphabet"),  # '=' inside the alphabet
        ("a b", "base64url alphabet"),  # whitespace is not forgiven
        ("ñ", "base64url alphabet"),
        (INVALID_UTF8_BLOB, "not valid UTF-8"),  # payload decodes but is not text
    ],
)
def test_unseal_raises_typed_error(blob, message_part):
    with pytest.raises(UnsealError) as excinfo:
        unseal(blob)
    assert isinstance(excinfo.value, ValueError)
    assert message_part in str(excinfo.value)


def test_unseal_empty_string_is_identity():
    """JS `atob('')` is '' and `er('')` is '' — same here."""
    assert unseal("") == ""


@pytest.mark.parametrize(("name", "expected"), GOLDEN_PROXY_URLS.items())
def test_build_proxy_url_matches_bundle_golden(name, expected):
    kind = "m3u8" if "m3u8" in name else "vtt"
    if "data" in name:
        assert build_proxy_url(kind, "data:text/vtt;base64,V0VCVlRU") == expected
    elif "blob" in name:
        assert build_proxy_url(kind, "blob:https://strm.cx/x", "https://strm.cx/") == expected
    elif "rotate" in name:
        assert build_proxy_url(kind, MASTER_URL, "https://strm.cx/", rotate=True) == expected
    elif "no_referer" in name:
        assert build_proxy_url(kind, SUBS_URL) == expected
    else:
        referer = "https://strm.cx/" if "m3u8" in name else "https://ultracloud.cc/"
        url = MASTER_URL if "m3u8" in name else SUBS_URL
        assert build_proxy_url(kind, url, referer) == expected


def test_build_proxy_url_unknown_kind_raises():
    with pytest.raises(ValueError, match="unknown kind"):
        build_proxy_url("mp4", "https://example.com/video.mp4")


@pytest.mark.parametrize(("url", "expected"), GOLDEN_PARSE_PROXY)
def test_parse_proxy_path_matches_bundle_golden(url, expected):
    assert parse_proxy_path(url) == expected


def test_parse_proxy_path_roundtrip_via_build():
    for referer in (None, "https://strm.cx/", "https://ultracloud.cc/"):
        built = build_proxy_url("vtt", SUBS_URL, referer)
        assert parse_proxy_path(built) == SUBS_URL


def test_parse_proxy_path_captured_line():
    """The captured full proxy line parses: URL part is the upstream, referer blob is `strm.cx`."""
    captured_line = f"{PROXY_A}{LIVE_SEALED_URL_BLOB}~{seal('https://strm.cx/')}/pl.m3u8"
    assert parse_proxy_path(captured_line) == LIVE_UNSEALED_URL

