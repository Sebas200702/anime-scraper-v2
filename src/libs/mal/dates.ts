/**
 * MAL publica fechas parciales (`2018`, `2018-04`) cuando no conoce el día.
 * Convertirlas siempre al día 1 dejaba `aired_to < aired_from` (p. ej. inicio
 * `2018-04-05` y fin `2018` → 1 de enero). Se resuelven por precisión y borde:
 * el inicio usa el primer día del periodo y el fin, el último.
 */
export type MalDateEdge = 'start' | 'end'

const YEAR = /^(\d{4})$/
const YEAR_MONTH = /^(\d{4})-(\d{2})$/
const FULL_DATE = /^\d{4}-\d{2}-\d{2}/

const pad = (value: number): string => String(value).padStart(2, '0')

/** Último día del mes (`month` 1-12), con años bisiestos. */
const lastDayOfMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate()

/**
 * Devuelve la fecha como `YYYY-MM-DD` (o el valor tal cual si ya es completo).
 * `undefined` si no es una fecha reconocible.
 */
export const normalizeMalDate = (
  value: string | null | undefined,
  edge: MalDateEdge
): string | undefined => {
  if (!value) return undefined
  const text = value.trim()

  const year = YEAR.exec(text)
  if (year) {
    return edge === 'start' ? `${text}-01-01` : `${text}-12-31`
  }

  const yearMonth = YEAR_MONTH.exec(text)
  if (yearMonth) {
    const y = Number(yearMonth[1])
    const m = Number(yearMonth[2])
    if (m < 1 || m > 12) return undefined
    const day = edge === 'start' ? 1 : lastDayOfMonth(y, m)
    return `${yearMonth[1]}-${pad(m)}-${pad(day)}`
  }

  if (FULL_DATE.test(text) && !Number.isNaN(Date.parse(text))) return text
  return undefined
}

/** `Date` (UTC) para la columna `timestamptz`, o `undefined` si no es válida. */
export const parseMalDate = (
  value: string | null | undefined,
  edge: MalDateEdge
): Date | undefined => {
  const normalized = normalizeMalDate(value, edge)
  return normalized ? new Date(normalized) : undefined
}
