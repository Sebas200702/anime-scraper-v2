import { describe, expect, test } from 'bun:test'
import { planMusicTwins } from '../src/shared/musicTwins.js'
import {
  type ExistingAnilistCharacter,
  reconcileAnilistCharacter,
} from '../src/utils/anilistCast.js'

describe('planMusicTwins (S6: anime + tipo + título normalizado)', () => {
  const real = { animeId: 1, id: 500, type: 'OP', title: 'Nagareboshi' }

  test('empareja la gemela sintética del mismo anime y tipo', () => {
    const pairs = planMusicTwins(
      [real],
      [{ animeId: 1, id: 1_000_000_007, type: 'OP', title: '  NAGAREBOSHI ' }]
    )
    expect(pairs).toEqual([{ animeId: 1, twinId: 1_000_000_007, realId: 500 }])
  })

  test('título con grupos entre paréntesis y puntuación sigue emparejando', () => {
    const pairs = planMusicTwins(
      [real],
      [
        {
          animeId: 1,
          id: 1_000_000_009,
          type: 'OP',
          title: 'Nagare-boshi (流れ星)',
        },
      ]
    )
    expect(pairs).toHaveLength(1)
  })

  test('otro tipo, otro anime o título distinto no se funden', () => {
    const existing = [
      { animeId: 1, id: 1_000_000_001, type: 'ED', title: 'Nagareboshi' },
      { animeId: 2, id: 1_000_000_002, type: 'OP', title: 'Nagareboshi' },
      { animeId: 1, id: 1_000_000_003, type: 'OP', title: 'Otra' },
    ]
    expect(planMusicTwins([real], existing)).toEqual([])
  })

  test('una fila real existente no es gemela; las entrantes sintéticas se ignoran', () => {
    expect(
      planMusicTwins(
        [real, { ...real, id: 1_000_000_050 }],
        [{ animeId: 1, id: 600, type: 'OP', title: 'Nagareboshi' }]
      )
    ).toEqual([])
  })
})

describe('reconcileAnilistCharacter (S6: por anilist_id antes de acuñar)', () => {
  const existing: ExistingAnilistCharacter[] = [
    { anilistId: 77, characterId: 1_000_000_077 },
    { anilistId: 77, characterId: 4321 },
    { anilistId: 88, characterId: 1_000_000_088 },
  ]

  test('gana la fila real de MAL sobre la sintética', () => {
    expect(reconcileAnilistCharacter(77, existing)).toEqual({
      characterId: 4321,
      synthetic: false,
    })
  })

  test('solo hay sintética → se conserva el id sintético', () => {
    expect(reconcileAnilistCharacter(88, existing)).toEqual({
      characterId: 1_000_000_088,
      synthetic: true,
    })
  })

  test('sin fila existente se acuña 1e9 + id de AniList (política previa)', () => {
    expect(reconcileAnilistCharacter(99, existing)).toEqual({
      characterId: 1_000_000_099,
      synthetic: true,
    })
    expect(reconcileAnilistCharacter(99, [])).toEqual({
      characterId: 1_000_000_099,
      synthetic: true,
    })
  })
})
