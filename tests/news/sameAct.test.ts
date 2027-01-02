/** Two outlets, one act about one subject: one story. */
import { describe, expect, test } from 'bun:test'
import { pair, read, score } from './actSignals.js'

describe('news: same act, one story', () => {
  test.each<[string, string, string]>([
    [
      '188+193 marriage',
      'Voice Actor Junya Enoki Announces Marriage to TV Tokyo Announcer Yuka Takezaki',
      'Voice Actor Junya Enoki Announces Marriage',
    ],
    [
      '200+202 new game, a year in one of them',
      'The Quintessential Quintuplets Franchise Reveals 10th Anniversary Visual, New Game in Development',
      'The Quintessential Quintuplets Announces New Game for 2027, Reveals Manga’s 10th Anniversary Visual',
    ],
    [
      '98+125 hiatus',
      'Pop Band fhána Announces Hiatus Following April 2027 Concert',
      'fhána Band to Go on Hiatus After April 2027',
    ],
    [
      '108+111 one platform streams one title',
      'HIDIVE to Exclusively Stream Tsugumi Project Starting January 7',
      'HIDIVE to Stream Tsugumi Project Anime',
    ],
    [
      '99+102 return to one day',
      'Psyren Anime Returns March 28, 2027 With Three New Episodes',
      'Psyren TV Anime Delays Episodes 11-13 to March 28',
    ],
    [
      '94+130 final arc',
      'Under Ninja Manga Goes on 3-Month Hiatus to Prepare for Final Arc',
      'Under Ninja Manga to Enter Final Arc in March After 3-Month Hiatus',
    ],
    [
      '100+126 takedown',
      'Sony Takes Down 103-Minute Demon Slayer AI Film From YouTube, X Upload Also Disabled',
      'Variety: Sony Removes 103-Minute Unofficial AI-Generated Demon Slayer Video',
    ],
  ])('%s', (_, a, b) => {
    expect(pair(a, b)).toBeGreaterThan(0)
  })

  test('179+180+181 one new episode, quoted in one headline', () => {
    const teaser = read(
      'animeCorner',
      'Monogatari Series Announces New Yoimonogatari: Mayoi Snail Episode With Teaser Trailer',
      'trailer'
    )
    const mal = read(
      'mal',
      "'Monogatari Series: Off & Monster Season' New Episode 'Yoimonogatari: Mayoi Snail' in Production",
      'announcement',
      ['anime:61968']
    )
    expect(score(teaser, mal)).toBeGreaterThan(0)
    const another = read(
      'ann',
      'Monogatari Returns on December 31 With New Karen Ogre Anime Episode'
    )
    expect(score(another, mal)).toBe(0)
    expect(score({ ...another, sourceId: 'mal' }, teaser)).toBe(0)
  })

  test('97+101 one project, linked to two entries of the franchise', () => {
    const mal = read(
      'mal',
      "New 'Gridman' Anime Project Announced",
      'announcement',
      ['anime:37760']
    )
    const ann = read(
      'ann',
      "Gridman Universe Announces 'Next Gridman Project' Anime",
      'announcement',
      ['anime:50587']
    )
    expect(score(mal, ann)).toBeGreaterThan(0)
    const other = {
      ...ann,
      title: ann.title.replace(/Next Gridman/, 'Dynazenon'),
    }
    expect(score(mal, other)).toBe(0)
  })

  test('a spaced and a joined name are one work', () => {
    const a = read(
      'animeCorner',
      "Kyoto Animation's RuriDragon Anime Reveals Teaser Visual, Fall 2027 Premiere, Main Cast & Staff"
    )
    const b = read(
      'mal',
      "'Ruri Dragon' Reveals Lead Cast, Main Staff, Teaser Promo, Fall 2027 Premiere"
    )
    expect(score(a, b)).toBeGreaterThan(0)
  })
})
