import { parseCharacterAbout } from '../libs/mal/aboutText.js'
import type { ScrapingTask } from '../types/index.js'

export interface MalCharacterPageResult {
  characterId: number
  /** `null` cuando MAL no tiene biografía: no se escribe nada. */
  about: string | null
}

/** Mapea la ficha HTML de un personaje de MAL a su biografía. */
export const processMalCharacterPage = (
  raw: { html: string; characterId: number },
  _task: ScrapingTask
): MalCharacterPageResult => ({
  characterId: raw.characterId,
  about: parseCharacterAbout(raw.html),
})
