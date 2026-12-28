import { describe, expect, test } from 'bun:test'
import { runRefresh } from '../src/libs/enrich-refresh/runner.js'
import { createSparqlClient } from '../src/libs/images/wikidata/client.js'
import { DeferredError } from '../src/libs/images/wikidata/deferred.js'
import { createCommonsPost } from '../src/libs/images/wikidata/photos/commons.js'
import { creditOf, plain } from '../src/libs/images/wikidata/photos/judge.js'
import { creditSql } from '../src/libs/images/wikidata/photos/staffSql.js'

const info = (meta: Record<string, string>, page?: string) => ({
  descriptionurl: page ?? 'https://commons.wikimedia.org/wiki/File:A.jpg',
  extmetadata: Object.fromEntries(
    Object.entries(meta).map(([k, value]) => [k, { value }])
  ),
})

const by = (LicenseUrl: string) =>
  creditOf(info({ LicenseShortName: 'CC BY 4.0', LicenseUrl }))

describe('credit text and links', () => {
  test('encoded markup never survives', () => {
    for (const text of [
      '&lt;script&gt;x&lt;/script&gt; Ann',
      '&#60;b&#62;Ann&#x3c;/b>',
      '&amp;lt;i&amp;gt;Ann',
    ])
      expect(plain(text)).not.toMatch(/[<>]|script>/)
  })

  test('licence URLs are https on the two hosts', () => {
    expect(by('http://creativecommons.org/licenses/by/4.0')?.licenseUrl).toBe(
      'https://creativecommons.org/licenses/by/4.0'
    )
    for (const bad of [
      '',
      'javascript:alert(1)',
      'https://creativecommons.org.evil.test/x',
      'https://user@creativecommons.org/x',
      'http://commons.wikimedia.org/x',
    ])
      expect(by(bad)).toBeNull()
    const open = creditOf(
      info({ LicenseShortName: 'CC0' }, 'https://evil.test/File:A.jpg')
    )
    expect(open).toMatchObject({ licenseUrl: null, filePageUrl: null })
  })
})

const refuse = (after: string) => {
  const waits: number[] = []
  const client = createSparqlClient({
    http: async () => ({
      status: 429,
      text: '',
      headers: { get: () => after },
    }),
    store: { get: async () => undefined, set: async () => {} },
    wait: async (ms) => void waits.push(ms),
    deadline: () => Date.now() + 30_000,
  })
  return { client, waits }
}

describe('waits that do not fit', () => {
  test('a long or too late Retry-After defers instead of sleeping', async () => {
    for (const after of ['86400', '60']) {
      const { client, waits } = refuse(after)
      await expect(client.query('q')).rejects.toBeInstanceOf(DeferredError)
      expect(Math.max(0, ...waits)).toBeLessThan(2_000)
    }
  })

  test('Commons defers too', async () => {
    const real = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response('', {
        status: 429,
        headers: { 'retry-after': '60' },
      })) as unknown as typeof fetch
    const post = createCommonsPost(
      async () => {},
      () => Date.now() + 30_000
    )
    await expect(post({})).rejects.toBeInstanceOf(DeferredError)
    globalThis.fetch = real
  })

  test('the step ends without an error and the rest stays due', async () => {
    const marked: number[] = []
    const [report] = await runRefresh(
      [
        {
          name: 's',
          intervalDays: 1,
          batch: 1,
          candidates: async () => [1, 2, 3],
          run: async ([id]) => {
            if (id === 2) throw new DeferredError()
            return { filled: 1 }
          },
        },
      ],
      {
        state: {
          due: async (_, ids) => ids,
          mark: async (_, ids) => void marked.push(...ids),
        },
      }
    )
    expect(marked).toEqual([1])
    expect(report).toMatchObject({ failed: 0, left: 2 })
    expect(report?.error).toBeUndefined()
  })
})

test('photo credits go to artist_media with their own journal', () => {
  const sql = creditSql('artist_media', [
    {
      src: 's',
      license: 'CC0',
      licenseUrl: null,
      author: null,
      filePageUrl: 'p',
      needsCredit: false,
    },
  ])
  expect(sql).toContain('UPDATE artist_media')
  expect(sql).toContain('wikidata_artist_credit_journal')
  expect(sql).toContain('artist_media has no credit columns')
})

test('a long file page of a non-Latin name is kept', () => {
  const page = `https://commons.wikimedia.org/wiki/File:${'%E6%A8%AA'.repeat(70)}.jpg`
  expect(creditOf(info({ LicenseShortName: 'CC0' }, page))?.filePageUrl).toBe(
    page
  )
})
