import { parseCharacterAbout } from '../libs/mal/aboutText.js'
import type { MalCharacterPageRaw } from '../services/malCharacterPage.js'
import type { ScrapingTask } from '../types/index.js'

export interface MalCharacterPageResult {
  characterId: number
  /** `null` cuando MAL no tiene biografía: no se escribe nada. */
  about: string | null
}

/** Mapea la ficha HTML de un personaje de MAL a su biografía. */
export const processMalCharacterPage = (
  raw: MalCharacterPageRaw,
  _task: ScrapingTask
): MalCharacterPageResult | null =>
  raw.skipped
    ? null
    : { characterId: raw.characterId, about: parseCharacterAbout(raw.html) }
