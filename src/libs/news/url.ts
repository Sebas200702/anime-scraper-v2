/** Normalización de URLs y la regla "solo el host de la propia fuente". */

const TRACKING =
  /^(utm_\w+|fbclid|gclid|dclid|msclkid|yclid|igshid|mc_cid|mc_eid|_location|ref|ref_src|source|cmpid)$/i

const bare = (host: string) => host.toLowerCase().replace(/^www\./, '')

export const normalizeUrl = (raw: string): string | null => {
  try {
    const url = new URL(raw.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username || url.password) return null
    url.protocol = 'https:'
    url.hash = ''
    for (const key of [...url.searchParams.keys()])
      if (TRACKING.test(key)) url.searchParams.delete(key)
    return url.toString()
  } catch {
    return null
  }
}

export const onHost = (url: string, sourceUrl: string): boolean => {
  try {
    const a = new URL(url)
    const b = new URL(sourceUrl)
    if (a.username || a.password) return false
    return (
      (a.protocol === 'https:' || a.protocol === 'http:') &&
      a.port === b.port &&
      bare(a.hostname) === bare(b.hostname)
    )
  } catch {
    return false
  }
}

/** An HTTPS source is never read over plain HTTP. */
export const isDowngrade = (sourceUrl: string, url: string): boolean =>
  new URL(sourceUrl).protocol === 'https:' && new URL(url).protocol !== 'https:'
