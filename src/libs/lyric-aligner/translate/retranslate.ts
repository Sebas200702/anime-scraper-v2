/**
 * @module lyric-aligner/translate/retranslate
 * (Re)translate stored lyrics with Gemini: patches `es`/`en`/`translation`
 * onto existing cut lines by `sourceIndex`, and Nothing else of a line changes.
 */
import type { LyricsRecord, OutputLine } from '../types.js'
import { translateIndices } from './cut.js'
import type { SongInfo, SongTranslator } from './gemini-translate.js'

export interface RetranslateInput {
  texts: string[]
  times: number[]
  lyrics: LyricsRecord
  lang: string
  targets: string[]
  song: SongTranslator
  info?: SongInfo
}

type ByIndex = Awaited<ReturnType<typeof translateIndices>>

/** Translations of every unique source index, or throws when Gemini fails. */
export async function translateSong(
  indices: number[],
  input: RetranslateInput
): Promise<ByIndex> {
  const failures: string[] = []
  const out = await translateIndices(
    indices,
    input.texts,
    input.times,
    input.lyrics,
    input.lang,
    input.targets,
    null,
    { song: input.song, info: input.info, warn: (m) => failures.push(m) }
  ) // prettier-ignore
  const wanted = input.targets.filter((t) => t !== input.lang)
  if (failures[0] && wanted.some((t) => !out[t]?.size))
    throw new Error(failures[0])
  return out
}

/** Cut lines with the new translations patched in (new array). */
export function patchLines(
  lines: OutputLine[],
  translated: ByIndex,
  targets: string[],
  overwrite = true
): { lines: OutputLine[]; changed: number } {
  let changed = 0
  const patched = lines.map((line) => {
    if (line.sourceIndex === undefined) return line
    const next: OutputLine = { ...line }
    for (const target of targets) {
      const text = translated[target]?.get(line.sourceIndex)
      if (!text || (target !== 'es' && target !== 'en')) continue
      if (next[target] === text || (next[target] && !overwrite)) continue
      next[target] = text
      changed++
    }
    const official = translated.translation?.get(line.sourceIndex)
    if (official && (overwrite || !next.translation))
      next.translation = official
    return next
  })
  return { lines: patched, changed }
}
