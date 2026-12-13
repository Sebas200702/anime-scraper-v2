/**
 * @module lyric-aligner/translate/gemini-prompt
 * Prompt and structured-output schema of the Gemini song translation.
 */

export interface SongInfo {
  title?: string | null
  artist?: string | null
  anime?: string | null
}

const NAMES: Record<string, string> = {
  ja: 'Japanese',
  'ja-romaji': 'Japanese written in romaji (Latin letters)',
  ko: 'Korean',
  zh: 'Chinese',
  en: 'English',
  es: 'Spanish',
}

/** English name of a language code (the code itself when unknown). */
export const languageName = (code: string): string => NAMES[code] ?? code

/** JSON schema of `[{i, <target>...}]` (the SDK `responseSchema` shape). */
export function responseSchema(targets: string[]): Record<string, unknown> {
  const properties: Record<string, unknown> = { i: { type: 'INTEGER' } }
  for (const target of targets) properties[target] = { type: 'STRING' }
  return {
    type: 'ARRAY',
    items: {
      type: 'OBJECT',
      properties,
      required: ['i', ...targets],
      propertyOrdering: ['i', ...targets],
    },
  }
}

/** Prompt for `lines` numbered from `first` (1-based). */
export function buildPrompt(
  lines: string[],
  first: number,
  src: string,
  targets: string[],
  info: SongInfo,
  problem?: string
): string {
  const facts = [
    info.title && `Title: ${info.title}`,
    info.artist && `Artist: ${info.artist}`,
    info.anime && `Anime: ${info.anime}`,
    `Source language: ${languageName(src)}`,
  ].filter(Boolean)
  const want = targets.map(languageName).join(' and ')
  const rules = [
    `Translate these song lyrics into ${want}.`,
    'Write natural, poetic-register translations that keep the meaning and the singable feel, not literal machine translation.',
    'Keep the sense of idioms. Keep proper nouns. Translate repeated chorus lines consistently, the same way every time.',
    'Return exactly one entry per numbered line, in the same order: no merging, no splitting, no skipped numbers.',
    "Keep interjections such as 'la la la' or 'ooh' as they are.",
    'Do not add explanations or notes. Do not censor.',
    `Answer with a JSON array [{"i": <line number>, ${targets.map((t) => `"${t}": <text>`).join(', ')}}].`,
  ]
  const retry = problem
    ? [`Your previous answer was rejected: ${problem}. Fix it.`]
    : []
  const numbered = lines.map((line, n) => `${first + n}. ${line}`)
  return [...facts, '', ...rules, ...retry, '', 'Lines:', ...numbered].join(
    '\n'
  )
}
