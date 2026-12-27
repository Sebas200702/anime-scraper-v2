import type {
  FactField,
  FactKind,
  RawFacts,
} from '../../types/wikidataFacts.js'
import {
  formatBirthday,
  formatEstablished,
  readDate,
  toTimestamp,
} from './dates.js'
import { mapBloodType, mapWikidataGender, toCentimetres } from './values.js'

export type FieldValue =
  | { value: string | number }
  | { ambiguous: true }
  | { unusable: string }

/** One value, several distinct ones, or nothing the column can take. */
const single = <T>(
  raw: Iterable<T>,
  map: (value: T) => string | number | null,
  reason: string
): FieldValue | undefined => {
  const all = [...raw]
  if (all.length === 0) return undefined
  const mapped = new Set(all.map(map))
  if (mapped.size > 1) return { ambiguous: true }
  const [value] = mapped
  return value === null || value === undefined
    ? { unusable: reason }
    : { value }
}

type Reader = (facts: RawFacts) => FieldValue | undefined

const gender: Reader = (f) =>
  single(f.genders, mapWikidataGender, 'unmapped_gender')

const birthDate: Reader = (f) =>
  single(
    f.births.values(),
    (claim) => toTimestamp(readDate(claim)),
    'imprecise_date'
  )

export const FIELDS: Record<FactKind, Partial<Record<FactField, Reader>>> = {
  staff: {
    gender,
    date_of_birth: birthDate,
    birthday: (f) =>
      single(
        f.births.values(),
        (claim) => formatBirthday(readDate(claim)),
        'imprecise_date'
      ),
  },
  character: {
    gender,
    date_of_birth: birthDate,
    blood_type: (f) => single(f.bloods, mapBloodType, 'unmapped_blood_type'),
    height: (f) =>
      single(
        f.heights.values(),
        (h) => toCentimetres(h.amount, h.unit),
        'unusable_height'
      ),
  },
  producer: {
    established: (f) =>
      single(
        f.inceptions.values(),
        (claim) => formatEstablished(readDate(claim)),
        'imprecise_date'
      ),
  },
}
