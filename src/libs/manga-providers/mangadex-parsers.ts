import { canonicalizeLanguage } from '../languages/canonical.js'
import { asRecord, asString } from './http.js'
import { FROM_MANGADEX } from './mangadex-languages.js'
import type { RawMangaChapter } from './types.js'

export const allTitles = (attributes: Record<string, unknown>): string[] => {
  const main = Object.values(asRecord(attributes.title) ?? {})
  const alts = Array.isArray(attributes.altTitles) ? attributes.altTitles : []
  const altValues = alts.flatMap((alt) => Object.values(asRecord(alt) ?? {}))
  return [...main, ...altValues].filter(
    (value): value is string => typeof value === 'string'
  )
}

export const pickTitle = (attributes: Record<string, unknown>): string =>
  allTitles(attributes)[0] ?? ''

/** Canonical languages MangaDex lists for a series (may still be external-only). */
export const availableLanguages = (
  attributes: Record<string, unknown>
): string[] => {
  const native = Array.isArray(attributes.availableTranslatedLanguages)
    ? attributes.availableTranslatedLanguages
    : []
  return native.flatMap((code) => {
    const canonical =
      typeof code === 'string' ? FROM_MANGADEX.get(code) : undefined
    return canonical === undefined ? [] : [canonical]
  })
}

export const toRawChapter = (entry: unknown): RawMangaChapter[] => {
  const record = asRecord(entry)
  const id = asString(record?.id)
  const attributes = asRecord(record?.attributes)
  if (id === undefined || attributes === null) return []
  const native = asString(attributes.translatedLanguage)
  const language = native && FROM_MANGADEX.get(native)
  const chapter = asString(attributes.chapter)
  if (!language || chapter === undefined) return []
  if (canonicalizeLanguage(language) === null) return []
  const relationships = Array.isArray(record?.relationships)
    ? record.relationships
    : []
  const group = relationships
    .map((relation) => asRecord(relation))
    .find((relation) => relation?.type === 'scanlation_group')
  const groupName = asString(asRecord(group?.attributes)?.name)
  const title = asString(attributes.title)
  return [
    {
      language,
      number: chapter,
      ref: id,
      external: asString(attributes.externalUrl) !== undefined,
      ...(title ? { title } : {}),
      ...(typeof attributes.pages === 'number' && attributes.pages > 0
        ? { pageCount: attributes.pages }
        : {}),
      ...(groupName ? { groupName } : {}),
    },
  ]
}
