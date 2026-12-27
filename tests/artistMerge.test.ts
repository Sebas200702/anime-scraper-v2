import { describe, expect, test } from 'bun:test'
import {
  creditParts,
  parseName,
  sameName,
} from '../src/libs/artist-merge/names.js'
import { buildPlan } from '../src/libs/artist-merge/plan.js'
import type { ArtistRow } from '../src/types/artistMerge.js'

const row = (
  id: number,
  name: string,
  more: Partial<ArtistRow> = {}
): ArtistRow => ({
  id,
  name,
  malId: null,
  songs: 1,
  anime: [1],
  themesPersonId: null,
  natives: [],
  aliases: [],
  ...more,
})

describe('names', () => {
  test('romanizations and word order are one name', () => {
    expect(sameName('Shouta Aoi', 'Aoi Shōta')).toBe(true)
    expect(sameName('Masami Okui', 'Masami')).toBe(false)
  })

  test('only notes that name the same artist are stripped', () => {
    expect(parseName('Shouta Aoi (CV: Shouta Aoi)').base).toBe('Shouta Aoi')
    expect(parseName('Alya (CV: Sumire Uesaka)').base).toBe(
      'Alya (CV: Sumire Uesaka)'
    )
    expect(parseName('T.M.Revolution (HD Remaster eps 38-50)').base).toBe(
      'T.M.Revolution'
    )
    expect(parseName("Kalafina (The Spider's Intention)").base).toBe(
      "Kalafina (The Spider's Intention)"
    )
    expect(parseName('Hina Aoki (青木陽菜)')).toEqual({
      base: 'Hina Aoki',
      native: '青木陽菜',
    })
  })

  test('a character credit is not a collaboration', () => {
    expect(creditParts('A feat. B')).toEqual(['A', 'B'])
    expect(creditParts('Alya (CV: Sumire Uesaka)')).toHaveLength(1)
  })
})

