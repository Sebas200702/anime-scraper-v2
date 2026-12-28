/**
 * Occupations of music, voice or performance. The Wikidata answers are cached
 * without any other; a sensitive one only leaves a mark that bars the links.
 */
import { isSensitiveFact } from '../entity-facts/sensitive.js'
import type { SparqlJson } from '../images/wikidata/sparql.js'
import type { JsonStore } from '../images/wikidata/state.js'

const RELATED =
  /sing|vocal|music|compos|lyricist|songwriter|arranger|record(?:ing)? (?:producer|artist)|(?:audio|sound) engineer|guitar|bassist|drummer|pianist|keyboard|violin|cell|harpist|flaut|saxophon|trumpet|percussion|organist|instrumental|conductor|disc jockey|\bDJ\b|rapper|\bidol\b|voice|seiy|actor|actress|perform|tarento|dancer|entertainer|narrator|soprano|tenor|baritone|choir|\bband\b/i

export const isMusicOccupation = (value: string): boolean =>
  RELATED.test(value) && !isSensitiveFact('occupation', value)

type Row = NonNullable<NonNullable<SparqlJson['results']>['bindings']>[number]

const cleanRow = (row: Row): Row[] => {
  const prop = row.prop?.value
  const value = row.value?.value ?? ''
  if (prop !== 'occupation')
    return isSensitiveFact(prop ?? '', value) ? [] : [row]
  if (isSensitiveFact('occupation', value))
    return [
      {
        ...row,
        prop: { ...row.prop, value: 'nolinks' },
        value: { ...row.value, value: 'yes' },
      } as Row,
    ]
  return RELATED.test(value) ? [row] : []
}

export const cleanAnswer = (json: SparqlJson): SparqlJson =>
  Array.isArray(json.results?.bindings)
    ? {
        ...json,
        results: {
          ...json.results,
          bindings: json.results.bindings.flatMap(cleanRow),
        },
      }
    : json

/** A store that never holds, nor gives back, an unfiltered answer. */
export const cleanStore = (store: JsonStore): JsonStore => ({
  get: async <T>(key: string) => {
    const hit = await store.get<SparqlJson>(key)
    return (hit && cleanAnswer(hit)) as T | undefined
  },
  set: (key, value) => store.set(key, cleanAnswer(value as SparqlJson)),
})
