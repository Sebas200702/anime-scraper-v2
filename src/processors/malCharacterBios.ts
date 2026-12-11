import { apiBiographyToText } from '../libs/mal/aboutText.js'
import type { MalCharacterBiosRaw } from '../services/malCharacterBios.js'
import type { ScrapingTask } from '../types/index.js'

export interface MalCharacterBio {
  characterId: number
  about: string
}

/** Biografías limpias; sin texto no hay fila (el repositorio solo rellena). */
export const processMalCharacterBios = (
  raw: MalCharacterBiosRaw,
  _task: ScrapingTask
): MalCharacterBio[] =>
  raw.nodes.flatMap((node) => {
    const about = apiBiographyToText(node.biography)
    return about ? [{ characterId: node.id, about }] : []
  })
