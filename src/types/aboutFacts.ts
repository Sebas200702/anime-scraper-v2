/** Types of the facts read from `character.about` (`libs/about-facts`). */

/** Columns this enrichment may fill. */
export type AboutColumn = 'age' | 'height' | 'weight' | 'blood_type'

/** `birthday` is only counted: it is never written. */
export type AboutField = AboutColumn | 'birthday'

export type SkipReason =
  | 'several_values'
  | 'range'
  | 'approximate'
  | 'qualified'
  | 'unknown'
  | 'no_unit'
  | 'doubtful_unit'
  | 'not_abo'
  | 'unrecognised'
  | 'implausible'
  | 'spoiler'
  | 'after_prose'
  | 'empty'

export type Outcome = { value: string | number } | { skip: SkipReason }

/** The outcome and the line of the biography it comes from. */
export type Parsed = Outcome & { line: string }

export type AboutFacts = Partial<Record<AboutField, Parsed>>

export interface AboutRow {
  id: number
  name: string
  about: string
  /** Stored values; null / empty = fillable. */
  current: Record<AboutColumn, string | null>
}

export interface AboutFill {
  id: number
  value: string | number
}

export interface AboutStore {
  /** Characters with a biography and `id > after`, by id. */
  load(after: number, size: number): Promise<AboutRow[]>
  /** Fill-only write; returns how many rows actually changed. */
  fill(field: AboutColumn, rows: AboutFill[]): Promise<number>
}

export interface AboutFieldReport {
  /** Characters with a labelled line for the field. */
  found: number
  /** Written, or that would be written in a dry run. */
  filled: number
  skipped: number
  ambiguous: number
  reasons: Record<string, number>
}

export interface Agreement {
  compared: number
  agreed: number
  percent: number
  disagreements: { id: number; stored: string; parsed: string; line: string }[]
}

export interface AboutSample {
  id: number
  name: string
  field: AboutColumn
  line: string
  value: string | number
}

export interface AboutReport {
  scanned: number
  fields: Partial<Record<AboutColumn, AboutFieldReport>>
  /** Birthday lines: with_year, without_year or a skip reason. */
  birthday: Record<string, number>
  agreement: Partial<Record<AboutColumn, Agreement>>
  /** Examples refused by the plausibility limits. */
  rejected: { id: number; field: AboutField; line: string }[]
  samples: AboutSample[]
}
