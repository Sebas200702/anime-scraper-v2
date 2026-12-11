/**
 * Single normalizer for language codes across providers (Miruro truncations,
 * ISO 639-1/-2, BCP-47 tags, English names) into canonical BCP-47.
 *
 * @remarks
 * Canonical set: `es-419` (Latin American Spanish), `es` (Spanish / Castilian),
 * `pt-BR`, `pt` (European), `zh-Hans`, `zh-Hant`; every other language
 * collapses to its bare language subtag. Unknown input returns `null` and the
 * caller drops the track — never an invented code.
 */
import {
  FALLBACK_LABELS,
  ISO639_2_TO_BCP47,
  LANGUAGE_NAMES,
  MIRURO_TRUNCATIONS,
} from './language-tables.js'

export { ISO639_2_TO_BCP47 }

export interface CanonicalLanguage {
  readonly code: string
  readonly label: string
}

const LATAM_REGIONS = new Set([
  '419',
  'MX',
  'AR',
  'CL',
  'CO',
  'PE',
  'VE',
  'UY',
  'EC',
  'BO',
  'PY',
  'CR',
  'PA',
  'GT',
  'HN',
  'SV',
  'NI',
  'DO',
  'CU',
  'PR',
  'US',
])
const HANT_REGIONS = new Set(['TW', 'HK', 'MO'])

const LATAM_LABEL = /latin|latam|lat\b|419|mexic|hispano|americ/i
const EUROPE_LABEL = /europ|espa[ñn]a|spain|castil|castell|\besp\b|\bcast\b/i
const BRAZIL_LABEL = /brazil|brasil|\bbr\b|pt-br|\bpor\b|pob/i
const PORTUGAL_LABEL = /portugal|europ|\bpt-pt\b/i
const POLISH_LABEL = /pol/i
const HANT_LABEL = /tradition|hant|taiwan|cantonese|hong ?kong|繁/i
const MALAY_LABEL = /malay|melayu/i
const ENGLISH_LABEL = /english/i
const FILIPINO_LABEL = /pilipino|filipino|tagalog/i

const displayNames = (locale: string): Intl.DisplayNames | null => {
  try {
    return new Intl.DisplayNames([locale], {
      type: 'language',
      fallback: 'none',
      languageDisplay: 'standard',
    })
  } catch {
    return null
  }
}

/** Base language subtag after CLDR aliasing (`swe` -> `sv`, `iw` -> `he`), or null if malformed. */
const canonicalSubtag = (subtag: string): string | null => {
  try {
    return Intl.getCanonicalLocales(subtag)[0]?.split('-')[0] ?? null
  } catch {
    return null
  }
}

const isKnownBaseLanguage = (language: string): boolean => {
  if (!/^[a-z]{2,3}$/.test(language)) return false
  try {
    return displayNames('en')?.of(language) !== undefined
  } catch {
    return false
  }
}

/** Native label: `Intl.DisplayNames` in the code's own locale, then the fixed map. */
const nativeLabel = (code: string): string => {
  try {
    const label = displayNames(code)?.of(code)
    if (label !== undefined && label !== '' && label !== code) {
      return label.charAt(0).toLocaleUpperCase(code) + label.slice(1)
    }
  } catch {
    // fall through to the fixed map
  }
  return FALLBACK_LABELS[code] ?? code
}

const finish = (code: string): CanonicalLanguage => ({
  code,
  label: nativeLabel(code),
})

const spanish = (label: string): string =>
  LATAM_LABEL.test(label) && !EUROPE_LABEL.test(label) ? 'es-419' : 'es'

const portuguese = (label: string): string | null => {
  if (BRAZIL_LABEL.test(label)) return 'pt-BR'
  if (PORTUGAL_LABEL.test(label)) return 'pt'
  return null
}

