/** Tramos de un titular que son un título del catálogo (el más largo gana). */
import { type CatalogIndex, type Entry, norm, tokens } from './titles.js'

const words = (list: string) => new Set(list.split(' '))

/** Vocabulario de titulares (EN+ES) y palabras comunes que no bastan solas. */
const STOP = words(
  'anime manga the a an new season part movie film series cast staff video trailer teaser visual key announced reveals announces get gets news release date game games live action episode episodes english dub streaming stage play song theme opening ending novel light final finale official pv art book show special next day year one two first last de la el los las un una y en del con por para que se su al nuevo nueva temporada anuncia pelicula serie estreno regresa fecha capitulo original story world life love king hero girl boy man dead death creator author magazine volume on in of to for at is it be as with from my me i you your we our his her their this that and or not no all more one back home time way night war god school magic black white red blue dragon star heart dream lost last great little big good best out up down over into'
)

const ORDINAL =
  /^(\d+(st|nd|rd|th)?|first|second|third|final|season|part|new|temporada|cour|i{1,3}|iv|v)$/

const MEDIA = words('anime manga film movie season game webtoon temporada')
const VERBS = words('presenta anuncia revela estrena')
const BEFORE = words('anime manga webtoon pelicula serie de')
/** "Naruto Spin-off", "Look Back Live-Action": también hablan de la obra. */
const DERIVED = words('sequel spin remake live prequel')

export interface Span {
  start: number
  size: number
  key: string
  entries: Entry[]
}

/** ¿El n-grama es un título y no una frase cualquiera? */
const plausible = (
  T: string[],
  L: string[],
  span: Span,
  quoted: boolean
): boolean => {
  const { start, size, key, entries } = span
  const parts = key.split(' ')
  if (parts.every((w) => STOP.has(w) || ORDINAL.test(w))) return false
  if (quoted) return true
  const members = Math.max(...entries.map((e) => e.row.members))
  const next = L[start + size] ?? ''
  const prev = L[start - 1] ?? ''
  if (size === 1) {
    if (!/^\p{Lu}/u.test(T[start]!) || members < 10_000) return false
    if (['a', 'an', 'the'].includes(prev)) return false
    return (
      MEDIA.has(next) ||
      (next === 'tv' && L[start + 2] === 'anime') ||
      VERBS.has(next) ||
      DERIVED.has(next) ||
      BEFORE.has(prev)
    )
  }
  if (!T.slice(start, start + size).some((t) => /^[\p{Lu}\p{N}]/u.test(t)))
    return false
  if (size === 2) {
    // Un sinónimo corto solo cuenta si el texto habla de esa obra.
    const context = MEDIA.has(next) || BEFORE.has(prev)
    if (entries.every((e) => e.synonym) && !context) return false
    if (parts.every((w) => STOP.has(w)) && members < 20_000) return false
    return members >= 1000
  }
  return members >= 100 || size >= 4
}

export const spans = (title: string, index: CatalogIndex): Span[] => {
  const T = tokens(title)
  const L = T.map((t) => t.toLowerCase())
  const quotes = [
    ...title.matchAll(/(?:^|\s)['‘"“](.+?)['’"”](?=\s|$|[,.:])/g),
  ].map((m) => norm(m[1]!))
  const used = new Set<number>()
  const out: Span[] = []
  for (let size = Math.min(14, T.length); size > 0; size--) {
    for (let start = 0; start + size <= T.length; start++) {
      const range = Array.from({ length: size }, (_, i) => start + i)
      if (range.some((i) => used.has(i))) continue
      const key = L.slice(start, start + size).join(' ')
      const entries = index.get(key)
      if (!entries) continue
      // Un trozo de un nombre entre comillas no es el nombre.
      if (quotes.some((q) => q !== key && ` ${q} `.includes(` ${key} `)))
        continue
      const span = { start, size, key, entries }
      if (!plausible(T, L, span, quotes.includes(key))) continue
      for (const i of range) used.add(i)
      out.push(span)
    }
  }
  return out.sort((a, b) => a.start - b.start)
}
