/**
 * @module lyric-aligner/translate/repair
 * Find stored cuts whose `es`/`en` are absent or not real translations and
 * repair them with one whole-cut Gemini request. Needs no schema change: the
 * stored lines themselves say what is missing.
 */
import { detectLanguage } from '../language.js'
import type { OutputLine } from '../types.js'
import type { SongInfo, SongTranslator } from './gemini-translate.js'
import { isValidTranslation } from './valid.js'

type Target = 'es' | 'en'

/** What a cut's lines lack: the song language and the targets to ask for. */
export interface RepairNeed {
  lang: string
  targets: Target[]
}

const hasLetters = (line: OutputLine) => /\p{L}/u.test(line.text)

/** Targets with at least one absent or invalid line translation. */
export function repairNeed(
  lines: OutputLine[],
  targets: string[] = ['es', 'en']
): RepairNeed | null {
  const real = lines.filter(hasLetters)
  if (real.length === 0) return null
  const lang = detectLanguage(real.map((line) => line.text))
  const wanted = targets.filter(
    (t): t is Target => (t === 'es' || t === 'en') && t !== lang
  )
  const missing = wanted.filter((target) =>
    real.some(
      (line) => !isValidTranslation(line.text, line[target], target, lang)
    )
  )
  return missing.length > 0 ? { lang, targets: missing } : null
}

/** Cut lines with the valid new translations patched in (new array). */
export function applyRepair(
  lines: OutputLine[],
  lang: string,
  fresh: Record<string, string[]>
): { lines: OutputLine[]; changed: number } {
  let changed = 0
  const patched = lines.map((line, n) => {
    const next: OutputLine = { ...line }
    for (const target of ['es', 'en'] as const) {
      const text = fresh[target]?.[n]
      if (!text || isValidTranslation(line.text, line[target], target, lang))
        continue
      if (!isValidTranslation(line.text, text, target, lang)) continue
      next[target] = text
      changed++
    }
    return next
  })
  return { lines: patched, changed }
}

/** One Gemini request for the whole cut; returns the patched lines. */
export async function repairCut(
  lines: OutputLine[],
  need: RepairNeed,
  song: SongTranslator,
  info: SongInfo = {}
): Promise<{ lines: OutputLine[]; changed: number }> {
  const texts = lines.map((line) => line.text)
  const fresh = await song.translate(texts, need.lang, need.targets, info)
  return applyRepair(lines, need.lang, fresh)
}
