import { describe, expect, it } from 'bun:test'
import {
  buildMangaRows,
  insertImages,
} from '../../src/libs/images/anilist/writeImages.js'
import type { NewMedia } from '../../src/types/index.js'

const poster = (id: number, src: string): NewMedia => ({
  entityType: 'character',
  entityId: id,
  mediaType: 'poster',
  size: null,
  src,
})

describe('insertImages', () => {
  const real = 'https://s4.anilist.co/file/anilistcdn/character/large/b1-a.png'
  const stored =
    'https://s4.anilist.co/file/anilistcdn/character/large/b2-b.png'
  const fake =
    'https://s4.anilist.co/file/anilistcdn/character/large/default.jpg'

  const deps = (saved: { items: NewMedia[]; source: string }[]) => ({
    loadStored: async () => new Set([`2|poster|${stored}`]),
    saveMedia: async (items: NewMedia[], source: string) => {
      saved.push({ items, source })
      return items.length
    },
  })

  it('sends only new, non-placeholder rows through saveMedia as source anilist', async () => {
    const saved: { items: NewMedia[]; source: string }[] = []
    const report = await insertImages(
      [poster(1, real), poster(2, stored), poster(3, fake)],
      { dry: false },
      deps(saved)
    )
    expect(saved).toHaveLength(1)
    expect(saved[0]?.source).toBe('anilist')
    expect(saved[0]?.items.map((i) => i.entityId)).toEqual([1])
    expect(report).toEqual({
      found: 3,
      placeholderSkipped: 1,
      alreadyStored: 1,
      wouldInsert: 1,
      inserted: 1,
    })
  })

  it('writes nothing on a dry run but still counts', async () => {
    const saved: { items: NewMedia[]; source: string }[] = []
    const report = await insertImages(
      [poster(1, real)],
      { dry: true },
      deps(saved)
    )
    expect(saved).toHaveLength(0)
    expect(report).toMatchObject({ wouldInsert: 1, inserted: 0 })
  })
})

describe('buildMangaRows', () => {
  it('builds cover and banner rows and drops placeholders', () => {
    const rows = buildMangaRows([
      {
        mangaId: 1,
        cover: 'https://s4.anilist.co/a/cover.jpg',
        banner: 'https://s4.anilist.co/a/banner.jpg',
      },
      {
        mangaId: 2,
        cover:
          'https://s4.anilist.co/file/anilistcdn/media/manga/cover/large/default.jpg',
        banner: null,
      },
    ])
    expect(rows.rows.map((r) => `${r.mangaId}|${r.mediaType}`)).toEqual([
      '1|cover',
      '1|banner',
    ])
    expect(rows.placeholderSkipped).toBe(1)
  })
})
