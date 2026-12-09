import { config } from 'dotenv'
config()

/**
 * Lista de origins de Miruro desde el env (`MIRURO_ORIGINS`), separados por
 * coma y trimados. `undefined` = env ausente (usa el default); una lista
 * seteada pero vacía queda vacía a propósito: el canary la reporta.
 */
const MIRURO_ORIGINS_ENV = process.env.MIRURO_ORIGINS
const miruroOriginsFromEnv: string[] | undefined =
  MIRURO_ORIGINS_ENV === undefined
    ? undefined
    : MIRURO_ORIGINS_ENV.split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)

const rawTokoTimeoutMs = Number(process.env.TOKO_TIMEOUT_MS)

export const CONFIG = {
  JIKAN_BASE: process.env.JIKAN_BASE || 'https://api.jikan.moe/v4',
  MAL_BASE: 'https://myanimelist.net',
  TVDB_API_KEY: process.env.TVDB_API_KEY,
  TVDB_BASE: process.env.TVDB_BASE || 'https://api4.thetvdb.com/v4',
  ANIME_THEMES_BASE: process.env.ANIME_THEMES_BASE || 'https://animethemes.moe',
  KITSU_BASE: process.env.KITSU_BASE || 'https://kitsu.io/api/edge',
  ANILIST_BASE: process.env.ANILIST_BASE || 'https://graphql.anilist.co',

  /** MAL API oficial v2 (requiere client_id gratuito de myanimelist.net/apiconfig). */
  MAL_API_BASE: process.env.MAL_API_BASE || 'https://api.myanimelist.net/v2',
  MAL_CLIENT_ID: process.env.MAL_CLIENT_ID,

  /** Web de MAL (HTML): personajes/seiyuus/staff, que la API no expone. */
  MAL_WEB_BASE: process.env.MAL_WEB_BASE || 'https://myanimelist.net',

  /** Postgres de ingesta (cola `ingest.*` + catálogo). Local por defecto. */
  DATABASE_URL:
    process.env.DATABASE_URL ||
    'postgres://anidev:anidev@127.0.0.1:5432/scraper_local',

  /** Lease del claim: si el proceso muere, el reaper lo devuelve a `pending`. */
  TASK_LEASE_SECONDS: Number(process.env.TASK_LEASE_SECONDS || 900),

  /**
   * Timeout por intento de fetch (ms). Un cuelgue no debe ocupar un slot; con
   * 30 s y reintentos, una fuente throttled deja miles de tareas con lease vivo
   * (se vio en el backfill). 8 s es el valor recomendado por operación.
   */
  FETCH_TIMEOUT_MS: Number(process.env.FETCH_TIMEOUT_MS || 8000),

  // Credenciales para proxies que las requieren (los listados públicos suelen
  // responder 407 sin ellas, H-18).
  PROXY_USER: process.env.PROXY_USER,
  PROXY_PASS: process.env.PROXY_PASS,

  /**
   * Miruro (fuente de enlaces/episodios/video, S2/S7). Dominios por orden de
   * rotación (F6): los scripts los consumen de acá, nunca `miruro.tv`
   * hardcodeado. Con el env seteado pero sin dominios válidos no hay
   * fallback silencioso: el canary reporta `config_invalid`.
   */
  MIRURO_ORIGINS: miruroOriginsFromEnv ?? ['https://miruro.tv'],

  /**
   * Baseline del canary diario (S7): identidad de `/health` (64 hex), nombre
   * del chunk de unseal del bundle (`<nodo>.<hash>.js`) y llave de sellado
   * del env del SSR (`PUBLIC_PROXY_OBF_KEY`, la ruta proxy depende de ella).
   * Tras un cambio upstream deliberado se actualiza por env o default; el
   * reporte del canary siempre imprime observado vs esperado.
   */
  MIRURO_IDENTITY_VERSION:
    process.env.MIRURO_IDENTITY_VERSION ||
    '3a11831a515eb2ae74db062f3a8606fd93cf204be861ffaac09696365e0254b1',
  MIRURO_UNSEAL_CHUNK: process.env.MIRURO_UNSEAL_CHUNK || '20.De5sJIaw.js',
  MIRURO_SEAL_KEY:
    process.env.MIRURO_SEAL_KEY || 'a54d389c18527d9fd3e7f0643e27edbe',

  /**
   * API del sidecar Toko (Tatakai, S2/S3): `/api/v3/toko/sources` con
   * `anilistId` + `episode` + `stream=0`. Self-hosteada en el mismo host
   * (compose de `toko-sidecar/`); ausente o inalcanzable → resultados
   * vacíos del provider, nunca crash.
   */
  TOKO_API_URL: process.env.TOKO_API_URL || 'http://127.0.0.1:8099',

  /**
   * Timeout de la petición a Toko (ms). Un arranque frío hace fan-out a ~80
   * upstreams y puede tardar más de 2 minutos (~142 s medidos); 3 min lo
   * tolera. Las respuestas cacheadas responden en milisegundos.
   */
  TOKO_TIMEOUT_MS:
    Number.isFinite(rawTokoTimeoutMs) && rawTokoTimeoutMs > 0
      ? rawTokoTimeoutMs
      : 180_000,
}
