import { describe, expect, test } from 'bun:test'
import { createMusicDbStore } from '../../src/libs/music-providers/db-store.js'
import type { NormalizedMusicSource } from '../../src/libs/music-providers/types.js'

/**
 * Fake drizzle: every `select()` chain resolves, in call order, to the next
 * queued row set (loadLookup: music, link, artists; persist: versions,
 * resolutions).
 */
const fakeDb = (queue: unknown[][]) => {
  let call = 0
  const chain = (): unknown => {
    const rows = queue[call++] ?? []
    const node: Record<string, unknown> = {}
    for (const m of ['from', 'where', 'orderBy', 'innerJoin', 'limit']) {
      node[m] = () => node
    }
    node.then = (resolve: (v: unknown) => unknown) => resolve(rows)
    return node
  }
  return { select: chain } as never
}

const source = (
  o: Partial<NormalizedMusicSource> = {}
): NormalizedMusicSource => ({
  provider: 'animethemes',
  kind: 'full',
  audioUrl: 'a.ogg',
  resolution: '1080',
  songId: 100,
  versionId: 10,
  version: 1,
  ...o,
})

describe('createMusicDbStore.loadLookup', () => {
  test('missing when the music row does not exist', async () => {
    const store = createMusicDbStore(fakeDb([[]]), async () => 0)
    expect(await store.loadLookup(1)).toEqual({ status: 'missing' })
  })

  test('unresolvable when the type is not OP/ED', async () => {
    const store = createMusicDbStore(
      fakeDb([[{ title: 'x', type: 'insert' }]]),
      async () => 0
    )
    expect(await store.loadLookup(1)).toEqual({ status: 'unresolvable' })
  })

  test('unresolvable when there is no anime link', async () => {
    const store = createMusicDbStore(
      fakeDb([[{ title: 'x', type: 'OP' }], []]),
      async () => 0
    )
    expect(await store.loadLookup(1)).toEqual({ status: 'unresolvable' })
  })

  test('found with anime id, sequence and artists', async () => {
    const store = createMusicDbStore(
      fakeDb([
        [{ title: 'Tank!', type: 'opening' }],
        [{ animeId: 1, sequence: 2 }],
        [{ name: 'The Seatbelts' }],
      ]),
      async () => 0
    )
    expect(await store.loadLookup(7)).toEqual({
      status: 'found',
      lookup: {
        musicId: 7,
        animeMalId: 1,
        title: 'Tank!',
        type: 'OP',
        sequence: 2,
        artists: ['The Seatbelts'],
      },
    })
  })
})

describe('createMusicDbStore.persist', () => {
  test('saves the planned rows through the ingestion upsert', async () => {
    const saved: unknown[] = []
    const store = createMusicDbStore(fakeDb([[], []]), async (r) => {
      saved.push(r)
      return 0
    })
    await store.persist(7, [source()])
    expect(saved).toEqual([
      [
        {
          musics: [],
          animeMusics: [],
          musicArtists: [],
          musicVersions: [{ musicId: 7, version: 1, versionId: 10 }],
          musicResolutions: [
            {
              musicVersionId: 10,
              songId: 100,
              resolution: '1080',
              audioUrl: 'a.ogg',
              videoUrl: null,
            },
          ],
        },
      ],
    ])
  })

  test('writes nothing when the version belongs to another track', async () => {
    const saved: unknown[] = []
    const store = createMusicDbStore(
      fakeDb([[{ id: 10, musicId: 99 }], []]),
      async (r) => {
        saved.push(r)
        return 0
      }
    )
    await store.persist(7, [source()])
    expect(saved).toEqual([])
  })

  test('skips the DB entirely for sources without ids', async () => {
    const saved: unknown[] = []
    const store = createMusicDbStore(fakeDb([]), async (r) => {
      saved.push(r)
      return 0
    })
    await store.persist(7, [
      source({ songId: undefined, versionId: undefined }),
    ])
    expect(saved).toEqual([])
  })
})
