import { MANGA_FETCH_TIMEOUT_MS } from './constants.js'

export interface MangaHttpOptions {
  readonly fetchImpl: typeof fetch
  readonly headers?: Readonly<Record<string, string>>
  readonly timeoutMs?: number
}

const request = async (
  url: string,
  { fetchImpl, headers, timeoutMs = MANGA_FETCH_TIMEOUT_MS }: MangaHttpOptions
): Promise<Response> => {
  const response = await fetchImpl(url, {
    headers: { ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
  return response
}

export const fetchText = async (
  url: string,
  options: MangaHttpOptions
): Promise<string> => (await request(url, options)).text()

export const fetchJson = async (
  url: string,
  options: MangaHttpOptions
): Promise<unknown> => (await request(url, options)).json()

export const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

export const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined
