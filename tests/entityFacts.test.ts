import { describe, expect, test } from 'bun:test'
import { matchArtists } from '../src/libs/entity-facts/animethemes.js'
import { readBiography } from '../src/libs/entity-facts/biography.js'
import { MAX_PER_KIND, mergeDrafts } from '../src/libs/entity-facts/draft.js'
import { buildFactsQuery } from '../src/libs/entity-facts/query.js'
import { dropShared, profileKey } from '../src/libs/entity-facts/social.js'
import { checkExternalId, readAgency } from '../src/libs/entity-facts/values.js'
import { draftFromClaims } from '../src/libs/entity-facts/wikidata.js'
import type { ItemClaims } from '../src/types/wikidataExtras.js'

const claims = (rows: [string, string, string?, number?][]): ItemClaims => {
  const out: ItemClaims = new Map()
  for (const [prop, value, extra, precision] of rows) {
    const list = out.get(prop) ?? new Map()
    list.set(`${value}|${extra}`, { value, extra, precision })
    out.set(prop, list)
  }
  return out
}

describe('external ids', () => {
  test('keeps bare ids of the agreed formats and drops the rest', () => {
    expect(checkExternalId('imdb', 'nm0000123')).toBe('nm0000123')
    expect(checkExternalId('imdb', 'tt0000123')).toBeNull()
    expect(checkExternalId('tmdb', '12')).toBe('12')
    expect(checkExternalId('tmdb', 'https://tmdb.org/12')).toBeNull()
    expect(checkExternalId('vndb', 's123')).toBe('s123')
    expect(checkExternalId('vndb', 'c123')).toBeNull()
    expect(checkExternalId('fandom', 'naruto:Naruto_Uzumaki')).toBe(
      'naruto:Naruto_Uzumaki'
    )
    expect(checkExternalId('wikidata', 'Q42')).toBe('Q42')
    expect(
      checkExternalId('musicbrainz', 'F27EC8DB-af05-4f36-916e-3d57f91ecf5e')
    ).toBeNull()
  })
})

describe('agency', () => {
  test('is a company name, never an address', () => {
    expect(readAgency('Aoni Production')).toBe('Aoni Production')
    expect(readAgency('81 Produce')).toBe('81 Produce')
    expect(readAgency('https://www.from1-pro.jp/talent')).toBeNull()
    expect(readAgency('1-2-3 Shibuya, Tokyo 150-0002')).toBeNull()
    expect(readAgency('Freelance')).toBeNull()
    expect(readAgency('Sigma Seven (former)')).toBeNull()
  })
})

describe('biography', () => {
  test('staff: only labelled values, hometown is not a birthplace', () => {
    const d = readBiography(
      'staff',
      'Hometown: Osaka, Japan\nDate of Death: April 12, 2016.\nAgency: Aoni Pro\nHobbies & Special Skills: paper-cutting, collecting tea (black, green), and karaoke\nReal name: Secret Person\n\nHe was born in Kyoto and likes cats.'
    )
    expect(d.columns).toEqual({ death_date: '2016-04-12' })
    expect(d.facts.map((f) => [f.kind, f.value])).toEqual([
      ['agency', 'Aoni Pro'],
      ['hobby', 'paper-cutting'],
      ['hobby', 'collecting tea (black, green)'],
      ['hobby', 'karaoke'],
    ])
    expect(d.facts.every((f) => f.source === 'biography')).toBe(true)
  })

  test('staff: social handles as http(s) profile links', () => {
    const d = readBiography(
      'staff',
      'Twitter: @abc_1\npixiv: #936011\nInstagram: @a.b, @c_d\nInstagram (Staff): @staffacc\nYouTube: MaromiCh\nYoutube: UCK1kWU03t9YMCyEIucScclA'
    )
    expect(d.links.map((l) => l.url)).toEqual([
      'https://x.com/abc_1',
      'https://www.pixiv.net/users/936011',
      'https://www.instagram.com/a.b/',
      'https://www.instagram.com/c_d/',
      'https://www.youtube.com/channel/UCK1kWU03t9YMCyEIucScclA',
    ])
  })

  test('character: colours only, spoilers and prose skipped', () => {
    const d = readBiography(
      'character',
      'Hair: Braid, Brown, Short\nEyes: Green\nAffiliation: ~!Akatsuki!~\nOccupation: Student, Idol Trainee (former)\nRace: Human\nLikes: Wine, seafood.\nDebut: Volume 2, Stage 10.'
    )
    expect(d.columns).toEqual({ hair_color: 'Brown', eye_color: 'Green' })
    expect(d.facts.map((f) => [f.kind, f.value])).toEqual([
      ['occupation', 'Student'],
      ['species', 'Human'],
      ['like', 'Wine'],
      ['like', 'seafood'],
      ['first_appearance', 'Volume 2, Stage 10'],
    ])
  })
})

