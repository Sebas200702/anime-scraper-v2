/** Normalización de títulos y artistas para detectar pistas duplicadas. */

const CLOSE = '\\)\\]\\}）】」』'
const OPEN = '\\(\\[\\{（【「『'
/** `feat./ft./featuring` (con o sin corchete) hasta el final del título. */
const FEAT_TAIL = new RegExp(
  `\\s*[${OPEN}]?\\s*(?:feat\\.?|ft\\.?|featuring)(?![\\p{L}\\p{N}])[^${CLOSE}]*[${CLOSE}]?\\s*$`,
  'iu'
)
/** `with …` solo entre corchetes: "Dance with the Devil" no es un invitado. */
const WITH_BRACKET = new RegExp(
  `\\s*[${OPEN}]\\s*with\\s[^${CLOSE}]*[${CLOSE}]?\\s*$`,
  'iu'
)
const ARTIST_CUT = /\s*(?:\bfeat\.?|\bft\.?|\bfeaturing\b|&|,|＆|、)\s*.*$/iu
const NON_ALNUM = /[^\p{L}\p{N}]+/gu

const squash = (text: string): string =>
  text.normalize('NFKC').toLowerCase().replace(NON_ALNUM, '')

/** Clave de título: sin sufijo feat./with y sin signos; conserva CJK/kana. */
export const titleKey = (title: string | null): string => {
  if (!title) return ''
  const stripped = title
    .normalize('NFKC')
    .replace(FEAT_TAIL, '')
    .replace(WITH_BRACKET, '')
  return squash(stripped)
}

/** Claves del artista principal (corta en feat./ft./&/,); vacío si no hay. */
export const artistKeys = (name: string | null): string[] => {
  if (!name) return []
  const key = squash(name.normalize('NFKC').replace(ARTIST_CUT, ''))
  return key ? [key] : []
}

/** Claves únicas de todos los artistas de una pista. */
export const trackArtistKeys = (names: string[]): string[] => [
  ...new Set(names.flatMap((name) => artistKeys(name))),
]
