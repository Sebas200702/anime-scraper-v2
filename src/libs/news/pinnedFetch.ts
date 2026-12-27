/**
 * A request that connects to the very address that was checked, so a name
 * cannot resolve to another one in between. The host name still goes in the
 * `Host` header and is the one the certificate must carry.
 */
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { FetchError } from '../httpError.js'
import type { Fetch } from './http.js'
import { isPublicAddress } from './publicHost.js'

type Resolve = (host: string) => Promise<string[]>

const resolveAll: Resolve = async (host) =>
  (await lookup(host, { all: true })).map((found) => found.address)

export const pinnedFetch =
  (resolve = resolveAll, isAllowed = isPublicAddress): Fetch =>
  async (url, init) => {
    const target = new URL(url)
    const { host, hostname } = target
    const found = await resolve(hostname.replace(/^\[|\]$/g, ''))
    if (!found.length || !found.every(isAllowed))
      throw new FetchError({
        kind: 'invalid_body',
        url,
        message: `Refused address for ${url}`,
      })
    const address = found[0]!
    target.hostname = isIP(address) === 6 ? `[${address}]` : address
    const { tls, ...rest } = init as RequestInit & { tls?: object }
    return fetch(target.toString(), {
      ...rest,
      headers: { ...(init.headers as Record<string, string>), Host: host },
      tls: { ...tls, serverName: hostname },
    } as RequestInit)
  }
