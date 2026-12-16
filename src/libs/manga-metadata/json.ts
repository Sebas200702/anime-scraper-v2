/** Narrowing helpers for untyped API bodies. */

export const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

export const asArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : []

export const asText = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text === '' ? undefined : text
}

export const asPositiveInt = (value: unknown): number | undefined => {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : undefined
}

/** Sources write unknown dates as `1111-11-11` and the like. */
const MIN_DAY = '1900-01-01'

/** `YYYY-MM-DD` from an ISO date/time string; placeholders → `undefined`. */
export const asDay = (value: unknown): string | undefined => {
  const text = asText(value)
  const match = text ? /^(\d{4}-\d{2}-\d{2})/.exec(text) : null
  const day = match?.[1]
  return day && day >= MIN_DAY ? day : undefined
}

/** Exact decimal volume (`3`, `10.5`); MangaDex `none` and junk → `undefined`. */
export const asVolume = (value: unknown): string | undefined => {
  const text = asText(typeof value === 'number' ? String(value) : value)
  if (!text || !/^\d{1,4}(?:\.\d{1,2})?$/.test(text)) return undefined
  return String(Number(text))
}
