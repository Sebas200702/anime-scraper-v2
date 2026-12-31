/** Without an event, a quoted title plus shared words joins one news. */
import { describe, expect, test } from 'bun:test'
import { type Signal, sameStory } from '../../src/libs/news/group.js'

const signal = (
  sourceId: string,
  title: string,
  extra: Partial<Signal> = {}
): Signal => ({ sourceId, title, type: 'announcement', entities: [], ...extra })

const ann = signal(
  'ann',
  "Monogatari Off & Monster Season Anime Gets New 'Yoimonogatari' Episode"
)
const mal = signal(
  'mal',
  "'Monogatari Series: Off & Monster Season' New Episode 'Yoimonogatari: Mayoi Snail' in Production"
)

const apart = (a: string, b: string, extra: Partial<Signal> = {}) => {
  const [x, y] = [signal('ann', a), signal('mal', b, extra)]
  expect(sameStory(x, y)).toBe(0)
  expect(sameStory(y, x)).toBe(0)
}

describe('news: grouping by quoted title', () => {
  test('one news in two outlets is one story', () => {
    expect(sameStory(ann, mal)).toBeGreaterThan(0)
    expect(sameStory(mal, ann)).toBeGreaterThan(0)
  })

  test('curly and double quotes count too', () => {
    const curly = { ...ann, title: ann.title.replace(/'(Y\w+)'/, '‘$1’') }
    const double = { ...mal, title: mal.title.replace(/'/g, '"') }
    expect(sameStory(curly, double)).toBeGreaterThan(0)
  })

  test('the same work with different news stays apart', () => {
    apart(
      "'Glass Harbor' Anime Reveals New Trailer",
      "'Glass Harbor' Manga Ends in February"
    )
  })

  test('two episodes of one series stay apart', () => {
    const series = "'Paper Falcon Night Season' New Episode"
    apart(
      `${series} 'Winter Owl' in Production`,
      `${series} 'Summer Crow' in Production`
    )
    apart(
      "'Winter: Owl' Episode Listed for Paper Falcon Night",
      "Paper Falcon Night Reveals 'Winter: Crow' Episode, Staff, Poster"
    )
  })

  test('the same outlet twice stays apart', () => {
    expect(sameStory(ann, { ...mal, sourceId: 'ann' })).toBe(0)
  })

  test('different numbers stay apart', () => {
    const rest = 'Box Set Ships With Bonus Booklet Poster'
    apart(
      `'Tin Garden' Volume 4 ${rest}`,
      `'Tin Garden: Dawn' Volume 5 ${rest}`
    )
    apart(
      `'Tin Garden' Season 2 ${rest}`,
      `'Tin Garden: Dawn' Season 3 ${rest}`
    )
    apart(
      `'Tin Garden' Box Set Bonus`,
      `'Tin Garden: Dawn' Part 3 Box Set Bonus With Extra Poster`
    )
  })

  test('two confirmed works or unlike types stay apart', () => {
    expect(
      sameStory(
        { ...ann, entities: ['anime:1'] },
        { ...mal, entities: ['anime:2'] }
      )
    ).toBe(0)
    expect(
      sameStory({ ...ann, type: 'cast' }, { ...mal, type: 'obituary' })
    ).toBe(0)
  })

  test('a shared quoted title alone is not enough', () => {
    apart("'Copper Moon' Episode Listed", "'Copper Moon' Stage Play Cast")
  })
})