describe('wikidata', () => {
  test('staff: columns, facts and ids from claims', () => {
    const d = draftFromClaims(
      'staff',
      'Q1',
      claims([
        ['native', '山田太郎'],
        ['death', '+2016-04-12T00:00:00Z', undefined, 11],
        ['start', '+1998-00-00T00:00:00Z', undefined, 9],
        ['occupation', 'voice actor'],
        ['education', 'Nihon Kogakuin College'],
        ['tmdb', '12'],
        ['vndb', 'c1'],
      ])
    )
    expect(d.columns).toEqual({
      name_native: '山田太郎',
      death_date: '2016-04-12',
      active_from: 1998,
    })
    expect(d.facts.map((f) => f.kind)).toEqual(['occupation', 'education'])
    expect(d.ids).toEqual([
      { source: 'tmdb', value: '12' },
      { source: 'wikidata', value: 'Q1' },
    ])
  })

  test('a Japanese label is native only for Japanese people', () => {
    const label = [['label_ja', 'スティーヴ']] as [string, string][]
    expect(draftFromClaims('staff', 'Q1', claims(label)).columns).toEqual({})
    expect(
      draftFromClaims('staff', 'Q1', claims([...label, ['japan', 'yes']]))
        .columns
    ).toEqual({ name_native: 'スティーヴ' })
    expect(draftFromClaims('character', 'Q1', claims(label)).columns).toEqual({
      name_kanji: 'スティーヴ',
    })
  })

  test('queries ask for no image and no real or birth name', () => {
    for (const kind of [
      'staff',
      'artist',
      'character',
      'studio',
      'magazine',
    ] as const) {
      const q = buildFactsQuery(kind, 'mal', [1])
      expect(q).not.toMatch(/P18\b|P154\b|P1477\b|P569\b/)
    }
  })
})

describe('sample findings', () => {
  test('an employer is not an agency', () => {
    for (const kind of ['staff', 'artist'] as const)
      expect(buildFactsQuery(kind, 'mal', [1])).not.toContain('P108 ')
  })

  test('unsure values, odd demographics and a Death label', () => {
    expect(
      readBiography('character', 'Debut: Chapter ?, Episode 19').facts
    ).toEqual([])
    expect(readBiography('staff', 'Death: February 21, 2020').columns).toEqual({
      death_date: '2020-02-21',
    })
    expect(
      draftFromClaims(
        'magazine',
        'Q1',
        claims([['demographic', 'hentai manga']])
      ).columns
    ).toEqual({})
  })

  test('a name under another English label is not the character’s', () => {
    const rows: [string, string][] = [
      ['label_ja', 'アーサー'],
      ['label_en', 'Arthur Pencilgon'],
    ]
    expect(
      draftFromClaims('character', 'Q1', claims(rows), 'Amane, Towa').columns
    ).toEqual({})
    expect(
      draftFromClaims('character', 'Q1', claims(rows), 'Pencilgon').columns
    ).toEqual({ name_kanji: 'アーサー' })
  })
})

