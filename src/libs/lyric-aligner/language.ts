/**
 * @module lyric-aligner/language
 * Language of a set of lyric lines (pure heuristics, no network): dominant
 * script, plus romaji / English / Spanish for Latin text.
 */

export type LyricLang = 'ja' | 'ko' | 'en' | 'es' | 'ja-romaji'

const SYLLABLE =
  '(?:(?:ky|gy|sh|ch|ts|ny|hy|by|py|my|ry|[kgsztdnhbpmrwyjf])?[aiueo])'
const ROMAJI_WORD = new RegExp(
  `^(?:(?:kk|ss|tt|pp)?${SYLLABLE}|n(?![aiueoy]))+$`
)
const ENGLISH_WORDS = new Set(
  'the and you your is are it in of that with my we be have this for but not what all when will can just like love there from they was were one how time life heart never every'.split(
    ' '
  )
)
const SPANISH_WORDS = new Set(
  'el la los las que de y en un una por con mi tu te se es lo del al para como pero más me si ya yo cuando está son sin sus mis'.split(
    ' '
  )
)

const words = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z']+/)
    .filter(Boolean)

/** Share of `list` found in `set`. */
const share = (list: string[], set: Set<string>) =>
  list.length === 0 ? 0 : list.filter((w) => set.has(w)).length / list.length

/** `true` when Latin-script text is Japanese written in romaji. */
export function isRomaji(lines: string[]): boolean {
  const list = words(lines.join(' '))
  if (list.length < 4) return false
  const matching = list.filter((word) => ROMAJI_WORD.test(word)).length
  return matching / list.length >= 0.8 && share(list, ENGLISH_WORDS) < 0.1
}

/** Dominant script of the lines; romaji counts as Japanese, not English. */
export function detectLanguage(lines: string[]): LyricLang {
  let kana = 0
  let hangul = 0
  let latin = 0
  for (const char of lines.join('')) {
    if (/[぀-ヿ㐀-鿿]/.test(char)) kana++
    else if (/[가-힯ᄀ-ᇿ]/.test(char)) hangul++
    else if (/\p{Script=Latin}/u.test(char)) latin++
  }
  if (hangul > kana && hangul >= latin) return 'ko'
  if (latin > kana * 2 && latin > hangul) {
    if (isRomaji(lines)) return 'ja-romaji'
    const list = words(lines.join(' '))
    const accents = /[ñ¿¡áéíóú]/i.test(lines.join(' '))
    const spanish = share(list, SPANISH_WORDS)
    if (spanish > share(list, ENGLISH_WORDS) && (spanish >= 0.15 || accents))
      return 'es'
    return 'en'
  }
  return 'ja'
}