describe('plan', () => {
  test('keeps the row with a MAL id and merges exact matches', () => {
    const plan = buildPlan(
      [
        row(1, 'Mamoru Miyano', { malId: 65, natives: ['宮野真守'], songs: 9 }),
        row(2, '宮野真守', { themesPersonId: 65 }),
        row(3, 'Miyano Mamoru', { songs: 40 }),
      ],
      []
    )
    const keep = { id: 1, name: 'Mamoru Miyano', malId: 65 }
    const drop = (id: number, evidence: string) =>
      expect.objectContaining({ id, evidence })
    expect(plan.merges).toEqual([
      {
        keep,
        drop: [drop(2, 'native name, shared anime')],
        source: 'evidence',
      },
      // Row 3 has nothing outside its name: it is reported, not merged.
      {
        keep,
        drop: [drop(3, 'same name, shared anime')],
        source: 'name_only',
      },
    ])
    expect(plan.doubts).toEqual([])
  })

  test('two MAL ids, other names and no shared anime stay apart', () => {
    const plan = buildPlan(
      [
        row(1, 'Aki', { malId: 1, themesPersonId: null }),
        row(2, 'Aki', { malId: 2 }),
        row(3, 'EXiNA', { themesPersonId: 1 }),
        row(4, 'Aki', { anime: [9], themesPersonId: 1 }),
      ],
      []
    )
    expect(plan.merges).toEqual([])
    expect(plan.doubts.map((d) => d.row.id).sort()).toEqual([2, 3, 4])
  })

  test('collaborations link to their artists; members are not merged', () => {
    const themes = [
      { id: 1, names: ['Band'], malIds: [5], anime: [1], memberIds: [2] },
      { id: 2, names: ['Solo'], malIds: [6], anime: [1], memberIds: [] },
    ]
    const plan = buildPlan(
      [
        row(1, 'Band', { malId: 5, songs: 9 }),
        row(2, 'Solo', { themesPersonId: 5 }),
        row(3, 'Band feat. Solo', { themesPersonId: 5 }),
      ],
      themes
    )
    expect(plan.merges).toEqual([])
    expect(plan.members.map((m) => [m.group.id, m.member.id])).toEqual([[1, 2]])
    expect(plan.collabs).toEqual([
      {
        row: { id: 3, name: 'Band feat. Solo', malId: null },
        parts: [
          { id: 1, name: 'Band', malId: 5 },
          { id: 2, name: 'Solo', malId: null },
        ],
      },
    ])
  })

  test('rows without outside evidence are their own class', () => {
    const plan = buildPlan([row(1, 'Aoi Teshima'), row(2, 'Teshima Aoi')], [])
    expect(plan.merges[0]?.source).toBe('name_only')
  })

  test('an AnimeThemes name matches the whole stored name only', () => {
    const themes = [
      { id: 1, names: ['Shiyui'], malIds: [], anime: [1], memberIds: [] },
    ]
    const plan = buildPlan(
      [row(1, 'Shiyui'), row(2, 'Shiyui (シユイ)'), row(3, 'SHIYUI')],
      themes
    )
    expect(plan.merges.map((g) => [g.source, g.drop.map((d) => d.id)])).toEqual(
      [
        ['evidence', [3]],
        ['name_only', [2]],
      ]
    )
  })

  test('evidence outweighs a kana reading in parentheses', () => {
    const rows = [
      row(1, 'Yui Ninomiya', { malId: 7, natives: ['にのみや ゆい'] }),
      row(2, 'Yui Ninomiya (ニノミヤユイ)', { themesPersonId: 7 }),
      row(3, 'Yui Ninomiya (二宮唯)'),
    ]
    const plan = buildPlan(rows, [])
    expect(plan.merges.map((g) => [g.source, g.drop.map((d) => d.id)])).toEqual(
      [['evidence', [2]]]
    )
    expect(plan.doubts.map((d) => d.row.id)).toEqual([3])
  })

  test('a row known by name only does not take over a group', () => {
    const plan = buildPlan(
      [
        row(1, 'Kecak', { songs: 2 }),
        row(2, 'Kecak', { themesPersonId: 5 }),
        row(3, 'Kecak', { songs: 1, malId: 5, anime: [1] }),
        row(4, 'Kecak', { songs: 90, malId: null }),
      ],
      []
    )
    expect(plan.merges[0]).toMatchObject({
      keep: { id: 3 },
      drop: [{ id: 2 }],
      source: 'evidence',
    })
    expect(plan.merges[1]?.source).toBe('name_only')
  })

  test('a note on a row outside evidence joins is the same artist', () => {
    const plan = buildPlan(
      [
        row(1, 'supercell', { malId: 4, songs: 9 }),
        row(2, 'supercell (noitaminA rebroadcast)', { themesPersonId: 4 }),
        row(3, 'supercell (Netflix)'),
        row(4, 'Alya (CV: supercell)', { themesPersonId: 4 }),
      ],
      []
    )
    expect(plan.merges.map((g) => [g.source, g.drop.map((d) => d.id)])).toEqual(
      [['evidence', [2]]]
    )
  })

  test('a member is never merged, its own variants are', () => {
    const themes = [
      { id: 1, names: ['Band'], malIds: [5], anime: [1], memberIds: [2] },
      { id: 2, names: ['Solo'], malIds: [], anime: [1], memberIds: [] },
    ]
    const plan = buildPlan(
      [
        row(1, 'Band', { malId: 5, songs: 9, natives: ['独唱'] }),
        row(2, 'Solo', { themesPersonId: 5, songs: 3 }),
        row(3, 'Solo (独唱)', { themesPersonId: 5 }),
      ],
      themes
    )
    expect(plan.members.map((m) => [m.group.id, m.member.id])).toEqual([[1, 2]])
    expect(
      plan.merges.map((g) => [g.keep.id, g.drop.map((d) => d.id)])
    ).toEqual([[2, [3]]])
  })

  test('a member row no evidence joins stays out of the group too', () => {
    const themes = [
      { id: 1, names: ['Band'], malIds: [5], anime: [1, 2], memberIds: [2] },
      { id: 2, names: ['Solo'], malIds: [], anime: [1], memberIds: [] },
    ]
    const plan = buildPlan(
      [
        row(1, 'Band', {
          malId: 5,
          songs: 9,
          natives: ['独唱'],
          anime: [1, 2],
        }),
        row(2, 'Solo', { themesPersonId: 5 }),
        row(3, 'Solo (独唱)', { anime: [2] }),
      ],
      themes
    )
    expect(plan.merges).toEqual([])
  })

  test('a featuring note is a collaboration', () => {
    expect(creditParts('Pain (featuring Ken & Teru from Crossfaith)')).toEqual([
      'Pain',
      'Ken',
      'Teru',
    ])
  })

  test('a bare given name is never enough', () => {
    const rows = [
      row(1, 'Masami Okui', { malId: 9, aliases: ['Masami'] }),
      row(2, 'Masami', { themesPersonId: 9 }),
      row(3, '雅美', { themesPersonId: 9 }),
    ]
    rows[0]!.natives = ['奥井 雅美']
    const plan = buildPlan(rows, [])
    expect(plan.merges).toEqual([])
    expect(plan.doubts.map((d) => d.reason)).toEqual([
      'a bare part of a name is never enough',
      'a bare part of a name is never enough',
    ])
  })

  test('one full name is one artist, whatever short alias it has', () => {
    const plan = buildPlan(
      [
        row(1, 'Johnny’s WEST', { malId: 3, natives: ['WEST.'] }),
        row(2, "Johnny's West", { themesPersonId: 3 }),
      ],
      []
    )
    expect(plan.merges[0]?.drop.map((d) => d.id)).toEqual([2])
  })

  test('a stage name listed as a group stays apart, with no membership', () => {
    const themes = [
      { id: 1, names: ['AiM'], malIds: [], anime: [1], memberIds: [2] },
      { id: 2, names: ['Ai Maeda'], malIds: [4], anime: [1], memberIds: [] },
    ]
    const plan = buildPlan(
      [
        row(1, 'Ai Maeda', { malId: 4, aliases: ['AiM'], songs: 9 }),
        row(2, 'AiM', { themesPersonId: 4 }),
      ],
      themes
    )
    expect(plan.members).toEqual([])
    expect(plan.merges).toEqual([])
    expect(plan.unlinks.map((u) => [u.group.id, u.member.id])).toEqual([[2, 1]])
  })
})
