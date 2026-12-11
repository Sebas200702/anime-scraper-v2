import { describe, expect, test } from 'bun:test'
import { planMusicPersist } from '../../src/libs/music-providers/persist-plan.js'
import type { NormalizedMusicSource } from '../../src/libs/music-providers/types.js'

const src = (
  o: Partial<NormalizedMusicSource> = {}
): NormalizedMusicSource => ({
  provider: 'animethemes',
  kind: 'full',
  audioUrl: 'a.ogg',
  videoUrl: 'v.webm',
  resolution: '1080',
  songId: 100,
  versionId: 10,
  version: 1,
  ...o,
})

describe('planMusicPersist', () => {
  test('builds one version and one resolution row for a new hit', () => {
    const plan = planMusicPersist(7, [src()], {
      versionOwner: new Map(),
      resolutionVersion: new Map(),
    })
    expect(plan.versions).toEqual([{ musicId: 7, version: 1, versionId: 10 }])
    expect(plan.resolutions).toEqual([
      {
        musicVersionId: 10,
        songId: 100,
        resolution: '1080',
        audioUrl: 'a.ogg',
        videoUrl: 'v.webm',
      },
    ])
  })

  test('never reassigns a version owned by another track', () => {
    const plan = planMusicPersist(7, [src()], {
      versionOwner: new Map([[10, 99]]),
      resolutionVersion: new Map(),
    })
    expect(plan).toEqual({ versions: [], resolutions: [] })
  })

  test('does not rewrite a (song, resolution) stored under another version', () => {
    const plan = planMusicPersist(7, [src()], {
      versionOwner: new Map(),
      resolutionVersion: new Map([['100:1080', 55]]),
    })
    expect(plan.resolutions).toEqual([])
  })

  test('skips sources without ids or urls and clips; never duplicates keys', () => {
    const plan = planMusicPersist(
      7,
      [
        src(),
        src(),
        src({ songId: undefined }),
        src({ versionId: undefined }),
        src({ audioUrl: undefined, videoUrl: undefined, songId: 101 }),
        src({ kind: 'clip', songId: 102 }),
      ],
      { versionOwner: new Map(), resolutionVersion: new Map() }
    )
    expect(plan.versions).toHaveLength(1)
    expect(plan.resolutions.map((r) => r.songId)).toEqual([100])
  })
})
