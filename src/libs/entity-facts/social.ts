/** Profiles claimed by several people are nobody's own. */

export interface Claimed {
  /** The person behind the row: artist and staff rows of one person match. */
  person: number
  url: string
  site: string
}

/** Accounts kept per site and person. */
const PER_SITE = 2

export const profileKey = (url: string): string =>
  url
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?/, '')
    .replace(/^twitter\.com\//, 'x.com/')
    .replace(/\/$/, '')

/** The rows that are one person's own and not held yet. */
export const dropShared = <T extends Claimed>(
  rows: T[],
  held: Claimed[]
): T[] => {
  const owners = new Map<string, Set<number>>()
  for (const row of [...held, ...rows]) {
    const key = profileKey(row.url)
    owners.set(key, (owners.get(key) ?? new Set()).add(row.person))
  }
  const known = new Set<string>()
  const count = new Map<string, number>()
  const add = (row: Claimed) => {
    const site = `${row.person}|${row.site}`
    count.set(site, (count.get(site) ?? 0) + 1)
    known.add(`${row.person}|${profileKey(row.url)}`)
  }
  for (const row of held)
    if (!known.has(`${row.person}|${profileKey(row.url)}`)) add(row)
  return rows.filter((row) => {
    const key = profileKey(row.url)
    if (owners.get(key)?.size !== 1 || known.has(`${row.person}|${key}`))
      return false
    if ((count.get(`${row.person}|${row.site}`) ?? 0) >= PER_SITE) return false
    add(row)
    return true
  })
}
