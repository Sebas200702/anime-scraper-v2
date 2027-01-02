/** A closed story takes a news only when it surely is the same one. */
import { describe, expect, test } from 'bun:test'
import { isTold } from '../../src/libs/news/told.js'
import { read } from './actSignals.js'

const HOUR = 3_600_000
const told = (a: string, b: string, hours: number) =>
  isTold(read('ann', a), read('mal', b), hours * HOUR)

const DEATH = 'Horror Manga Creator Hideshi Hino Dies at 80'

describe('news: a news already told', () => {
  test('a death 58 hours later (49 -> 123)', () => {
    expect(told(DEATH, DEATH, 58)).toBe(true)
  })

  test('a premiere 7 hours later (95 -> 103)', () => {
    const a =
      "'Ruri Dragon' Reveals Lead Cast, Main Staff, Teaser Promo, Fall 2027 Premiere"
    const b =
      'RuriDragon TV Anime Reveals Main Cast, Staff, Fall Debut in Teaser Video'
    expect(told(a, b, 7)).toBe(true)
  })

  test('a second trailer is a follow-up after a day, either way', () => {
    const trailer = 'Copper Moon Anime Reveals New Trailer'
    expect(told(trailer, trailer, 24)).toBe(true)
    expect(told(trailer, trailer, 25)).toBe(false)
    expect(told(trailer, trailer, -25)).toBe(false)
  })

  test('likeness and a shared work alone are not sure', () => {
    const a = 'Glass Owls Collaboration Cafe Opens in Tokyo Station'
    const b = 'Glass Owls Collaboration Cafe Opens in Osaka Station'
    expect(told(a, b, 1)).toBe(false)
    const linked = (sourceId: string, title: string) =>
      read(sourceId, title, 'announcement', ['anime:1'])
    expect(
      isTold(
        linked('ann', 'Copper Moon Unveils Visual'),
        linked('mal', 'Copper Moon Opens Exhibition'),
        0
      )
    ).toBe(false)
  })
})
