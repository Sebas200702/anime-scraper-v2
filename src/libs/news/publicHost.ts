/** A page is never read from a private or local address. */
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

const PRIVATE_V4 =
  /^(0|10|127)\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^192\.(168|0\.[02]|88\.99)\.|^198\.(1[89]|51\.100)\.|^203\.0\.113\.|^(22[4-9]|2[3-5]\d)\./

/** 6to4, Teredo, documentation and ISATAP carry or stand for other ones. */
const EMBEDDED = /^2002:|^2001:(0{0,4}:|db8:)|:0{0,2}5efe:/i

export const isPublicAddress = (address: string): boolean => {
  if (isIP(address) === 4) return !PRIVATE_V4.test(address)
  // IPv6: only global unicast, which leaves out mapped and local ranges.
  return isIP(address) === 6 && /^[23]/.test(address) && !EMBEDDED.test(address)
}

export const isPublicHost = async (url: string): Promise<boolean> => {
  try {
    const found = await lookup(new URL(url).hostname, { all: true })
    return found.length > 0 && found.every((a) => isPublicAddress(a.address))
  } catch {
    return false
  }
}
