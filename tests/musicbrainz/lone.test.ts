import { describe, expect, test } from 'bun:test'
import { hasClue, isDistinctive } from '../../src/libs/musicbrainz/lone.js'
import { artist } from './fixtures.js'

const named = (name: string, type = 'Person') =>
  artist('a', { name, 'sort-name': name, type })
const about = {
  musician: true,
  group: false,
  anime: false,
  country: null,
  inception: null,
}

describe('isDistinctive', () => {
  test('a full western name or a distinctive group name', () => {
    expect(isDistinctive('Julian Lennon', named('Julian Lennon'))).toBe(true)
    const band = named('coffin princess', 'Group')
    expect(isDistinctive('coffin princess', band)).toBe(true)
  })

  test('single words and personal names in Han stay doubtful', () => {
    expect(isDistinctive('Kanako', named('Kanako'))).toBe(false)
    expect(isDistinctive('LOVERS', named('Lovers', 'Group'))).toBe(false)
    expect(isDistinctive('鈴木康夫', named('鈴木康夫'))).toBe(false)
    expect(isDistinctive('Ishikawa Masatoshi', named('石川雅敏'))).toBe(false)
    expect(isDistinctive('Xu Meng', named('Meng Xu'))).toBe(false)
  })
})

describe('hasClue', () => {
  const born = artist('a', { 'life-span': { begin: '1963' }, country: 'GB' })

  test('a musician of a compatible period, or an anime link', () => {
    expect(hasClue('Julian Lennon', [1996], born, about)).toBe(true)
    expect(hasClue('Julian Lennon', [], born, { ...about, anime: true })).toBe(
      true
    )
  })

  test('not without a period, a music role or a fitting country', () => {
    expect(hasClue('Julian Lennon', [], born, about)).toBe(false)
    expect(hasClue('Julian Lennon', [1965], born, about)).toBe(false)
    expect(
      hasClue('Julian Lennon', [1996], born, { ...about, musician: false })
    ).toBe(false)
    expect(hasClue('ジュリアン', [1996], born, about)).toBe(false)
  })
})
