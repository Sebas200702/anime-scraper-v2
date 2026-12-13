/**
 * @module lyric-aligner/translate/gemini-validate
 * Checks the structured answer of a Gemini translation request.
 */

/** The answer does not satisfy the contract; the message names the problem. */
export class TranslationInvalid extends Error {}

const FOREIGN_SCRIPT = /[぀-ヿ㐀-鿿가-힯ᄀ-ᇿ]/

/**
 * One text per `sources` line for each target, or throws
 * {@link TranslationInvalid}: same length, every index once, non-empty text
 * for non-empty lines and no source-language script left in a Latin target.
 */
export function parseAnswer(
  text: string | undefined,
  sources: string[],
  first: number,
  targets: string[]
): Record<string, string[]> {
  let rows: unknown
  try {
    rows = JSON.parse(text ?? '')
  } catch {
    throw new TranslationInvalid('the answer is not valid JSON')
  }
  if (!Array.isArray(rows) || rows.length !== sources.length) {
    const got = Array.isArray(rows) ? rows.length : 'not an array'
    throw new TranslationInvalid(
      `expected ${sources.length} entries but got ${got}`
    )
  }
  const byIndex = new Map<number, Record<string, unknown>>()
  for (const row of rows as Record<string, unknown>[]) {
    byIndex.set(Number(row?.i), row ?? {})
  }
  const out: Record<string, string[]> = Object.fromEntries(
    targets.map((target) => [target, [] as string[]])
  )
  sources.forEach((source, n) => {
    const row = byIndex.get(first + n)
    if (!row) throw new TranslationInvalid(`line ${first + n} is missing`)
    for (const target of targets) {
      const value = typeof row[target] === 'string' ? row[target].trim() : ''
      if (source.trim() && !value)
        throw new TranslationInvalid(`line ${first + n} has no ${target}`)
      if (FOREIGN_SCRIPT.test(value) && value !== source.trim())
        throw new TranslationInvalid(
          `line ${first + n} ${target} still contains source-language script`
        )
      out[target]?.push(value)
    }
  })
  return out
}

/** Identical source lines (a repeated chorus) share their first translation. */
export function consistent(sources: string[], texts: string[]): string[] {
  const first = new Map<string, string>()
  return sources.map((source, n) => {
    const norm = source.trim().toLowerCase()
    if (!norm) return texts[n] ?? ''
    if (!first.has(norm)) first.set(norm, texts[n] ?? '')
    return first.get(norm) as string
  })
}
