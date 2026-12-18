# Spanish stream sources

Spanish-language `VideoSourceProvider`s for `/v1/resolve`, modeled on the
sources of the Pigamer37 `animeflv-stremio-addon`. Active providers are
registered once in the `ProviderRegistry` array in `src/server.ts`; `/health`
lists their ids. Offline tests live in `tests/<name>Provider.test.ts`
(URL-keyed mock fetch, synthetic fixtures under `tests/fixtures/<name>/`).

## Sources

| Class | Provider id | Priority | Origin | Audio rows | Status |
| --- | --- | --- | --- | --- | --- |
| `AnimeAv1Provider` | `animeav1` | 20 | `animeav1.com` | `sub` (SUB ES), `dub` (LAT) | Active |
| `AnimeFlvProvider` | `animeflv` | 21 | `www3.animeflv.net` | `sub` (SUB ES) | Active (uses `PROVIDER_PROXY_URL`/WARP on VPS) |
| `TioAnimeProvider` | `tioanime` | 22 | `tioanime.com` | `sub` (SUB ES) | Active |
| `AnimeFenixProvider` | `animefenix` | 23 | `ww1.animefenix.vip` | `sub` (SUB ES) | Active |
| `LatanimeProvider` | `latanime` | 24 | `latanime.org` | `sub` (SUB ES), `dub` (LAT) | Active |
| `LatanimeEsProvider` | `latanime-es` | 25 | `latanime.org` | `dub` (CAST) | Active |
| `HenaojaraSubLatProvider` | `henaojara` | 26 | `ww1.henaojara.net` | `sub` (SUB ES), `dub` (LAT) | Active |
| `HenaojaraEsProvider` | `henaojara-es` | 27 | `ww1.henaojara.net` | `dub` (CAST) | Disabled in `server.ts` (0/15 audit hits; code kept) |
| `AnimeGratisProvider` | `animegratis` | 28 | `animegratis.net` | `sub` (SUB ES), `dub` (LAT) | Active |
| `AnimeGratisEsProvider` | `animegratis-es` | 29 | `animegratis.net` | `dub` (CAST) | Active |
| `MonosChinosProvider` | `monoschinos` | 14 | `monoschinos.st` | `sub` (SUB ES) | Active |
| `AnimeOnlineProvider` | `animeonline` | 32 | `ww3.animeonline.ninja` | `sub` (SUB ES), `dub` (LAT) | Disabled in `server.ts` (blocked on live probe: `animeonline.ninja` NXDOMAIN, `veranime.ninja` CF 403; code kept) |
| `AnimeOnlineEsProvider` | `animeonline-es` | 33 | `ww3.animeonline.ninja` | `dub` (CAST) | Disabled in `server.ts` (blocked on live probe: `animeonline.ninja` NXDOMAIN, `veranime.ninja` CF 403; code kept) |

Lower priority number wins. MonosChinos (14) ranks ahead of every other video
provider (better video quality and hardsubs). Most others sit after Tatakai (5)
and before JKAnime (30), with AnimeOnline (32–33) right after JKAnime.
Registration order in `server.ts` does not decide anything; priority does.
Origins can be overridden through each constructor's `origin` option.

## Audio mapping

The schema allows `audio: 'sub' | 'dub'` with one row per
`(episode, provider, audio)`:

- Japanese audio with Spanish subtitles: `sub`, `serverName` `<Site> (SUB ES)`.
- Latin American dub: `dub`, `serverName` `<Site> (LAT)`.
- Castilian dub: `dub` under its own provider id `<name>-es`, `serverName`
  `<Site> (CAST)`. A separate id lets Latino and Castilian both persist.

`preferredAudio` is honored: only the requested audio is fetched when set.

## Title matching

`src/libs/video-providers/spanish-slug-match.ts` exposes `pickSeries`. It
receives the site's search hits (`slug`, `title`, optional `year`) and the
lookup (`title`, `synonyms`, `year`):

