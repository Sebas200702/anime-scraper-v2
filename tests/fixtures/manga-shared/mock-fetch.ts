import { readFileSync } from 'node:fs'

export interface MockCall {
  readonly url: string
  readonly headers: Record<string, string>
}

export type MockReply = string | object | (() => Response)

export interface MockRoute {
  /** Substring or pattern matched against the full request URL. */
  readonly match: string | RegExp
  readonly reply: MockReply
}

const toResponse = (reply: MockReply): Response => {
  if (typeof reply === 'function') return reply()
  if (typeof reply === 'string') return new Response(reply, { status: 200 })
  return new Response(JSON.stringify(reply), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

/** Records every call; first matching route wins, anything else is a 404. */
export const createMockFetch = (routes: readonly MockRoute[]) => {
  const calls: MockCall[] = []
  const fetchImpl = (async (
    input: string | URL | Request,
    init?: RequestInit
  ) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url
    calls.push({
      url,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
    })
    const route = routes.find(({ match }) =>
      typeof match === 'string' ? url.includes(match) : match.test(url)
    )
    return route === undefined
      ? new Response('nf', { status: 404 })
      : toResponse(route.reply)
  }) as typeof fetch
  return { fetchImpl, calls }
}

export const readFixture = (dir: string, name: string): string =>
  readFileSync(new URL(`../${dir}/${name}`, import.meta.url), 'utf8')

export const readJsonFixture = <T = unknown>(dir: string, name: string): T =>
  JSON.parse(readFixture(dir, name)) as T
