import * as cheerio from 'cheerio'
import { isProviderPlaceholderUrl } from '../../../shared/imagePlaceholders.js'
import { GALLERY_PATH, type GalleryKind, MAL_ORIGIN } from './constants.js'

const MAL_CDN_HOST = /^https?:\/\/[^/]*myanimelist\.net\//i
const RESIZE_PREFIX = /\/r\/\d+x\d+(?=\/)/
const ANIME_THUMB = /(\/images\/anime\/.*\d)t(\.[a-z0-9]+)$/i
const SIZE_SUFFIX = /(\d)[lmts](\.[a-z0-9]+)$/i

/** Gallery page URL; the `_` slug is accepted by MAL for every id. */
export const galleryUrl = (kind: GalleryKind, id: number): string =>
  `${MAL_ORIGIN}/${kind}/${id}/_/${GALLERY_PATH[kind]}`

/**
 * Normalises a MAL image URL like the other MAL parsers (`fullImage`): drops
 * the `/r/WxH` resize prefix and the `?s=` signature. Anime thumbnails
 * (`123t.jpg`) are upgraded to the large variant (`123l.jpg`) that the main
 * poster already uses. Returns undefined for anything that is not a MAL image.
 */
export const normalizeGalleryUrl = (
  href: string | undefined
): string | undefined => {
  if (!href || !MAL_CDN_HOST.test(href)) return undefined
  const stripped = (href.replace(RESIZE_PREFIX, '').split('?')[0] ?? '').trim()
  if (!stripped) return undefined
  return stripped.replace(ANIME_THUMB, '$1l$2')
}

/**
 * Identity of an image independent of size suffix, signature and resize
 * prefix, used to avoid inserting a picture the entity already has.
 */
export const galleryImageKey = (url: string): string =>
  (url.replace(RESIZE_PREFIX, '').split('?')[0] ?? '')
    .replace(SIZE_SUFFIX, '$1$2')
    .toLowerCase()

export interface ParsedGallery {
  images: string[]
  skippedPlaceholders: number
}

/**
 * Reads the gallery of a MAL `/pics` or `/pictures` page: only the
 * `a.js-picture-gallery` anchors (the page also carries unrelated thumbnails,
 * e.g. the anime a character appears in). Order is page order, duplicates and
 * provider placeholders are dropped.
 */
export const parseGalleryImages = (html: string): ParsedGallery => {
  const $ = cheerio.load(html)
  const seen = new Set<string>()
  const images: string[] = []
  let skippedPlaceholders = 0

  $('a.js-picture-gallery').each((_, el) => {
    const url = normalizeGalleryUrl($(el).attr('href'))
    if (!url) return
    if (isProviderPlaceholderUrl(url)) {
      skippedPlaceholders++
      return
    }
    if (seen.has(url)) return
    seen.add(url)
    images.push(url)
  })

  return { images, skippedPlaceholders }
}
