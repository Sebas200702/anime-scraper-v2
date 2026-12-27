/** The column values an item gives each kind of entity. */
import type {
  Claim,
  ExtraEntity,
  ExtraField,
  ExtraKind,
  ItemClaims,
} from '../../../types/wikidataExtras.js'
import { formatBirthday, readDate } from '../dates.js'
import { mapBloodType, toCentimetres } from '../values.js'
import { websitesOf } from './links.js'

export type Value =
  | { value: string | number }
  | { ambiguous: true }
  | { unusable: string }

export type Values = Partial<Record<ExtraField, Value>>

/** Heights outside this are not a person's. */
const HUMAN_CM = [100, 250] as const

const single = (
  claims: Claim[],
  map: (claim: Claim) => string | number | null,
  reason: string
): Value | undefined => {
  if (claims.length === 0) return undefined
  const mapped = new Set(claims.map(map))
  if (mapped.size > 1) return { ambiguous: true }
  const [value] = mapped
  return value === null || value === undefined
    ? { unusable: reason }
    : { value }
}

const list = (claims: ItemClaims, prop: string): Claim[] => [
  ...(claims.get(prop)?.values() ?? []),
]

const code = (claims: Claim[]) =>
  single(
    claims,
    (c) => (/^[A-Z]{2}$/.test(c.value) ? c.value : null),
    'unmapped_country'
  )

const date = (claim: Claim) =>
  readDate({ time: claim.value, precision: claim.precision ?? 0 })

const staffValues = (claims: ItemClaims): Values => ({
  birthplace: single(
    // One place in two countries (a dispute) keeps the place alone.
    list(claims, 'birthplace'),
    ({ value, extra }) =>
      extra && extra !== value ? `${value}, ${extra}` : value,
    'unusable_place'
  ),
  blood_type: single(
    list(claims, 'blood'),
    (c) => mapBloodType(c.value),
    'unmapped_blood_type'
  ),
  height: single(
    list(claims, 'height'),
    (c) => {
      const cm = toCentimetres(c.value, c.extra ?? '')
      return cm && cm >= HUMAN_CM[0] && cm <= HUMAN_CM[1] ? cm : null
    },
    'unusable_height'
  ),
})

const producerValues = (claims: ItemClaims): Values => {
  const sites = websitesOf(list(claims, 'website').map((c) => c.value))
  return {
    website:
      sites.length > 1
        ? { ambiguous: true }
        : sites[0]
          ? { value: sites[0] }
          : undefined,
    country: code(list(claims, 'country')),
  }
}

/** `person` for a human, `group` for an ensemble, nothing for the rest. */
const kindOf = (claims: ItemClaims): Value | undefined => {
  const classes = list(claims, 'class')
  if (classes.length === 0) return undefined
  const person = classes.some((c) => c.value.endsWith('/Q5'))
  const group = classes.some((c) => c.extra === 'group')
  if (person && group) return { ambiguous: true }
  if (!person && !group) return { unusable: 'unmapped_kind' }
  return { value: person ? 'person' : 'group' }
}

const artistValues = (claims: ItemClaims, entity: ExtraEntity): Values => {
  const found = kindOf(claims)
  const kind =
    entity.current.kind ?? (found && 'value' in found ? found.value : null)
  const out: Values = { kind: found }
  if (kind === 'person') {
    out.country = code(list(claims, 'citizenship'))
    const birthday = single(
      list(claims, 'birth'),
      (c) => formatBirthday(date(c)),
      'imprecise_date'
    )
    const stored = entity.storedBirthday?.trim()
    const agrees =
      !stored ||
      !birthday ||
      !('value' in birthday) ||
      stored.startsWith(String(birthday.value)) ||
      String(birthday.value).startsWith(stored)
    out.birthday = agrees ? birthday : { unusable: 'conflict' }
  }
  if (kind === 'group') {
    out.country = code(list(claims, 'origin'))
    const formed = single(
      list(claims, 'formed'),
      (c) => {
        const d = date(c)
        if (!d) return null
        const at = { year: d.precision === 9, month: d.precision === 10 }
        const month = at.year ? 1 : d.month
        const day = at.year || at.month ? 1 : d.day
        const iso = formatBirthday({ year: d.year, month, day, precision: 11 })
        const precision = at.year ? 'year' : at.month ? 'month' : 'day'
        return `${iso}|${precision}`
      },
      'imprecise_date'
    )
    if (formed && 'value' in formed) {
      const [day, precision] = String(formed.value).split('|') as [
        string,
        string,
      ]
      out.formed_date = { value: day }
      out.formed_precision = { value: precision }
    } else out.formed_date = formed
  }
  return out
}

export const valuesOf = (
  kind: ExtraKind,
  claims: ItemClaims,
  entity: ExtraEntity
): Values => {
  if (kind === 'staff') return staffValues(claims)
  if (kind === 'producer') return producerValues(claims)
  return artistValues(claims, entity)
}
