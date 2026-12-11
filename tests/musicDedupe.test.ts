import { describe, expect, test } from 'bun:test'
import {
  MAX_GROUP_SIZE,
  buildGroups,
  pickSurvivor,
} from '../src/libs/music/dedupe/groups.js'
import { artistKeys, titleKey } from '../src/libs/music/dedupe/normalize.js'
import type { TrackRow } from '../src/libs/music/dedupe/types.js'

const track = (over: Partial<TrackRow> & { id: number }): TrackRow => ({
  title: 'Song',
  type: 'OP',
  artists: ['Artist'],
  animeIds: [1],
  media: 0,
  streams: 0,
  versions: 0,
  ...over,
})

describe('titleKey', () => {
  test('strips a trailing feat. part', () => {
    expect(titleKey('LOST IN PARADISE feat. AKLO')).toBe(
      titleKey('LOST IN PARADISE')
    )
  })
  test('strips ft., featuring and bracketed feat/with', () => {
    expect(titleKey('ALI ft. AKLO')).toBe(titleKey('ALI'))
    expect(titleKey('Song featuring X')).toBe(titleKey('Song'))
    expect(titleKey('Song (feat. X)')).toBe(titleKey('Song'))
    expect(titleKey('Song [with X]')).toBe(titleKey('Song'))
  })
  test('punctuation is ignored', () => {
    expect(titleKey('1, 2, 3 Day')).toBe(titleKey('1.2.3 Day'))
  })
  test('keeps CJK and kana letters', () => {
    expect(titleKey('廻廻奇譚')).toBe('廻廻奇譚')
    expect(titleKey('さよならエレジー!')).toBe('さよならエレジー')
  })
  test('bare "with" inside a title is kept', () => {
    expect(titleKey('Dance with the Devil')).toBe('dancewiththedevil')
  })
})

describe('artistKeys', () => {
  test('cuts at feat./&/, and normalizes', () => {
    expect(artistKeys('Eve feat. Suis')).toEqual(['eve'])
    expect(artistKeys('A & B')).toEqual(['a'])
    expect(artistKeys('Foo, Bar')).toEqual(['foo'])
  })
  test('empty for blank names', () => {
    expect(artistKeys('  ')).toEqual([])
  })
})

describe('buildGroups', () => {
  test('groups same title + artist + type across anime', () => {
    const { groups } = buildGroups([
      track({ id: 1, title: 'Xx feat. Y', animeIds: [10] }),
      track({ id: 2, title: 'Xx', animeIds: [20] }),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.kind).toBe('cross-anime')
  })
  test('same anime is classified same-anime', () => {
    const { groups } = buildGroups([
      track({ id: 1, animeIds: [10] }),
      track({ id: 2, animeIds: [10] }),
    ])
    expect(groups[0]?.kind).toBe('same-anime')
  })
  test('never groups OP with ED', () => {
    const { groups } = buildGroups([
      track({ id: 1, type: 'OP' }),
      track({ id: 2, type: 'ED' }),
    ])
    expect(groups).toHaveLength(0)
  })
  test('any overlapping artist matches; disjoint does not', () => {
    const a = track({ id: 1, artists: ['Foo', 'Bar'] })
    const b = track({ id: 2, artists: ['bar'] })
    const c = track({ id: 3, artists: ['Zed'] })
    const { groups } = buildGroups([a, b, c])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.tracks.map((t) => t.id)).toEqual([1, 2])
  })
  test('skips short keys and tracks without artist', () => {
    const { groups } = buildGroups([
      track({ id: 1, title: 'A' }),
      track({ id: 2, title: 'a!' }),
      track({ id: 3, artists: [] }),
      track({ id: 4, artists: [] }),
    ])
    expect(groups).toHaveLength(0)
  })
  test('groups larger than the cap are suspicious, not mergeable', () => {
    const many = Array.from({ length: MAX_GROUP_SIZE + 1 }, (_, i) =>
      track({ id: i + 1 })
    )
    const { groups, suspicious } = buildGroups(many)
    expect(groups).toHaveLength(0)
    expect(suspicious).toHaveLength(1)
    expect(suspicious[0]?.tracks).toHaveLength(MAX_GROUP_SIZE + 1)
  })
})

describe('pickSurvivor', () => {
  test('most media + streams + versions wins', () => {
    const s = pickSurvivor([
      track({ id: 1, media: 1 }),
      track({ id: 2, media: 1, streams: 1, versions: 1 }),
    ])
    expect(s.id).toBe(2)
  })
  test('tie keeps the lower id', () => {
    const s = pickSurvivor([track({ id: 9 }), track({ id: 3 })])
    expect(s.id).toBe(3)
  })
})
