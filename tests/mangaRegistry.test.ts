import { describe, expect, test } from 'bun:test'
import {
  type MangaContextResult,
  MangaProviderRegistry,
  type MangaStore,
} from '../src/libs/manga-providers/registry.js'
import type {
  MangaLookup,
  MangaSourceProvider,
  NormalizedMangaChapter,
  RawMangaChapter,
} from '../src/libs/manga-providers/types.js'

const raw = (overrides: Partial<RawMangaChapter>): RawMangaChapter => ({
  language: 'en',
  number: '1',
  ref: 'r',
  ...overrides,
})

interface FakeOptions {
  readonly id: string
  readonly languages?: readonly string[]
  readonly chapters?: readonly RawMangaChapter[]
  readonly delayMs?: number
  readonly failWith?: Error
  readonly noSeries?: boolean
}

const fakeProvider = (options: FakeOptions) => {
  const lookups: MangaLookup[] = []
  const listed: (readonly string[])[] = []
  const provider: MangaSourceProvider = {
    id: options.id,
    languages: options.languages ?? ['en'],
    async search(lookup) {
      lookups.push(lookup)
      if (options.delayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.delayMs))
      }
      if (options.failWith) throw options.failWith
      return options.noSeries ? undefined : { ref: 'series', title: 't' }
    },
    async listChapters(_series, languages) {
      listed.push(languages)
      return options.chapters ?? []
    },
    async getPages(ref) {
      if (options.failWith) throw options.failWith
      return { pages: [{ url: `https://img/${ref}` }] }
    },
  }
  return { provider, lookups, listed }
}

const fakeStore = (
  context: MangaContextResult = {
    status: 'found',
    titles: ['Chainsaw Man', 'チェンソーマン'],
  },
  failPersist = false
) => {
  const persisted: { malId: number; chapters: NormalizedMangaChapter[] }[] = []
  const store: MangaStore = {
    async loadContext() {
      return context
    },
    async persist(malId, chapters) {
      if (failPersist) throw new Error('db down')
      persisted.push({ malId, chapters: [...chapters] })
      return chapters.length
    },
  }
  return { store, persisted }
}

describe('MangaProviderRegistry.startResolve', () => {
  test('unknown manga: nothing resolved, no provider called', async () => {
    const a = fakeProvider({ id: 'a' })
    const { store, persisted } = fakeStore({ status: 'missing' })
    const registry = new MangaProviderRegistry([a.provider], store)
    expect(await registry.startResolve({ malId: 1 }).full).toEqual({
      resolved: false,
      chaptersPromoted: 0,
      providers: [],
      complete: true,
      pendingProviders: [],
    })
    expect(a.lookups).toHaveLength(0)
    expect(persisted).toHaveLength(0)
  })

  test('merges request, DB titles and synonyms; filters by provider language', async () => {
    const en = fakeProvider({ id: 'en-only', chapters: [raw({})] })
    const fr = fakeProvider({
      id: 'fr-only',
      languages: ['fr'],
      chapters: [raw({ language: 'fr' })],
    })
    const { store } = fakeStore()
    const registry = new MangaProviderRegistry(
      [en.provider, fr.provider],
      store
    )
    await registry.startResolve({
      malId: 116778,
      anilistId: 105778,
      title: 'Chainsaw Man',
      synonyms: ['CSM'],
      languages: ['en', 'EN'],
    }).full

    expect(en.lookups[0]).toEqual({
      malId: 116778,
      anilistId: 105778,
      titles: ['Chainsaw Man', 'チェンソーマン', 'CSM'],
    })
    expect(en.listed).toEqual([['en']])
    expect(fr.lookups).toHaveLength(0)
  })

  test('persists normalized chapters per provider and counts distinct chapters', async () => {
    const a = fakeProvider({
      id: 'mangadex',
      chapters: [
        raw({ number: '1', ref: 'a1', pageCount: 20 }),
        raw({ number: '2', ref: 'a2' }),
        raw({ number: 'Special 1', ref: 'x' }),
        raw({ number: '3', ref: 'ext', external: true }),
      ],
    })
    const b = fakeProvider({
      id: 'weebcentral',
      chapters: [
        raw({ number: '2', ref: 'b2' }),
        raw({ number: '4', ref: 'b4' }),
      ],
    })
    const { store, persisted } = fakeStore()
    const registry = new MangaProviderRegistry([a.provider, b.provider], store)
    const result = await registry.startResolve({ malId: 5, languages: ['en'] })
      .full

    expect(result).toEqual({
      resolved: true,
      chaptersPromoted: 3,
      providers: ['mangadex', 'weebcentral'],
      complete: true,
      pendingProviders: [],
      languages: ['en'],
    })
    expect(persisted).toHaveLength(2)
    const first = persisted.find(
      (entry) => entry.chapters[0]?.sources[0]?.provider === 'mangadex'
    )
    expect(first?.malId).toBe(5)
    expect(first?.chapters.map((c) => c.number)).toEqual(['1', '2'])
    expect(first?.chapters[0]).toEqual({
      language: 'en',
      number: '1',
      title: null,
      sources: [
        {
          provider: 'mangadex',
          ref: 'a1',
          pageCount: 20,
          groupName: null,
          priority: 10,
        },
      ],
    })
  })

  test('a failing or timed-out provider never blocks the others', async () => {
    const boom = fakeProvider({ id: 'boom', failWith: new Error('403') })
    const slow = fakeProvider({ id: 'slow', delayMs: 200, chapters: [raw({})] })
    const ok = fakeProvider({ id: 'ok', chapters: [raw({ ref: 'ok1' })] })
    const { store, persisted } = fakeStore()
    const registry = new MangaProviderRegistry(
      [boom.provider, slow.provider, ok.provider],
      store,
      { providerDeadlineMs: 30 }
    )
    const result = await registry.startResolve({ malId: 1 }).full
    expect(result.providers).toEqual(['ok'])
    expect(result.complete).toBe(true)
    expect(persisted).toHaveLength(1)
  })

  test('first settles on the first promotion while slower providers are pending', async () => {
    const fast = fakeProvider({ id: 'fast', chapters: [raw({})] })
    const slow = fakeProvider({
      id: 'slow',
      delayMs: 60,
      chapters: [raw({ number: '9' })],
    })
    const { store } = fakeStore()
    const registry = new MangaProviderRegistry(
      [slow.provider, fast.provider],
      store
    )
    const handle = registry.startResolve({ malId: 1 })
    const first = await handle.first
    expect(first).toMatchObject({
      resolved: true,
      chaptersPromoted: 1,
      providers: ['fast'],
      complete: false,
      pendingProviders: ['slow'],
    })
    const full = await handle.full
    expect(full).toMatchObject({
      chaptersPromoted: 2,
      complete: true,
      pendingProviders: [],
    })
  })

  test('providers that find no series contribute nothing', async () => {
    const none = fakeProvider({ id: 'none', noSeries: true })
    const { store, persisted } = fakeStore()
    const registry = new MangaProviderRegistry([none.provider], store)
    const result = await registry.startResolve({ malId: 1 }).full
    expect(result).toMatchObject({ resolved: false, complete: true })
    expect(persisted).toHaveLength(0)
  })

  test('persist failure with nothing promoted rejects; partial failure survives', async () => {
    const a = fakeProvider({ id: 'a', chapters: [raw({})] })
    const failing = fakeStore(undefined, true)
    const registry = new MangaProviderRegistry([a.provider], failing.store)
    const handle = registry.startResolve({ malId: 1 })
    await expect(handle.full).rejects.toThrow('db down')
    await expect(handle.first).rejects.toThrow('db down')
  })

  test('caches series ref across resolves and exposes current() snapshot', async () => {
    const a = fakeProvider({ id: 'a', chapters: [raw({ ref: 'c1' })] })
    const { store } = fakeStore()
    const registry = new MangaProviderRegistry([a.provider], store)

    const firstHandle = registry.startResolve({ malId: 77, languages: ['en'] })
    const firstResult = await firstHandle.full
    expect(firstHandle.current?.()).toEqual(firstResult)
    expect(a.lookups).toHaveLength(1)

    await registry.startResolve({ malId: 77, languages: ['en'] }).full
    expect(a.lookups).toHaveLength(1)
  })

  test('rejects wrong-series collision when finished expectedChapters is wildly exceeded', async () => {
    const wrong = fakeProvider({
      id: 'wrong',
      chapters: [raw({ number: '1' }), raw({ number: '250' })],
    })
    const { store, persisted } = fakeStore({
      status: 'found',
      titles: ['Short Manga'],
      type: 'manga',
      publicationStatus: 'finished',
      expectedChapters: 12,
    })
    const registry = new MangaProviderRegistry([wrong.provider], store)
    const result = await registry.startResolve({ malId: 99, languages: ['en'] })
      .full
    expect(result.resolved).toBe(false)
    expect(result.chaptersPromoted).toBe(0)
    expect(persisted).toHaveLength(0)
  })

  test('isolates light_novel/novel to text providers and manga/manhwa to image providers', async () => {
    const comicProvider = fakeProvider({
      id: 'comic',
      languages: ['en', 'ru'],
      chapters: [raw({ language: 'ru', number: '1', ref: 'img1' })],
    })
    const novelProviderBase = fakeProvider({
      id: 'ranobelib',
      languages: ['ru'],
      chapters: [raw({ language: 'ru', number: '1', ref: 'txt1' })],
    })
    const novelProvider: MangaSourceProvider = {
      ...novelProviderBase.provider,
      contentFormat: 'text',
    }

    const lnStore = fakeStore({
      status: 'found',
      type: 'light_novel',
      titles: ['Overlord'],
    })
    const lnRegistry = new MangaProviderRegistry(
      [comicProvider.provider, novelProvider],
      lnStore.store
    )
    const lnResult = await lnRegistry.startResolve({
      malId: 81669,
      languages: ['ru'],
    }).full
    expect(lnResult.providers).toEqual(['ranobelib'])
    expect(comicProvider.lookups).toHaveLength(0)
    expect(novelProviderBase.lookups).toHaveLength(1)

    const manhwaStore = fakeStore({
      status: 'found',
      type: 'manhwa',
      titles: ['Solo Leveling'],
    })
    const manhwaRegistry = new MangaProviderRegistry(
      [comicProvider.provider, novelProvider],
      manhwaStore.store
    )
    const manhwaResult = await manhwaRegistry.startResolve({
      malId: 121496,
      languages: ['ru'],
    }).full
    expect(manhwaResult.providers).toEqual(['comic'])
    expect(comicProvider.lookups).toHaveLength(1)
    expect(novelProviderBase.lookups).toHaveLength(1)
  })

  test('runs dual supportedMediaKinds providers for both comic and novel lookups', async () => {
    const comicOnly = fakeProvider({
      id: 'comic-only',
      languages: ['es'],
      chapters: [raw({ language: 'es', number: '1', ref: 'c1' })],
    })
    const textOnlyBase = fakeProvider({
      id: 'text-only',
      languages: ['es'],
      chapters: [raw({ language: 'es', number: '1', ref: 't1' })],
    })
    const textOnly: MangaSourceProvider = {
      ...textOnlyBase.provider,
      contentFormat: 'text',
    }
    const dualBase = fakeProvider({
      id: 'manhwaweb',
      languages: ['es'],
      chapters: [raw({ language: 'es', number: '1', ref: 'd1' })],
    })
    const dual: MangaSourceProvider = {
      ...dualBase.provider,
      supportedMediaKinds: ['comic', 'novel'],
    }

    const novelStore = fakeStore({
      status: 'found',
      type: 'novel',
      titles: ['Test Novel'],
    })
    const novelRes = await new MangaProviderRegistry(
      [comicOnly.provider, textOnly, dual],
      novelStore.store
    ).startResolve({ malId: 10, languages: ['es'] }).full
    expect(novelRes.providers).toEqual(['text-only', 'manhwaweb'])
    expect(comicOnly.lookups).toHaveLength(0)

    const comicStore = fakeStore({
      status: 'found',
      type: 'manhwa',
      titles: ['Test Manhwa'],
    })
    const comicRes = await new MangaProviderRegistry(
      [comicOnly.provider, textOnly, dual],
      comicStore.store
    ).startResolve({ malId: 20, languages: ['es'] }).full
    expect(comicRes.providers).toEqual(['comic-only', 'manhwaweb'])
    expect(textOnlyBase.lookups).toHaveLength(1)
  })
})

describe('MangaProviderRegistry.resolvePages', () => {
  test('returns the provider pages', async () => {
    const a = fakeProvider({ id: 'a' })
    const registry = new MangaProviderRegistry([a.provider], fakeStore().store)
    expect(await registry.resolvePages('a', 'c1', 'en')).toEqual({
      pages: [{ url: 'https://img/c1' }],
    })
  })

  test('unknown provider, throw and deadline all answer undefined', async () => {
    const boom = fakeProvider({ id: 'boom', failWith: new Error('x') })
    const registry = new MangaProviderRegistry(
      [boom.provider],
      fakeStore().store,
      { providerDeadlineMs: 20 }
    )
    expect(await registry.resolvePages('nope', 'c')).toBeUndefined()
    expect(await registry.resolvePages('boom', 'c')).toBeUndefined()

    const hang: MangaSourceProvider = {
      ...fakeProvider({ id: 'hang' }).provider,
      getPages: () => new Promise(() => undefined),
    }
    const slow = new MangaProviderRegistry([hang], fakeStore().store, {
      providerDeadlineMs: 20,
    })
    expect(await slow.resolvePages('hang', 'c')).toBeUndefined()
  })
})
