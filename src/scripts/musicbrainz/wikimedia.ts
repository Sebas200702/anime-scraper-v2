/**
 * Sharing the address with other jobs: nothing is asked of Wikimedia until
 * `WIKIMEDIA_AFTER=<file>::<text>` shows its text, and a 429 pauses the run.
 */
import { existsSync, readFileSync } from 'node:fs'
import { sleep, transportGet } from '../../libs/images/music/http.js'
import { log } from './options.js'

export const wikimediaTurn = async (): Promise<void> => {
  const [file, text] = (process.env.WIKIMEDIA_AFTER ?? '').split('::')
  if (!file || !text) return
  const free = () =>
    existsSync(file) && readFileSync(file, 'utf8').includes(text)
  if (!free()) log(`waiting for "${text}" before asking Wikimedia`)
  while (!free()) await sleep(20_000)
}

const GAP_MS = 1_000
const MAX_WAIT_MS = 900_000
const MAX_FAILURES = 6

/** One request at a time; waits out any 429 or lag for as long as it takes. */
export const politeGet = async (url: string): Promise<unknown> => {
  for (let tries = 1, failures = 0; ; tries++) {
    await wikimediaTurn()
    await sleep(GAP_MS)
    const res = await transportGet(url, {
      headers: { 'user-agent': 'music-metadata-fetch/1.0' },
    })
    const body = res.status === 200 ? JSON.parse(res.text) : null
    // `maxlag` answers 200 with an error when the servers are behind.
    if (body && !body.error) return body
    const busy = res.status === 429 || res.status === 503 || !!body?.error
    if (!busy && ++failures >= MAX_FAILURES)
      throw new Error(`${new URL(url).host} answered ${res.status}`)
    const after = Number(res.headers.get('retry-after')) * 1_000
    const wait = after || Math.min(MAX_WAIT_MS, 5_000 * 2 ** (tries - 1))
    log(`${new URL(url).host} answered ${res.status}; pausing ${wait / 1000}s`)
    await sleep(wait)
  }
}
