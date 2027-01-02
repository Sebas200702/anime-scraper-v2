import { describe, expect, test } from 'bun:test'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { RanobeLibProvider } from '../src/libs/manga-providers/ranobelib-provider.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
  })

describe('RanobeLibProvider', () => {
  test('declares contentFormat text, searches site_id[]=3, and extracts clean paragraphs', async () => {
    const { fetchImpl, calls } = createMockFetch([
      {
        match: '/api/manga?',
        reply: () =>
          jsonResponse({
            data: [
              {
                id: 107497,
                slug_url: '107497--overlord-novel',
                name: 'Overlord',
                eng_name: 'Overlord',
                rus_name: 'Повелитель',
                releaseDate: '2012-07-30',
              },
            ],
          }),
      },
      {
        match: '/chapters',
        reply: () =>
          jsonResponse({
            data: [
              {
                id: 10,
                volume: '1',
                number: '1',
                name: 'Пролог',
                branches: [{ branch_id: 55, teams: [{ name: 'Team' }] }],
              },
            ],
          }),
      },
      {
        match: '/chapter?',
        reply: () =>
          jsonResponse({
            data: {
              content:
                '<script>alert(1)</script><p data-paragraph-index="1">First &amp; foremost.</p><p>Second <b>paragraph</b>.</p>',
            },
          }),
      },
    ])

    const provider = new RanobeLibProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(provider.contentFormat).toBe('text')
    expect(provider.languages).toEqual(['ru'])

    const hit = await provider.search({
      malId: 81669,
      type: 'light_novel',
      year: 2012,
      titles: ['Overlord'],
    })
    expect(hit?.ref).toBe('107497--overlord-novel')
    expect(calls[0]?.url).toContain('site_id%5B%5D=3')

    const chapters = await provider.listChapters(
      { ref: '107497--overlord-novel', title: 'Overlord' },
      ['ru']
    )
    expect(chapters).toEqual([
      {
        language: 'ru',
        number: '1',
        ref: '107497--overlord-novel|1|1|55',
        title: 'Пролог',
        groupName: 'Team',
      },
    ])

    const content = await provider.getPages('107497--overlord-novel|1|1|55')
    expect(content).toEqual({
      format: 'text',
      pages: [],
      text: ['First & foremost.', 'Second paragraph.'],
    })
  })

  test('rejects invalid refs and degrades cleanly when disabled or failing', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('fail', { status: 500 }) },
    ])
    const provider = new RanobeLibProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(await provider.getPages('bad-ref')).toBeUndefined()
    expect(
      await provider.search({
        malId: 1,
        type: 'light_novel',
        titles: ['Overlord'],
      })
    ).toBeUndefined()

    const disabled = new RanobeLibProvider({
      enabled: false,
      store: createMemoryStore(),
    })
    expect(disabled.languages).toEqual([])
  })
})
