import { describe, expect, test } from 'bun:test'
import {
  createProviderFetch,
  getProviderProxyUrl,
} from '../src/libs/video-providers/provider-proxy.js'

describe('getProviderProxyUrl', () => {
  test('returns undefined when unset or blank', () => {
    expect(getProviderProxyUrl({})).toBeUndefined()
    expect(getProviderProxyUrl({ PROVIDER_PROXY_URL: '   ' })).toBeUndefined()
  })

  test('accepts and trims http(s) proxies', () => {
    expect(
      getProviderProxyUrl({ PROVIDER_PROXY_URL: ' http://127.0.0.1:1081 ' })
    ).toBe('http://127.0.0.1:1081')
    expect(
      getProviderProxyUrl({
        PROVIDER_PROXY_URL: 'https://user:pw@proxy.test:8443',
      })
    ).toBe('https://user:pw@proxy.test:8443')
  })

  test('rejects socks proxies instead of silently going direct', () => {
    expect(() =>
      getProviderProxyUrl({ PROVIDER_PROXY_URL: 'socks5://127.0.0.1:1080' })
    ).toThrow(/http\(s\)/)
  })

  test('rejects values without a scheme and hides credentials in the message', () => {
    expect(() =>
      getProviderProxyUrl({ PROVIDER_PROXY_URL: '127.0.0.1:1081' })
    ).toThrow(/not a valid/)
    expect(() =>
      getProviderProxyUrl({ PROVIDER_PROXY_URL: 'user:secret@host:80' })
    ).toThrow(/not a valid/)
  })
})

describe('createProviderFetch', () => {
  test('is the global fetch when no proxy is configured', () => {
    expect(createProviderFetch(undefined)).toBe(globalThis.fetch)
  })

  test('adds the proxy option to every request', async () => {
    const original = globalThis.fetch
    let seen: RequestInit | undefined
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      seen = init
      return new Response('ok')
    }) as typeof fetch
    try {
      await createProviderFetch('http://127.0.0.1:1081')(
        'https://example.test/',
        {
          headers: { a: 'b' },
        }
      )
    } finally {
      globalThis.fetch = original
    }
    expect((seen as { proxy?: string }).proxy).toBe('http://127.0.0.1:1081')
    expect(seen?.headers).toEqual({ a: 'b' })
  })
})
