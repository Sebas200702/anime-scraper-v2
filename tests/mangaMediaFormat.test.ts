import { describe, expect, test } from 'bun:test'
import {
  isNovelMediaType,
  mediaKindForType,
} from '../src/libs/manga-providers/media-format.js'
import {
  MangaProviderRegistry,
  type MangaStore,
} from '../src/libs/manga-providers/registry.js'
import type { MangaSourceProvider } from '../src/libs/manga-providers/types.js'

describe('media-format novel classification', () => {
  test('matches spaced, hyphenated, and underscored novel types', () => {
    for (const type of [
      'Light novel',
      'Light Novel',
      'light_novel',
      'light-novel',
      'Novel',
      'Web novel',
      'web_novel',
      '  Light   Novel  ',
    ]) {
      expect(isNovelMediaType(type)).toBe(true)
      expect(mediaKindForType(type)).toBe('novel')
    }
  })

  test('rejects comic media types', () => {
    for (const type of ['Manga', 'Manhwa', 'Manhua', 'One-shot', 'Doujinshi', '', null, undefined]) {
      expect(isNovelMediaType(type)).toBe(false)
      expect(mediaKindForType(type)).toBe('comic')
    }
  })
})

describe('MangaProviderRegistry novel gating and stale-source pruning', () => {
  test('runs only novel providers for "Light novel" and prunes incompatible sources', async () => {
    let comicSearched = false
    let novelSearched = false
    let prunedArgs: { malId: number; allowed: readonly string[] } | undefined

    const comicProvider: MangaSourceProvider = {
      id: 'mangadex',
      languages: ['es', 'en'],
      contentFormat: 'images',
      async search() {
        comicSearched = true
        return undefined
      },
      async listChapters() {
        return []
      },
      async getPages() {
        return undefined
      },
    }

    const novelProvider: MangaSourceProvider = {
      id: 'freewebnovel',
      languages: ['en'],
      contentFormat: 'text',
      async search() {
        novelSearched = true
        return { ref: 'overlord', title: 'Overlord' }
      },
      async listChapters() {
        return [
          {
            provider: 'freewebnovel',
            language: 'en',
            number: '1',
            ref: 'overlord/chapter-1',
            pageCount: 1,
          },
        ]
      },
      async getPages() {
        return undefined
      },
    }

    const store: MangaStore = {
      async loadContext() {
        return {
          status: 'found',
          type: 'Light novel',
          titles: ['Overlord'],
        }
      },
      async persist(_malId, chapters) {
        return chapters.length
      },
      async pruneIncompatibleSources(malId, allowed) {
        prunedArgs = { malId, allowed }
        return 3
      },
    }

    const registry = new MangaProviderRegistry(
      [comicProvider, novelProvider],
      store
    )
    const result = await registry.startResolve({
      malId: 70261,
      languages: ['es', 'en'],
    }).full

    expect(comicSearched).toBe(false)
    expect(novelSearched).toBe(true)
    expect(prunedArgs).toEqual({
      malId: 70261,
      allowed: ['freewebnovel'],
    })
    expect(result.providers).toEqual(['freewebnovel'])
  })
})
