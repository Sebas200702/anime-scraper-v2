/**
 * Regla del título más largo (probada sobre titulares reales): enlaza solo lo
 * seguro; lo dudoso queda como candidato.
 */
import type { MalRef, NewsEntityType } from '../../types/news.js'
import { isDerived, isListicle } from './derived.js'
import { type Span, spans } from './spans.js'
import { type CatalogIndex, type Entry, designator, tokens } from './titles.js'

export interface Link extends MalRef {
  confidence: number
  isMain: boolean
}

const KIND_WORD: Record<string, NewsEntityType> = {
  anime: 'anime',
  film: 'anime',
  movie: 'anime',
  season: 'anime',
  temporada: 'anime',
  pelicula: 'anime',
  manga: 'manga',
  webtoon: 'manga',
  novel: 'manga',
  novela: 'manga',
}

/** Qué entrada quiso decir el texto; `null` = no se sabe. */
const pick = (title: string, L: string[], span: Span): Entry | null => {
  const near =
    KIND_WORD[L[span.start + span.size] ?? ''] ??
    KIND_WORD[L[span.start - 1] ?? ''] ??
    KIND_WORD[L[span.start - 2] ?? '']
  const anywhere = new Set(L.flatMap((w) => KIND_WORD[w] ?? []))
  const kinds = new Set(span.entries.map((e) => e.row.type))
  const kind =
    near && kinds.has(near)
      ? near
      : kinds.size === 1
        ? [...kinds][0]
        : anywhere.size === 1
          ? [...anywhere][0]
          : undefined
  if (!kind) return null
  const strong = span.entries.filter(
    (e) => e.row.type === kind && e.via !== 'subtitle'
  )
  const group = strong.length
    ? strong
    : span.entries.filter((e) => e.row.type === kind)
  const wanted = designator(title)
  // El designador solo desempata anime; el manga no tiene temporadas.
  const chosen =
    wanted && kind === 'anime'
      ? group.filter(
          (e) => e.season === wanted || (wanted === '1' && e.season === null)
        )
      : group
  return chosen.length === 1 ? chosen[0]! : null
}

export const matchTitle = (
  title: string,
  index: CatalogIndex
): { links: Link[]; candidates: string[] } => {
  const L = tokens(title).map((t) => t.toLowerCase())
  const links: Link[] = []
  const candidates = new Set<string>()
  const listicle = isListicle(title)
  const wanted = designator(title)
  for (const span of spans(title, index)) {
    const entry = pick(title, L, span)
    // Los adultos ocupan su tramo pero no se enlazan ni se proponen.
    const safe = span.entries.filter((e) => !e.row.isAdult)
    const doubtful =
      listicle ||
      !entry ||
      isDerived(
        title,
        span.key,
        L.slice(0, span.start).join(' '),
        wanted !== null && entry.season === wanted
      )
    if (doubtful || entry.row.isAdult || safe.length < span.entries.length) {
      for (const e of safe
        .sort((a, b) => b.row.members - a.row.members)
        .slice(0, 5))
        candidates.add(`${e.row.type}:${e.row.id}`)
      continue
    }
    if (links.some((l) => l.type === entry.row.type && l.id === entry.row.id))
      continue
    links.push({
      type: entry.row.type,
      id: entry.row.id,
      confidence: span.size === 1 ? 0.75 : 0.9,
      isMain: links.length === 0,
    })
  }
  return { links, candidates: [...candidates].slice(0, 10) }
}
