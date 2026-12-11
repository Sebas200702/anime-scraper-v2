import { parsePeopleAbout } from '../libs/mal/aboutText.js'
import { isRealImageUrl } from '../shared/imagePlaceholders.js'
import type { MalPeopleProcessorResult, ScrapingTask } from '../types/index.js'

/**
 * Extrae el retrato (`og:image`) y la biografía (`about`) de una persona de MAL.
 *
 * Se usa `og:image` (y no la imagen del cuerpo) porque viene con la URL
 * completa: la del HTML lleva el prefijo de reescalado (`/r/225x350/`).
 */
const OG_IMAGE = /<meta\s+property="og:image"\s+content="([^"]+)"/i

export const processMalPeople = (
  raw: { html: string; staffId: number },
  _task: ScrapingTask
): MalPeopleProcessorResult => {
  const match = raw.html.match(OG_IMAGE)
  const src = match?.[1]
  const about = parsePeopleAbout(raw.html)
  const staffMedia =
    src?.startsWith('http') && isRealImageUrl(src)
      ? [{ entityId: raw.staffId, src, mediaType: 'poster' }]
      : []

  // `staffAbout` solo aparece cuando la ficha trae biografía.
  return about
    ? { staffMedia, staffAbout: [{ staffId: raw.staffId, about }] }
    : { staffMedia }
}
