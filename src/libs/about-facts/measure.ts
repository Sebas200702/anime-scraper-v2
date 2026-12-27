/** Heights (cm) and weights (kg): metric wins, imperial only without it. */
import type { Outcome } from '../../types/aboutFacts.js'
import { vague } from './values.js'

type Kind = 'height' | 'weight'

interface Quantity {
  amount: number
  metric: boolean
  length: number
}

/** `1,000` is a thousand; `1,70` and `4,5` are decimals. */
const num = (text: string): number =>
  Number(
    /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)
      ? text.replaceAll(',', '')
      : text.replace(',', '.')
  )

const N = '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d{1,9}(?:[.,]\\d{1,3})?)'

/** Unit pattern, factor to cm / kg, metric. */
const UNITS: Record<Kind, [string, number, boolean][]> = {
  height: [
    ['(?:cms?|centimet(?:er|re)s?|㎝)', 1, true],
    ['(?:mm)', 0.1, true],
    ['(?:m|met(?:er|re)s?)', 100, true],
    ['(?:ft|feet|foot)', 30.48, false],
    ['(?:in|inch|inches)', 2.54, false],
  ],
  weight: [
    ['(?:kgs?|kilograms?|kilos?)', 1, true],
    ['(?:t|tons?|tonnes?)', 1000, true],
    ['(?:g|grs|grams?)', 0.001, true],
    ['(?:lbs?\\.?|ibs|pounds?)', 0.45359237, false],
  ],
}

const patterns = (kind: Kind) =>
  UNITS[kind].map(([unit, factor, metric]) => ({
    re: new RegExp(`^${N} {0,2}${unit}(?![A-Za-z])`, 'i'),
    factor,
    metric,
  }))

const PATTERNS = { height: patterns('height'), weight: patterns('weight') }

/** `5'9"`, `5' 2 1/2"`, `5 feet, 2 inches`, `99lb 3oz`. */
const COMPOUND: Record<Kind, [RegExp, number, number]> = {
  height: [
    /^(\d{1,2}) ?(?:'|ft\.?|feet|foot),? ?(\d{1,2}(?:\.\d)?)?(?:(½| 1\/2))? ?(?:"|in(?:ches|ch)?(?![A-Za-z]))?/i,
    30.48,
    2.54,
  ],
  weight: [/^(\d{1,4}) ?lbs? (\d{1,2}) ?oz/i, 0.45359237, 0.02834952],
}

const quantity = (kind: Kind, text: string): Quantity | null => {
  const compound = COMPOUND[kind]
  const both = compound[0].exec(text)
  // `ft` alone (`5.6 ft`) is a plain unit; a compound needs feet first.
  if (both) {
    const half = both[3] ? 0.5 : 0
    return {
      amount:
        Number(both[1]) * compound[1] +
        (Number(both[2] ?? 0) + half) * compound[2],
      metric: false,
      length: both[0].length,
    }
  }
  for (const { re, factor, metric } of PATTERNS[kind]) {
    const match = re.exec(text)
    if (match)
      return {
        amount: num(match[1] as string) * factor,
        metric,
        length: match[0].length,
      }
  }
  return null
}

const SEPARATOR =
  /^ {0,3}(?:[/,;(] {0,3}|(?=\d))(?:(?:roughly|approx\.?|about|or) )?/i

/** Every quantity of the value, or null when other text is left. */
const quantities = (kind: Kind, text: string): Quantity[] | null => {
  const found: Quantity[] = []
  let rest = text
  while (found.length < 6) {
    const next = quantity(kind, rest)
    if (!next) return null
    found.push(next)
    rest = rest.slice(next.length).replace(/^(?: ?ft(?![a-z]))?[).]{0,2}/, '')
    if (rest.trim() === '') return found
    const separator = SEPARATOR.exec(rest)
    if (!separator) return null
    rest = rest.slice(separator[0].length)
    if (rest === '') return found
  }
  return null
}

const distinct = (all: Quantity[]) =>
  new Set(all.map((q) => Math.round(q.amount))).size

const LIMITS: Record<Kind, [number, number]> = {
  height: [5, 100_000],
  weight: [1, 1_000_000_000],
}

/** `160m` alone is most likely a typo for 160 cm; `20 m` is a giant. */
const isDoubtfulMetres = (text: string): boolean => {
  const whole = /^(\d{3}) {0,2}(?:m|met(?:er|re)s?)[).]{0,2}$/i.exec(text)
  const metres = Number(whole?.[1])
  return metres >= 100 && metres <= 250
}

export const readMeasure = (kind: Kind, raw: string): Outcome => {
  const unsure = vague(raw)
  if (unsure) return unsure
  const text = raw
    .replace(/[’′‘´]/g, "'")
    .replace(/[”″“]|''/g, '"')
    // `(5"2)`: feet written with the inch mark.
    .replace(/\((\d)"(\d{1,2})"?\)/g, `($1'$2")`)
  const all = quantities(kind, text)
  if (!all) {
    if (/\d ?[a-z㎝'"]{0,3} ?[-–~] ?\d/i.test(text)) return { skip: 'range' }
    if (/^[\d.,]+$/.test(text)) return { skip: 'no_unit' }
    const numbers = text.match(new RegExp(`${N} ?(cm|m|kg)(?![a-z])`, 'gi'))
    if (numbers && new Set(numbers).size > 1) return { skip: 'several_values' }
    return { skip: /\(/.test(text) ? 'qualified' : 'unrecognised' }
  }
  const metric = all.filter((q) => q.metric)
  const chosen = metric.length > 0 ? metric : all
  if (distinct(chosen) > 1) return { skip: 'several_values' }
  const amount = (chosen[0] as Quantity).amount
  if (kind === 'height' && isDoubtfulMetres(text))
    return { skip: 'doubtful_unit' }
  const [min, max] = LIMITS[kind]
  if (amount < min || amount > max) return { skip: 'implausible' }
  return { value: Math.round(amount) }
}
