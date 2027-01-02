import { Impit } from 'impit'

let sharedClient: Impit | null = null

const getSharedImpit = (): Impit => {
  if (sharedClient === null) {
    sharedClient = new Impit({ browser: 'chrome' })
  }
  return sharedClient
}

/**
 * Creates a `fetch`-compatible function backed by `impit` with Chrome TLS
 * impersonation, shared lazily across calls.
 */
export const createImpitFetch = (): typeof fetch => {
  const fn = async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    const res = await getSharedImpit().fetch(url, init as never)
    return res as unknown as Response
  }
  return fn as typeof fetch
}
