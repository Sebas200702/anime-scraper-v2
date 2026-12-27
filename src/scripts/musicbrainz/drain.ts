/** Resolves the artists not yet written, riding out errors and outages. */
import {
  type Artist,
  type Deps,
  type Row,
  resolveArtist,
} from '../../libs/musicbrainz/resolve.js'
import type { openResults } from './results.js'

type Results = Awaited<ReturnType<typeof openResults<Row>>>

const MAX_TRIES = 6
const WORKERS = 8
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const stamp = () => new Date().toISOString().slice(0, 19)

export const drain = async (
  artists: Artist[],
  deps: Deps,
  results: Results,
  save: (row: Row) => Promise<void>
) => {
  const open = artists.filter((a) => !results.has(a.id))
  const started = Date.now()
  let done = 0
  let skipped = 0
  console.log(`${stamp()} start: ${open.length} of ${artists.length} to do`)
  const one = async (artist: Artist) => {
    for (let tries = 1; ; tries++) {
      try {
        await save(await resolveArtist(artist, deps))
        break
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error)
        console.log(`${stamp()} artist ${artist.id} try ${tries}: ${text}`)
        // Left unwritten: the next run asks again.
        if (tries >= MAX_TRIES) {
          skipped++
          break
        }
        await sleep(Math.min(900_000, 30_000 * 2 ** (tries - 1)))
      }
    }
    done++
    if (done % 25 === 0 || done === open.length) {
      const left = ((Date.now() - started) / done) * (open.length - done)
      const confirmed = results.rows.filter((r) => r.record).length
      console.log(
        `${stamp()} ${results.rows.length}/${artists.length} confirmed=${confirmed} skipped=${skipped} eta=${(left / 3_600_000).toFixed(1)}h`
      )
    }
  }
  // A few artists at once, so one source does not wait for another.
  const queue = [...open]
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      for (let a = queue.shift(); a; a = queue.shift()) await one(a)
    })
  )
  console.log(`${stamp()} finished, skipped ${skipped}`)
}
