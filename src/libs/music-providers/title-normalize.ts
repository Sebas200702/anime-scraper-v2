/**
 * Title normalization for preview matching: both sides of a comparison go
 * through the same functions so romanization, width, case, punctuation and
 * "TV size"-style suffixes never decide a match.
 */

const BRACKETED = /\([^)]*\)|\[[^\]]*\]|（[^）]*）|【[^】]*】|<[^>]*>/gu
const FEATURING = /\s*[-–~]?\s*\b(?:feat|ft|featuring)\b\.?.*$/iu
const VERSION_SUFFIX =
  /\s*[-–~]?\s*\b(?:(?:tv|full|short|movie|anime|radio|album|single|original|japanese|english|instrumental|acoustic)(?: |-)?(?:size|ver\.?|version|edit|cut|mix)|remaster(?:ed)?(?: \d{4})?|ver\.?|version)\s*$/iu
const NON_WORD = /[^\p{L}\p{N}]+/gu
const CJK = /[\u3040-\u30ff\u3400-\u9fff]/u

const compact = (value: string): string => value.replaceAll(NON_WORD, '')

/** Lower-cased, NFKC, without brackets, feat. and version noise; no spaces. */
export const cleanTitle = (title: string): string => {
  const base = title.normalize('NFKC').toLowerCase().trim()
  let out = base.replaceAll(BRACKETED, ' ').replace(FEATURING, '')
  for (let i = 0; i < 3; i++) out = out.replace(VERSION_SUFFIX, '')
  const cleaned = compact(out)
  return cleaned === '' ? compact(base) : cleaned
}

/** Original-script title: a CJK bracket suffix, or the whole title if CJK. */
export const nativeTitle = (title: string): string | undefined => {
  const normalized = title.normalize('NFKC').trim()
  const bracket = /[(（]([^()（）]*)[)）]/gu
  for (const match of normalized.matchAll(bracket)) {
    const inner = match[1]?.trim()
    if (inner && CJK.test(inner)) return inner
  }
  const bare = normalized.replaceAll(BRACKETED, '').trim()
  return CJK.test(bare) ? bare : undefined
}

const ROMAJI: Record<string, string> = {}
const add = (kana: string, ...romaji: string[]) => {
  for (const r of romaji) ROMAJI[r] = kana
}
add('あ', 'a')
add('い', 'i')
add('う', 'u')
add('え', 'e')
add('お', 'o')
for (const [c, set] of Object.entries({
  k: 'かきくけこ',
  s: 'さしすせそ',
  t: 'たちつてと',
  n: 'なにぬねの',
  h: 'はひふへほ',
  m: 'まみむめも',
  r: 'らりるれろ',
  g: 'がぎぐげご',
  z: 'ざじずぜぞ',
  d: 'だぢづでど',
  b: 'ばびぶべぼ',
  p: 'ぱぴぷぺぽ',
})) {
  ;[...'aiueo'].forEach((v, i) => add([...set][i] ?? '', c + v))
}
add('や', 'ya')
add('ゆ', 'yu')
add('よ', 'yo')
add('わ', 'wa')
add('を', 'wo')
add('ん', "n'", 'nn')
add('し', 'shi', 'si')
add('ち', 'chi', 'ti')
add('つ', 'tsu', 'tu')
add('ふ', 'fu', 'hu')
add('じ', 'ji', 'zi')
for (const [pre, base] of Object.entries({
  sh: 'し',
  ch: 'ち',
  j: 'じ',
  ky: 'き',
  gy: 'ぎ',
  ny: 'に',
  hy: 'ひ',
  by: 'び',
  py: 'ぴ',
  my: 'み',
  ry: 'り',
})) {
  add(`${base}ゃ`, `${pre}a`)
  add(`${base}ゅ`, `${pre}u`)
  add(`${base}ょ`, `${pre}o`)
}
add('しぇ', 'she')
add('ちぇ', 'che')
add('じぇ', 'je')
add('ふぁ', 'fa')
add('ふぃ', 'fi')
add('ふぇ', 'fe')
add('ふぉ', 'fo')

const MACRONS: Record<string, string> = {
  ā: 'aa',
  ī: 'ii',
  ū: 'uu',
  ē: 'ee',
  ō: 'ou',
}

/** Best-effort Hepburn/Kunrei romaji to hiragana; unknown chars are dropped. */
export const romajiToHiragana = (romaji: string): string => {
  const text = romaji
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll(/[āīūēō]/gu, (m) => MACRONS[m] ?? m)
    .replaceAll(/[^a-z']/gu, '')
  let out = ''
  for (let i = 0; i < text.length; ) {
    const here = text[i] ?? ''
    const next = text[i + 1] ?? ''
    if (here === next && /[kstpcgzdbfhjmrw]/u.test(here)) {
      out += 'っ'
      i += 1
      continue
    }
    if (here === 'n' && !/[aiueoy']/u.test(next)) {
      out += 'ん'
      i += 1
      continue
    }
    let hit = ''
    for (const len of [3, 2, 1]) {
      const kana = ROMAJI[text.slice(i, i + len)]
      if (kana) {
        hit = kana
        i += len
        break
      }
    }
    if (hit === '') i += 1
    out += hit
  }
  return out
}

/** Hiragana-folded comparison key: katakana to hiragana, long marks and o-row long vowels folded. */
export const kanaKey = (value: string): string =>
  value
    .normalize('NFKC')
    .replaceAll(/[\u30a1-\u30f6]/gu, (c) =>
      String.fromCodePoint(c.codePointAt(0)! - 0x60)
    )
    .replaceAll(NON_WORD, '')
    .replaceAll('ー', '')
    .replaceAll(/([おこそとのほもよろをごぞどぼぽょ])う/gu, '$1お')

export const isKanaOnly = (value: string): boolean =>
  /^[\u3040-\u30ffー\s]+$/u.test(value.normalize('NFKC'))
