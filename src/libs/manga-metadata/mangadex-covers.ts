import { coverUrl } from '../images/mangadex/parse.js'
import { asArray, asRecord, asText, asVolume } from './json.js'
import { MANGADEX_BASE } from './mangadex.js'
import type { GetJson, VolumeFact } from './types.js'

const COVER_LIMIT = 100
/** 5 × 100 covers: every edition of the longest series. */
const MAX_COVER_PAGES = 5
const SAFE_FILE = /^[\w-]+\.(?:jpe?g|png|gif|webp)$/i
/** Original edition first, then English, then any other locale. */
const LOCALE_RANK: Record<string, number> = { ja: 0, en: 1 }

const rank = (locale: string | undefined) =>
  locale === undefined ? 3 : (LOCALE_RANK[locale] ?? 2)

/**
 * One cover per volume from `/cover?manga[]=` pages: the original (`ja`)
 * edition wins, then English, then any locale. Covers without a numbered
 * volume (the series' main art) and alternate covers (`1.1` next to `1`)
 * are skipped.
 */
export const parseCovers = (
  mangaId: string,
  pages: readonly unknown[]
): VolumeFact[] => {
  const best = new Map<string, { fact: VolumeFact; rank: number }>()
  for (const body of pages) {
    for (const raw of asArray(asRecord(body)?.data)) {
      const attributes = asRecord(asRecord(raw)?.attributes)
      const volume = asVolume(attributes?.volume)
      const file = asText(attributes?.fileName)
      if (!volume || !file || !SAFE_FILE.test(file)) continue
      const locale = asText(attributes?.locale)
      const current = best.get(volume)
      if (current && current.rank <= rank(locale)) continue
      best.set(volume, {
        rank: rank(locale),
        fact: {
          volume,
          coverUrl: coverUrl(mangaId, file),
          ...(locale ? { coverLocale: locale } : {}),
        },
      })
    }
  }
  // `1.1`, `1.2` are alternate covers of volume 1 when volume 1 exists.
  const isVariant = (volume: string) =>
    !Number.isInteger(Number(volume)) &&
    best.has(String(Math.trunc(Number(volume))))
  return [...best.values()]
    .map(({ fact }) => fact)
    .filter((fact) => !isVariant(fact.volume))
    .sort((a, b) => Number(a.volume) - Number(b.volume))
}

export const fetchCovers = async (
  getJson: GetJson,
  mangaId: string
): Promise<VolumeFact[]> => {
  const pages: unknown[] = []
  for (let page = 0; page < MAX_COVER_PAGES; page++) {
    const query = new URLSearchParams({
      limit: String(COVER_LIMIT),
      offset: String(page * COVER_LIMIT),
      'order[volume]': 'asc',
    })
    query.append('manga[]', mangaId)
    const body = await getJson(`${MANGADEX_BASE}/cover?${query}`)
    pages.push(body)
    const total = asRecord(body)?.total
    if (typeof total !== 'number' || (page + 1) * COVER_LIMIT >= total) break
  }
  return parseCovers(mangaId, pages)
}