1. Normalized exact match on the title or any synonym (`normalizeTitle`: HTML
   entities decoded, accents and punctuation dropped, lowercased).
2. Otherwise a word-set match (word order ignored).
3. Both stages apply the season guard (season 2 never matches season 1 or a
   bare title) and the special guard (OVA / movie / special / recap entries
   never match a TV lookup).
4. Several different slugs left: `year` (tolerance of one year) breaks the tie,
   otherwise the result is `null`.

Wrong hits are worse than misses: ambiguity returns no source.

## Embed resolvers

`src/libs/video-providers/embed-resolvers.ts` exposes
`resolveEmbed(url, { fetchImpl, timeoutMs, referer? })`, returning
`{ src, format, headers, host }` or `null`. Supported hosts:

| Host | Page fetched with | Playback headers (`Referer`) |
| --- | --- | --- |
| YourUpload | optional `referer` option | `https://yourupload.com` |
| MP4Upload | optional `referer` option | `https://a1.mp4upload.com` |
| Ok.ru | optional `referer` option | `https://ok.ru/` |
| Sendvid | optional `referer` option | `https://sendvid.com/` |
| Sibnet (`video.sibnet.ru`) | optional `referer` option | `https://video.sibnet.ru/` |
| Kwik (`kwik.si` / `.cx` / `.link`) | optional `referer` option | the embed origin + `/` |
| Uqload (`uqload*.tld`) | optional `referer` option | the embed origin + `/` |
| Voe (`voe.sx`, mirrors) | optional `referer` option | the embed origin + `/` |
| Dood / Bysekoze (`dood.*`, mirrors) | optional `referer` option | the embed origin + `/` |

Providers try their embeds in reliability order (non-IP-bound hosts first,
IP-bound hosts last) and keep the first that resolves. Embed pages are fetched
directly (bypassing `PROVIDER_PROXY_URL`) so egress IP matches `anidev-v2`
`/api/stream` for IP-bound hosts. Only whitelisted headers (`Referer`,
`Origin`, `User-Agent`) are persisted, together with the raw media URL; never a
site-proxy URL.

## Egress routes

Each provider id resolves to one route (`src/libs/video-providers/provider-routes.ts`):
`warp` (default, fail-closed via `PROVIDER_PROXY_URL`/WARP), `direct` (VPS IP,
only when explicitly mapped) or `webshare` (rotating proxies from
`EGRESS_FALLBACK_PROXIES` or `proxies.json`; retries up to 3 different entries
on 403/407/429, Cloudflare challenge markers or network errors; no list means
no request is sent). Defaults: `webshare` for `jkanime`, `animegratis`,
`animegratis-es`; `direct` for `latanime`, `latanime-es`; everything else
`warp`. Override without a rebuild:
`PROVIDER_EGRESS_ROUTES="latanime=warp,jkanime=webshare"` (unknown routes are
ignored with a warning). Routes apply only to a provider's own site requests;
embed-host requests (`resolveEmbed` via `embedFetchImpl`) go direct from the
server IP for every provider, as before. Only GET/HEAD requests without a body
are retried on another proxy.

## Known limits

- Other embed hosts (Streamwish, Filemoon, Mega, ...) are not supported; the
  episode is skipped when none of its embeds matches a supported host.
- Sites change markup, domains and Cloudflare rules without notice; a provider
  then returns an empty result (providers never throw). Fix the selector or the
  origin override.
- There is no live CI: tests are offline and synthetic. Live checks are manual
  probes.
- Datacenter IPs may get `403` from some sites; set `PROVIDER_PROXY_URL` (see
  the README proxy section) to route provider traffic through WARP.
- Out of scope: Apotoxin (Detective Conan only), PorygonSubs (Livewire cookie +
  CSRF), AnimeJara (disabled in the addon); JKAnime is a separate existing
  provider.
