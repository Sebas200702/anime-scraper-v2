export type Route = [match: string | RegExp, respond: () => Response]

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

export const html = (body: string, status = 200): Response =>
  new Response(body, { status, headers: { 'content-type': 'text/html' } })

/** Router-style fake `fetch`; records every request. Unmatched URLs throw. */
export const fakeFetch = (routes: Route[]) => {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    for (const [match, respond] of routes) {
      const hit =
        typeof match === 'string' ? url.includes(match) : match.test(url)
      if (hit) return respond()
    }
    throw new Error(`unrouted fetch ${url}`)
  }) as typeof fetch
  return { fetch: fn, calls }
}