/** Resolves the two-letter Miruro codes whose meaning depends on the label. */
const resolveAmbiguous = (
  key: string,
  label: string
): string | null | undefined => {
  if (key === 'po') {
    if (BRAZIL_LABEL.test(label) || PORTUGAL_LABEL.test(label)) {
      return portuguese(label)
    }
    return POLISH_LABEL.test(label) ? 'pl' : null
  }
  if (key === 'sp') return spanish(label)
  // Miruro `sun` sends two-letter prefixes of English names; `ma`/`pi` are
  // not real ISO 639-1 codes for what they carry, so they need their label.
  if (key === 'ma') return MALAY_LABEL.test(label) ? 'ms' : null
  if (key === 'pi') return FILIPINO_LABEL.test(label) ? 'fil' : null
  if (key === 'mi' && ENGLISH_LABEL.test(label)) return 'en'
  return undefined
}

const fromTag = (tag: string, label: string): string | null => {
  const [rawLanguage = '', ...rest] = tag.split(/[-_]/)
  const language = canonicalSubtag(rawLanguage) ?? rawLanguage.toLowerCase()
  const script = rest.find((part) => /^[A-Za-z]{4}$/.test(part))
  const region = rest.find((part) => /^([A-Za-z]{2}|\d{3})$/.test(part))
  const upperRegion = region?.toUpperCase()

  if (language.length === 3) {
    const mapped = ISO639_2_TO_BCP47[language]
    if (mapped !== undefined) return fromTag(mapped, label)
    // Generic fallback: CLDR aliases (`hun` -> `hu`) or a real 3-letter
    // language known to ICU (`fil`); anything else is unrecognised.
    const alias = canonicalSubtag(language)
    if (alias !== null && alias.length === 2) return fromTag(alias, label)
    return isKnownBaseLanguage(language) ? language : null
  }
  if (language === 'zh') {
    const normalizedScript = script?.toLowerCase()
    if (normalizedScript === 'hant') return 'zh-Hant'
    if (normalizedScript === 'hans') return 'zh-Hans'
    if (upperRegion !== undefined && HANT_REGIONS.has(upperRegion)) {
      return 'zh-Hant'
    }
    return HANT_LABEL.test(label) ? 'zh-Hant' : 'zh-Hans'
  }
  if (!isKnownBaseLanguage(language)) return null
  if (language === 'es') {
    if (upperRegion !== undefined) {
      return LATAM_REGIONS.has(upperRegion) ? 'es-419' : 'es'
    }
    return spanish(label)
  }
  if (language === 'pt') {
    if (upperRegion === 'BR') return 'pt-BR'
    return upperRegion === undefined && BRAZIL_LABEL.test(label)
      ? 'pt-BR'
      : 'pt'
  }
  return language
}

/**
 * Normalizes a raw language value, optionally disambiguated by an upstream
 * label, to a canonical code plus its native label.
 *
 * @example
 * canonicalizeLanguage('sp', 'Latino') // { code: 'es-419', label: 'Español (Latinoamérica)' }
 * canonicalizeLanguage('po', 'POL') // { code: 'pl', label: 'Polski' }
 * canonicalizeLanguage('xx') // null
 */
export const canonicalizeLanguage = (
  raw: string,
  label?: string
): CanonicalLanguage | null => {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const key = trimmed.toLowerCase()
  const hint = (label ?? '').trim()

  const ambiguous = resolveAmbiguous(key, hint)
  if (ambiguous !== undefined) {
    return ambiguous === null ? null : finish(ambiguous)
  }

  const truncated = MIRURO_TRUNCATIONS[key]
  if (truncated !== undefined) {
    return finish(
      truncated === 'zh-Hans' && HANT_LABEL.test(hint) ? 'zh-Hant' : truncated
    )
  }

  const named = LANGUAGE_NAMES[key]
  if (named !== undefined) return finish(named)

  if (!/^[a-z]{2,3}([-_][a-z0-9]{2,4})*$/i.test(trimmed)) return null
  const code = fromTag(trimmed, hint)
  return code === null ? null : finish(code)
}
