/**
 * Canonical content format for on-demand reading resolution.
 *
 * `manga.type` stores MAL `media_type` values which mix visual/comic formats
 * (`manga`, `manhwa`, `manhua`, `one_shot`, `doujinshi`, `oel`) with prose
 * formats (`light_novel`, `novel`). Hard-gating providers by content format
 * prevents manga adaptations with the same title from ever being persisted
 * as chapters of a light novel.
 */
export type MangaContentFormat = 'images' | 'text'

export const NOVEL_MEDIA_TYPES: ReadonlySet<string> = new Set([
  'light_novel',
  'novel',
  'web_novel',
])

const normalizeMediaType = (type: string): string =>
  type.trim().toLowerCase().replace(/[\s-]+/g, '_')

export const isNovelMediaType = (type?: string | null): boolean =>
  typeof type === 'string' && NOVEL_MEDIA_TYPES.has(normalizeMediaType(type))

export const contentFormatForMediaType = (
  type?: string | null
): MangaContentFormat => (isNovelMediaType(type) ? 'text' : 'images')

export type MangaMediaKind = 'comic' | 'novel'

export const mediaKindForType = (type?: string | null): MangaMediaKind =>
  isNovelMediaType(type) ? 'novel' : 'comic'