describe('magazine item', () => {
  test('a magazine keeps its Wikidata item on its own table', () => {
    expect(draftFromClaims('magazine', 'Q1', claims([])).ids).toEqual([
      { source: 'wikidata', value: 'Q1' },
    ])
  })
})

describe('merge', () => {
  test('first source wins a column; kinds are deduplicated and capped', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      kind: 'occupation',
      value: `job ${i}`,
      source: 'wikidata' as const,
    }))
    const merged = mergeDrafts('staff', 'Taro', [
      { columns: { death_date: '2016' }, facts: many, ids: [], links: [] },
      {
        columns: { death_date: '2017' },
        facts: [
          { kind: 'hobby', value: 'Golf', source: 'biography' },
          { kind: 'hobby', value: 'golf', source: 'biography' },
          { kind: 'alias', value: 'taro', source: 'biography' },
        ],
        ids: [],
        links: [],
      },
    ])
    expect(merged.columns.death_date).toBe('2016')
    expect(merged.facts.filter((f) => f.kind === 'occupation')).toHaveLength(
      MAX_PER_KIND
    )
    expect(merged.facts.filter((f) => f.kind === 'hobby')).toEqual([
      { kind: 'hobby', value: 'Golf', source: 'biography', position: 0 },
    ])
    expect(merged.facts.some((f) => f.kind === 'alias')).toBe(false)
  })
})

describe('shared profiles', () => {
  test('a profile claimed by several people is dropped', () => {
    expect(profileKey('http://twitter.com/Abc/')).toBe(
      profileKey('https://x.com/abc')
    )
    const rows = [
      { id: 1, person: 1, url: 'https://x.com/unit', site: 'X' },
      { id: 2, person: 2, url: 'https://x.com/Unit', site: 'X' },
      { id: 3, person: 3, url: 'https://x.com/own', site: 'X' },
      { id: 4, person: 4, url: 'https://x.com/held', site: 'X' },
    ]
    const held = [{ person: 9, url: 'https://twitter.com/held', site: 'X' }]
    expect(dropShared(rows, held).map((r) => r.id)).toEqual([3])
  })

  test('nothing already held, and at most two accounts per site', () => {
    const rows = ['a', 'b', 'c'].map((h) => ({
      id: 1,
      person: 1,
      url: `https://x.com/${h}`,
      site: 'X',
    }))
    const held = [{ person: 1, url: 'https://x.com/A', site: 'X' }]
    expect(dropShared(rows, held).map((r) => r.url)).toEqual([
      'https://x.com/b',
    ])
  })
})

describe('animethemes', () => {
  test('native name, synonyms and members through the known artist ids', () => {
    const node = (id: number, name: string, native: string | null) => ({
      id,
      name: { main: name, native },
      synonyms: [{ text: 'Alt' }],
      members: { edges: [] as { node: { id: number } }[] },
      groups: { edges: [] as { node: { id: number } }[] },
    })
    const group = node(1, 'Band', 'バンド')
    group.members.edges.push({ node: { id: 2 } }, { node: { id: 3 } })
    const out = matchArtists(
      [group, node(2, 'Solo', null), node(3, 'Twin', null)],
      [
        { artistId: 10, animethemesId: 1, hasMalId: false },
        { artistId: 20, animethemesId: 2, hasMalId: true },
        { artistId: 21, animethemesId: 2, hasMalId: false },
        { artistId: 30, animethemesId: 3, hasMalId: false },
        { artistId: 31, animethemesId: 3, hasMalId: false },
      ]
    )
    expect([...out.drafts.keys()]).toEqual([10, 20])
    expect(out.drafts.get(10)?.columns).toEqual({ name_native: 'バンド' })
    expect(out.drafts.get(10)?.facts).toEqual([
      { kind: 'alias', value: 'Alt', source: 'animethemes' },
    ])
    expect(out.members).toEqual([
      { group: 10, member: 20, source: 'animethemes' },
    ])
  })
})
