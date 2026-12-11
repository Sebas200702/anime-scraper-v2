import { describe, expect, test } from 'bun:test'
import {
  GALLERY_PRIORITY,
  GALLERY_SOURCE,
} from '../../src/libs/images/malGalleries/constants.js'
import { insertGallery } from '../../src/libs/images/malGalleries/insert.js'
import type { NewMedia } from '../../src/types/index.js'

const cdn = 'https://cdn.myanimelist.net'

const harness = (existing: string[]) => {
  const saved: NewMedia[][] = []
  return {
    saved,
    deps: {
      loadExistingSrcs: async () => existing,
      saveMedia: async (items: NewMedia[], source: string) => {
        saved.push(items)
        expect(source).toBe(GALLERY_SOURCE)
        return items.length
      },
    },
  }
}

describe('insertGallery', () => {
  test('inserts new images as mal poster rows with the gallery priority, in order', async () => {
    const { saved, deps } = harness([])
    const out = await insertGallery(
      'anime',
      1535,
      [`${cdn}/images/anime/7/1l.jpg`, `${cdn}/images/anime/7/2l.jpg`],
      false,
      deps
    )
    expect(out).toEqual({ found: 2, fresh: 2, inserted: 2 })
    expect(saved[0]).toEqual([
      {
        entityType: 'anime',
        entityId: 1535,
        mediaType: 'poster',
        src: `${cdn}/images/anime/7/1l.jpg`,
        size: null,
        source: GALLERY_SOURCE,
        priority: GALLERY_PRIORITY,
      },
      {
        entityType: 'anime',
        entityId: 1535,
        mediaType: 'poster',
        src: `${cdn}/images/anime/7/2l.jpg`,
        size: null,
        source: GALLERY_SOURCE,
        priority: GALLERY_PRIORITY,
      },
    ])
  })

  test('skips images the entity already has (same image under another size/signature), so the main priority is never rewritten', async () => {
    const { saved, deps } = harness([
      `${cdn}/images/voiceactors/1/73446.jpg?s=49ff84fb`,
    ])
    const out = await insertGallery(
      'people',
      7,
      [
        `${cdn}/images/voiceactors/1/73446.jpg`,
        `${cdn}/images/voiceactors/1/99.jpg`,
      ],
      false,
      deps
    )
    expect(out).toEqual({ found: 2, fresh: 1, inserted: 1 })
    expect(saved[0]?.map((i) => i.src)).toEqual([
      `${cdn}/images/voiceactors/1/99.jpg`,
    ])
    expect(saved[0]?.[0]?.entityType).toBe('staff')
  })

  test('dry run counts but never writes', async () => {
    const { saved, deps } = harness([])
    const out = await insertGallery(
      'character',
      3,
      [`${cdn}/images/characters/1/2.jpg`],
      true,
      deps
    )
    expect(out).toEqual({ found: 1, fresh: 1, inserted: 0 })
    expect(saved.length).toBe(0)
  })

  test('placeholders reaching insert are rejected by saveMedia detector contract (not forwarded)', async () => {
    const { saved, deps } = harness([])
    const out = await insertGallery(
      'character',
      3,
      [`${cdn}/images/questionmark_23.gif`],
      false,
      deps
    )
    expect(out.fresh).toBe(0)
    expect(saved.length).toBe(0)
  })

  test('nothing to insert makes no saveMedia call', async () => {
    const { saved, deps } = harness([`${cdn}/images/anime/7/1l.jpg`])
    const out = await insertGallery(
      'anime',
      1,
      [`${cdn}/images/anime/7/1l.jpg`],
      false,
      deps
    )
    expect(out).toEqual({ found: 1, fresh: 0, inserted: 0 })
    expect(saved.length).toBe(0)
  })
})
