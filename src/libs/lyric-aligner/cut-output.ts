import { translateIndices } from './translate/cut.js'
/**
 * @module lyric-aligner/cut-output
 * Output lines of a cut: translations mapped by `sourceIndex`. Romaji is
 * left to the web app, which derives it on read.
 */
import type { SongTranslator } from './translate/gemini-translate.js'
import type {
  AlignedLine,
  LyricsRecord,
  OutputLine,
  Translator,
} from './types.js'

export interface BuildOutputInput {
  lines: AlignedLine[]
  lang: string
  targets: string[]
  lyrics: LyricsRecord
  texts: string[]
  times: number[]
  translator: Translator | null
  /** Whole-song translator tried first (Gemini). */
  song?: SongTranslator | null
  warn?: (message: string) => void
}

/** Aligned lines to the `LyricCutLine` JSON (optional fields omitted). */
export async function buildOutput(
  input: BuildOutputInput
): Promise<OutputLine[]> {
  const { lines, lang, targets, lyrics, texts, times, translator } = input
  let translations: Awaited<ReturnType<typeof translateIndices>> = {}
  if (translator || input.song) {
    try {
      translations = await translateIndices(
        lines.map((line) => line.sourceIndex),
        texts,
        times,
        lyrics,
        lang,
        targets,
        translator,
        {
          song: input.song,
          info: { title: lyrics.title },
          warn: input.warn,
        }
      ) // prettier-ignore
    } catch (error) {
      input.warn?.(`translation failed: ${(error as Error).message}`)
    }
  }
  return lines.map((line) => {
    const out: OutputLine = { timeMs: line.timeMs, text: line.text }
    if (line.endMs !== undefined) out.endMs = line.endMs
    out.sourceIndex = line.sourceIndex
    if (line.confidence !== undefined) out.confidence = line.confidence
    const pick = (key: string) => translations[key]?.get(line.sourceIndex)
    const es = pick('es')
    const en = pick('en')
    const translation = pick('translation')
    if (es) out.es = es
    if (en) out.en = en
    if (translation) out.translation = translation
    if (line.words) out.words = line.words
    return out
  })
}
