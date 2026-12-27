/** What of a stored X link and of a profile picture is safe to use. */

const LINK =
  /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/@?([A-Za-z0-9_]{1,15})\/?(?:\?.*)?$/i
/** Paths of the site itself, not accounts. */
const RESERVED = new Set(['home', 'i', 'intent', 'search', 'share', 'hashtag'])

export const handleOf = (url: string): string | null => {
  const handle = LINK.exec(url.trim())?.[1]
  return handle && !RESERVED.has(handle.toLowerCase()) ? handle : null
}

const PATH = /^(\/profile_images\/\d+\/[^/]+)_(?:normal|400x400)(\.\w+)?$/

/** The 400x400 variant; null for no, a default or a foreign picture. */
export const pictureUrl = (avatar: unknown): string | null => {
  if (typeof avatar !== 'string' || !URL.canParse(avatar)) return null
  const url = new URL(avatar)
  if (url.protocol !== 'https:' || url.host !== 'pbs.twimg.com') return null
  const found = PATH.exec(url.pathname)
  if (url.username || !found) return null
  return `https://pbs.twimg.com${found[1]}_400x400${found[2] ?? ''}`
}
