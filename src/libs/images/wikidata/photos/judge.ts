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
  filePageUrl: string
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

export const plain = (value: unknown, max = 200): string | null =>
  String(value ?? '')
    .slice(0, 5_000)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ENTITIES[e]!)
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim()
    .slice(0, max) || null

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
  const url = meta('LicenseUrl', 300)
  return {
    license,
    licenseUrl: url?.startsWith('http') ? url : null,
    // Commons writes "Unknown author" twice, once for screen readers.
    author:
      (meta('Artist') ?? meta('Credit'))?.replace(/^(.{3,}) \1$/, '$1') ?? null,
    filePageUrl: info.descriptionurl ?? '',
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
