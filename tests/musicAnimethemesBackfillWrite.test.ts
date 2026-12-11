import { describe, expect, test } from 'bun:test'
import { planInserts } from '../src/libs/music/animethemesBackfill/plan.js'
import type {
  Match,
  StoredState,
} from '../src/libs/music/animethemesBackfill/types.js'

const match = (trackId: number, themeId: number): Match => ({
  trackId,
  animeId: 1,
  theme: {
    id: themeId,
    type: 'OP',
    sequence: 1,
    title: 't',
    entries: [
      {
        id: themeId * 10,
        version: 1,
        videos: [
          {
            id: themeId * 100,
            resolution: '1080',
            audioUrl: `https://a.animethemes.moe/${themeId}.ogg`,
            videoUrl: `https://v.animethemes.moe/${themeId}.webm`,
          },
        ],
      },
    ],
  },
})
const emptyState = (): StoredState => ({
  versionOwner: new Map(),
  resolutionKeys: new Set(),
})
const apply = (
  state: StoredState,
  plan: ReturnType<typeof planInserts>
): void => {
  for (const v of plan.versions) state.versionOwner.set(v.versionId, v.musicId)
  for (const r of plan.resolutions)
    state.resolutionKeys.add(`${r.songId}:${r.resolution}`)
}

describe('planInserts', () => {
  test('builds version and resolution rows for the existing track id', () => {
    const plan = planInserts([match(7, 5)], emptyState())
    expect(plan.versions).toEqual([{ musicId: 7, version: 1, versionId: 50 }])
    expect(plan.resolutions).toEqual([
      {
        musicVersionId: 50,
        songId: 500,
        resolution: '1080',
        audioUrl: 'https://a.animethemes.moe/5.ogg',
        videoUrl: 'https://v.animethemes.moe/5.webm',
      },
    ])
    expect(plan.tracks).toEqual([7])
  })

  test('second run inserts 0', () => {
    const state = emptyState()
    const first = planInserts([match(7, 5), match(8, 6)], state)
    expect(first.resolutions).toHaveLength(2)
    apply(state, first)
    const second = planInserts([match(7, 5), match(8, 6)], state)
    expect(second.versions).toEqual([])
    expect(second.resolutions).toEqual([])
    expect(second.tracks).toEqual([])
  })

  test('skips a version already owned by another track (never steals it)', () => {
    const state = emptyState()
    state.versionOwner.set(50, 999)
    const plan = planInserts([match(7, 5)], state)
    expect(plan.versions).toEqual([])
    expect(plan.resolutions).toEqual([])
    expect(plan.conflicts).toEqual([7])
  })

  test('adds only the missing resolution when the version already exists', () => {
    const state = emptyState()
    state.versionOwner.set(50, 7)
    const plan = planInserts([match(7, 5)], state)
    expect(plan.versions).toEqual([])
    expect(plan.resolutions).toHaveLength(1)
  })
})
