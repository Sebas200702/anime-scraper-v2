import { createHash } from 'node:crypto'

/**
 * Detector único de imágenes "sin imagen" de los proveedores.
 *
 * Una sola fuente de verdad para TS (`isProviderPlaceholderUrl`) y SQL
 * (`PLACEHOLDER_URL_PATTERNS` se usan con `~*` en el script de limpieza).
 * Los patrones usan solo sintaxis común a JS y a las ARE de PostgreSQL.
 * Ver `docs/IMAGE-PLACEHOLDERS.md`.
 */

/** Cola opcional de una URL: query o fragmento (se ignora al comparar). */
const TAIL = '([?#].*)?$'

/**
 * Patrones (insensibles a mayúsculas) sobre la URL completa. Host + ruta; la
 * query no cuenta.
 */
export const PLACEHOLDER_URL_PATTERNS: readonly string[] = [
  // MAL: interrogante de personajes/personas sin foto (con o sin `?s=`).
  `^https?://[^/]*myanimelist[^/]*/([^?#]*/)?images/questionmark_[^/?#]*\\.gif${TAIL}`,
  // MAL: variantes antiguas (no guardadas hoy, se bloquean igual).
  `^https?://[^/]*myanimelist[^/]*/([^?#]*/)?images/(qm_50|na|na_series)\\.gif${TAIL}`,
  // MAL: logo del sitio que sale como `og:image` de personas sin foto.
  '^https?://[^/]*myanimelist[^/]*/([^?#]*/)?img/sp/icon/',
  // AniList: `default.jpg|png` bajo anilistcdn (portadas, personajes, staff).
  `^https?://[^/]*anilist\\.co/([^?#]*/)?anilistcdn/([^?#]*/)?default\\.(jpg|png)${TAIL}`,
  // TheTVDB: series icons (`banners/series/<id>/icons/<n>.jpg`, a face/avatar
  // thumbnail) that ani.zip lists as clearlogo. Real clearlogos live under
  // `banners/v4/series/<id>/clearlogo/`.
  `^https?://[^/]*thetvdb\\.com/([^?#]*/)?icons/[^?#]*${TAIL}`,
]

const COMPILED = PLACEHOLDER_URL_PATTERNS.map((p) => new RegExp(p, 'i'))

/** ¿La URL es el placeholder de un proveedor (no una imagen real)? */
export const isProviderPlaceholderUrl = (
  url: string | null | undefined
): boolean => {
  if (!url) return false
  return COMPILED.some((re) => re.test(url))
}

/**
 * SHA-256 (hex) de los placeholders conocidos. Sirve para los proveedores
 * cuya URL no delata el placeholder (Kitsu) y como segunda red de seguridad.
 */
export const PROVIDER_PLACEHOLDER_SHA256: ReadonlyMap<string, string> = new Map(
  [
    [
      'fa112e82f914a56853c783e11fc57d894408811b5c4b68414c68fd9f6d33583a',
      'mal questionmark_23.gif (23x32)',
    ],
    [
      '15ac52b5246265196622fa8f83e8d5a4c5d14dd5c5bbfc8cf9332a8427181eb9',
      'mal apple-touch-icon-256.png (site logo)',
    ],
    [
      '6b5e14881d6c9d5b4372226220acdc2f906ed5f43809c8985d79ea18c96f44fc',
      'anilist anime cover default.jpg',
    ],
    [
      '5f55501648849b1ac9af33c79a95d2f67aad20a0fbb4a59ae9f672788f6aee7a',
      'kitsu poster placeholder original (225x335, 30953 bytes)',
    ],
    [
      '62db54869b3315d6052efca1ae05ef72fc37164b88f2429f7cdc03359f4d10f3',
      'kitsu poster placeholder small',
    ],
    [
      '6023a720304230f97f6e779a63904ff406f1b9d3e345ff94dd8a6265e6226dae',
      'kitsu poster placeholder medium',
    ],
    [
      '6e6ccf1f574fa21970a82c359d7c562e4d3798a8d585b8e40b4f60554d3fdb3e',
      'kitsu poster placeholder large',
    ],
  ]
)

/** ¿Los bytes descargados son un placeholder conocido? */
export const isProviderPlaceholderBytes = (bytes: Uint8Array): boolean =>
  PROVIDER_PLACEHOLDER_SHA256.has(
    createHash('sha256').update(bytes).digest('hex')
  )

/** URL y/o bytes: placeholder si cualquiera de los dos lo delata. */
export const isProviderPlaceholder = (
  url: string | null | undefined,
  bytes?: Uint8Array
): boolean =>
  isProviderPlaceholderUrl(url) ||
  (bytes ? isProviderPlaceholderBytes(bytes) : false)

/** Imagen utilizable: hay URL y no es un placeholder. */
export const isRealImageUrl = (url: string | null | undefined): url is string =>
  Boolean(url) && !isProviderPlaceholderUrl(url)
