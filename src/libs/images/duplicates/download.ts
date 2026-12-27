/** Image downloads: one queue per host, fixed spacing, stop on 429. */
export const USER_AGENT = 'anime-image-backfill/1.0'
const MAX_BYTES = 15_000_000
const MAX_429 = 3

/** Milliseconds between request starts, per host. */
export const HOST_SPACING_MS: Record<string, number> = {
  'cdn.myanimelist.net': 200,
  's4.anilist.co': 200,
  'media.kitsu.app': 200,
  'cdn.anidb.net': 2000,
  'commons.wikimedia.org': 2000,
}

export interface FetcherDeps {
  fetch: typeof fetch
  now: () => number
  sleep: (ms: number) => Promise<void>
  spacingMs: (host: string) => number
}

export class HostStopped extends Error {}

export const createFetcher = (deps: FetcherDeps) => {
  const next = new Map<string, number>()
  const stopped = new Set<string>()

  const turn = async (host: string) => {
    const at = Math.max(deps.now(), next.get(host) ?? 0)
    next.set(host, at + deps.spacingMs(host))
    if (at > deps.now()) await deps.sleep(at - deps.now())
  }

  return async (url: string): Promise<Uint8Array> => {
    const { host } = new URL(url)
    for (let attempt = 1; ; attempt++) {
      if (stopped.has(host)) throw new HostStopped(`${host} stopped after 429`)
      await turn(host)
      const res = await deps.fetch(url, {
        headers: { 'user-agent': USER_AGENT },
        signal: AbortSignal.timeout(30_000),
      })
      if (res.status === 429) {
        const wait = Number(res.headers.get('retry-after')) || 60
        if (attempt >= MAX_429 || wait > 300) {
          stopped.add(host)
          throw new HostStopped(`${host} answered 429`)
        }
        await deps.sleep(wait * 1000)
        continue
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const bytes = new Uint8Array(await res.arrayBuffer())
      if (bytes.length > MAX_BYTES) throw new Error('image too large')
      return bytes
    }
  }
}
