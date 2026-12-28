/**
 * Whether a Commons file may be shown as a picture of an artist. All its data
 * is read as data: tags stripped, lengths bounded.
 */
export interface FileInfo {
  mime?: string
  width?: number
  height?: number
  descriptionurl?: string
  extmetadata?: Record<string, { value?: unknown }>
}

export interface Credit {
  license: string
  licenseUrl: string | null
  author: string | null
  filePageUrl: string | null
  /** CC BY and BY-SA: may only be shown with author and licence. */
  needsCredit: boolean
}

export type Verdict = Credit | { skipped: Reason }
export type Reason = 'licence' | 'format' | 'subject' | 'date' | 'shape'

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  nbsp: ' ',
}

const decode = (text: string) =>
  text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (all, name: string) => {
    if (!name.startsWith('#')) return ENTITIES[name] ?? all
    const hex = name[1]?.toLowerCase() === 'x'
    const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10)
    return code <= 0x10ffff ? String.fromCodePoint(code) : ' '
  })

/** Decoded before tags are cut, so an encoded tag is cut too. */
export const plain = (value: unknown, max = 200): string | null =>
  decode(decode(String(value ?? '').slice(0, 5_000)))
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>\p{Cc}\s]+/gu, ' ')
    .trim()
    .slice(0, max) || null

/** https on the hosts a credit may link to, or nothing. */
export const safeUrl = (value: unknown): string | null => {
  const text = String(value ?? '').trim()
  if (text.length > 2_000 || /[\s<>"']/.test(text) || !URL.canParse(text))
    return null
  const url = new URL(text)
  const host = url.hostname.replace(/^www\./, '')
  if (url.username || url.password || url.port) return null
  if (host === 'creativecommons.org' && url.protocol === 'http:')
    return text.replace(/^http:/i, 'https:')
  const known =
    host === 'creativecommons.org' || url.hostname === 'commons.wikimedia.org'
  return known && url.protocol === 'https:' ? text : null
}

const OPEN = /^(public domain|cc0( 1\.0)?)$/i
const BY = /^cc[ -]by([ -]sa)?[ -]\d(\.\d)?( [a-z]{2,3})?$/i

const NOT_THEM =
  /\b(logos?|wordmark|signatures?|autographs?|graves?|gravestones?|headstones?|tombs?|statues?|busts?|monuments?|memorials?|plaques?|murals?|graffiti|wax|posters?|album covers?|cover art|walk of fame|handprints?|buildings?|maps?)\b/i

export interface Years {
  born: number | null
  died: number | null
  began: number | null
}

/** A date before they were, or after they died, is of something else. */
const wrongDate = (date: string | null, { born, died, began }: Years) => {
  const year = Number(/\b(1[89]\d\d|20\d\d)\b/.exec(date ?? '')?.[1])
  if (!year) return false
  if (born && year < born) return true
  if (died && year > died) return true
  return !born && !!began && year < began - 1
}

const metaOf = (info: FileInfo) => (key: string, max?: number) =>
  plain(info.extmetadata?.[key]?.value, max)

/** The credit of a free file; `null` when its licence is not free. */
export const creditOf = (info: FileInfo): Credit | null => {
  const meta = metaOf(info)
  const license = meta('LicenseShortName', 40) ?? ''
  const needsCredit = BY.test(license)
  if (!needsCredit && !OPEN.test(license)) return null
  const licenseUrl = safeUrl(info.extmetadata?.LicenseUrl?.value)
  // CC BY and BY-SA must link their licence.
  if (needsCredit && !licenseUrl) return null
  return {
    license,
    licenseUrl,
    // Commons writes "Unknown author" twice, once for screen readers.
    author:
      (meta('Artist') ?? meta('Credit'))?.replace(/^(.{3,}) \1$/, '$1') ?? null,
    filePageUrl: safeUrl(info.descriptionurl),
    needsCredit,
  }
}

export const judge = (name: string, info: FileInfo, years: Years): Verdict => {
  const meta = metaOf(info)
  if (
    !/\.(jpe?g|png|webp)$/i.test(name) ||
    !/^image\/(jpeg|png|webp)$/.test(info.mime ?? '')
  )
    return { skipped: 'format' }
  const credit = creditOf(info)
  if (!credit) return { skipped: 'licence' }
  const about = [name, meta('ObjectName'), meta('Categories', 2_000)].join(
    ' | '
  )
  if (NOT_THEM.test(about.replace(/_/g, ' '))) return { skipped: 'subject' }
  if (wrongDate(meta('DateTimeOriginal'), years)) return { skipped: 'date' }
  const { width = 0, height = 0 } = info
  // Too small to show, or a banner a portrait frame would cut to nothing.
  if (Math.min(width, height) < 200 || width / height > 2.2)
    return { skipped: 'shape' }
  return credit
}
