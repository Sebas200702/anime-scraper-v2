import { isProviderPlaceholderBytes } from '../../../shared/imagePlaceholders.js'

/**
 * Tamaño en bytes del `original.jpg` que Kitsu sirve como "sin póster"
 * (225x335). Un HEAD basta para descartar lo demás sin descargar la imagen.
 */
export const KITSU_PLACEHOLDER_BYTES = 30_953

export type PosterVerdict = 'real' | 'placeholder' | 'unverified'

export interface PlaceholderProbe {
  /** `content-length` de la URL, o `null` si no se pudo leer. */
  head: (url: string) => Promise<number | null>
  /** Bytes de la imagen, o `null` si falló la descarga. */
  bytes: (url: string) => Promise<Uint8Array | null>
}

/**
 * ¿La URL de póster es el placeholder de Kitsu? El placeholder se sirve bajo
 * muchas URLs con los mismos bytes: HEAD + tamaño y, solo si coincide (o el
 * tamaño es desconocido), descarga y SHA-256 contra `PROVIDER_PLACEHOLDER_SHA256`.
 * Si no se puede comprobar, el veredicto es `unverified` (no se guarda).
 */
export const checkPoster = async (
  url: string,
  probe: PlaceholderProbe,
  isPlaceholder: (bytes: Uint8Array) => boolean = isProviderPlaceholderBytes
): Promise<PosterVerdict> => {
  const size = await probe.head(url)
  if (size !== null && size !== KITSU_PLACEHOLDER_BYTES) return 'real'

  const bytes = await probe.bytes(url)
  if (!bytes) return 'unverified'
  return isPlaceholder(bytes) ? 'placeholder' : 'real'
}
