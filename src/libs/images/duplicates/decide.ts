/** Which rows of one entity show a picture another row already shows. */
import type { Fingerprint } from './hash.js'

export interface Thresholds {
  /** Largest Hamming distances still counted as the same picture. */
  phash: number
  dhash: number
  /** Largest mean absolute difference of the colour thumbnails (0-255). */
  colour: number
  /** Largest relative difference of width/height. */
  aspect: number
}

/** Calibrated by eye: see `docs/images/DUPLICATES.md`. */
export const THRESHOLDS: Thresholds = {
  phash: 10,
  dhash: 10,
  colour: 16,
  aspect: 0.045,
}

const hamming = (a: string, b: string) => {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`)
  let n = 0
  for (; x; x &= x - 1n) n++
  return n
}

export const distances = (a: Fingerprint, b: Fingerprint) => {
  const left = Buffer.from(a.rgb, 'base64')
  const right = Buffer.from(b.rgb, 'base64')
  let sum = 0
  for (let i = 0; i < left.length; i++) sum += Math.abs(left[i]! - right[i]!)
  return {
    phash: hamming(a.ph, b.ph),
    dhash: hamming(a.dh, b.dh),
    colour: sum / left.length,
    aspect: Math.abs((a.w * b.h) / (a.h * b.w) - 1),
  }
}

export const isSamePicture = (
  a: Fingerprint,
  b: Fingerprint,
  t: Thresholds = THRESHOLDS
): boolean => {
  const d = distances(a, b)
  return (
    d.phash <= t.phash &&
    d.dhash <= t.dhash &&
    d.colour <= t.colour &&
    d.aspect <= t.aspect
  )
}

export interface MediaRow {
  id: number
  src: string
  priority: number
  duplicateOf: number | null
}

export interface Mark {
  id: number
  keeper: number
}

const byShown = (a: MediaRow, b: MediaRow) =>
  a.priority - b.priority || a.id - b.id

/**
 * Rows of ONE entity and media type. The hero (first by priority) always stays
 * visible; after it, rows already kept, then the largest, then the lowest
 * priority. Every copy is compared with its keeper itself, never chained.
 */
export const planDuplicates = (
  rows: MediaRow[],
  prints: Map<string, Fingerprint>,
  t: Thresholds = THRESHOLDS
): Mark[] => {
  const visible = rows.filter((r) => r.duplicateOf === null).sort(byShown)
  const [hero] = visible
  const kept = new Set(rows.map((r) => r.duplicateOf))
  const size = (r: MediaRow) => {
    const p = prints.get(r.src)
    return p ? p.w * p.h : 0
  }
  const rank = (r: MediaRow) => (r === hero ? 0 : kept.has(r.id) ? 1 : 2)
  const order = [...visible].sort(
    (a, b) => rank(a) - rank(b) || size(b) - size(a) || byShown(a, b)
  )
  const taken = new Set<number>()
  const marks: Mark[] = []
  for (const keeper of order) {
    const own = prints.get(keeper.src)
    if (!own || taken.has(keeper.id)) continue
    taken.add(keeper.id)
    for (const other of order) {
      const theirs = prints.get(other.src)
      if (!theirs || taken.has(other.id) || rank(other) < 2) continue
      if (!isSamePicture(own, theirs, t)) continue
      taken.add(other.id)
      marks.push({ id: other.id, keeper: keeper.id })
    }
  }
  return marks
}
