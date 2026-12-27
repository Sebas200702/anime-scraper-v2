/** Waits and retries on 429: the provider quota is shared with other runs. */
const RETRIES = 5

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

const delay = (attempt: number) => 2000 * 2 ** attempt

export const fetchBackoff = async (
  url: string,
  init: RequestInit,
  deps: {
    fetch: (url: string, init: RequestInit) => Promise<Response>
    wait: (ms: number) => Promise<void>
  } = { fetch, wait: sleep }
): Promise<Response> => {
  for (let attempt = 0; ; attempt++) {
    const response = await deps.fetch(url, {
      signal: AbortSignal.timeout(20_000),
      ...init,
    })
    if (response.status !== 429) return response
    if (attempt === RETRIES)
      throw new Error(`HTTP 429 from ${new URL(url, 'http://x').host}`)
    const after = Number(response.headers.get('retry-after')) * 1000
    await deps.wait(after || delay(attempt))
  }
}

/** The same for calls that throw an error carrying `status`. */
export const retry429 = async <T>(run: () => Promise<T>): Promise<T> => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run()
    } catch (error) {
      const status = (error as { status?: number }).status
      if (status !== 429 || attempt === RETRIES) throw error
      await sleep(delay(attempt))
    }
  }
}
