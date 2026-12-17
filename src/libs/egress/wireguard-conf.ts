/** Builds the wireproxy config for one WARP endpoint. */

const ENDPOINT_LINE = /^[ \t]*Endpoint[ \t]*=[ \t]*(\S+)[ \t]*$/im
const WARP_HOST = 'engage.cloudflareclient.com'
/** WARP answers on all of them; networks often block just some. */
const WARP_PORTS = [2408, 500, 1701, 4500]

export const decodeWireguardConf = (base64: string): string => {
  const conf = Buffer.from(base64.trim(), 'base64')
    .toString('utf8')
    .replaceAll('\r\n', '\n')
  if (!conf.includes('[Interface]') || !ENDPOINT_LINE.test(conf)) {
    // Never echo the value: it holds the private key.
    throw new Error('WARP_WIREGUARD_CONF_B64 is not a base64 WireGuard profile')
  }
  return conf
}

/** The profile's own endpoint first, then the other WARP ports. */
export const listEndpoints = (conf: string): string[] => {
  const own = ENDPOINT_LINE.exec(conf)?.[1]
  return [
    ...new Set([
      ...(own === undefined ? [] : [own]),
      ...WARP_PORTS.map((port) => `${WARP_HOST}:${port}`),
    ]),
  ]
}

export const buildWireproxyConf = (
  conf: string,
  endpoint: string,
  bindAddress: string
): string =>
  `${conf.replace(ENDPOINT_LINE, `Endpoint = ${endpoint}`).trimEnd()}\n\n[http]\nBindAddress = ${bindAddress}\n`
