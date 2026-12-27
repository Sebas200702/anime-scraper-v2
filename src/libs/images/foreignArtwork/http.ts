/** JSON GET with an in-flight cap, backoff on 429/5xx and a refusal stop. */
const REFUSAL_LIMIT = 10

export const createClient = (
  name: string,
  concurrency: number,
  headers: () => Promise<Record<string, string>>
) => {
  let active = 0
  let refusals = 0
  const waiting: (() => void)[] = []
  const acquire = async () => {
    while (active >= concurrency)
      await new Promise<void>((resolve) => waiting.push(resolve))
    active++
  }
  const release = () => {
    active--
    waiting.shift()?.()
  }
  const attempt = async <T>(url: string, tries: number): Promise<T | null> => {
    if (refusals >= REFUSAL_LIMIT)
      throw new Error(`${name} keeps refusing requests; stopping`)
    let status: number | string
    try {
      const res = await fetch(url, {
        headers: await headers(),
        signal: AbortSignal.timeout(30_000),
      })
      if (res.ok) {
        refusals = 0
        return (await res.json()) as T
      }
      // TVDB answers 400 for some ids that do not exist.
      if (res.status === 404 || res.status === 400) return null
      status = res.status
      if (status === 401 || status === 403 || status === 429) refusals++
    } catch (error) {
      status = error instanceof Error ? error.name : 'network'
    }
    if (tries >= 5) throw new Error(`${name} request failed: ${status}`)
    await new Promise((resolve) => setTimeout(resolve, 2000 * 2 ** tries))
    return attempt<T>(url, tries + 1)
  }
  /** `null` when the provider has no such title. Errors never carry the URL. */
  return async <T>(url: string): Promise<T | null> => {
    await acquire()
    try {
      return await attempt<T>(url, 0)
    } finally {
      release()
    }
  }
}
