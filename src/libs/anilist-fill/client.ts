/** One AniList page of 50 ids, at most 19 requests a minute. */
export type Kind = 'staff' | 'characters'

const FIELDS: Record<Kind, string> = {
  staff:
    'id name{full native} gender dateOfBirth{year month day} yearsActive homeTown bloodType primaryOccupations favourites',
  characters:
    'id name{full native} gender dateOfBirth{year month day} age bloodType favourites description(asHtml:false)',
}
const GAP = 3_200

export class StopRun extends Error {}

export const createFillClient = ({
  send = (body: string) =>
    fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'catalogue-enrichment/1.0',
      },
      body,
      signal: AbortSignal.timeout(30_000),
    }),
  sleep = (ms: number): Promise<unknown> => Bun.sleep(ms),
} = {}) => {
  let last = 0
  const call = async (body: string) => {
    const wait = last + GAP - Date.now()
    if (last && wait > 0) await sleep(wait)
    last = Date.now()
    return send(body)
  }
  return {
    async page(kind: Kind, ids: number[]): Promise<unknown[]> {
      const body = JSON.stringify({
        query: `query($ids:[Int]){Page(page:1,perPage:50){${kind}(id_in:$ids){${FIELDS[kind]}}}}`,
        variables: { ids },
      })
      let limited = false
      for (let attempt = 1; ; attempt++) {
        const res = await call(body).catch(() => null)
        if (res?.status === 429) {
          if (limited) throw new StopRun('429 again after its Retry-After')
          limited = true
          await sleep(
            (Number(res.headers.get('retry-after')) || 60) * 1000 + 1000
          )
          continue
        }
        if (res?.ok) {
          const json = (await res.json()) as {
            data?: { Page?: Record<string, unknown[]> }
          }
          const rows = json.data?.Page?.[kind]
          if (rows) return rows
        }
        if (attempt >= 3 || (res && res.status >= 400 && res.status < 500))
          throw new StopRun(`request failed: ${res?.status ?? 'network'}`)
        await sleep(10_000 * attempt)
      }
    },
  }
}
