import { describe, expect, test } from 'bun:test'
import {
  mapAgency,
  startContradicted,
} from '../src/libs/entity-facts/corrections.js'
import {
  isHandle,
  readAgency,
  readValue,
} from '../src/libs/entity-facts/values.js'

describe('years active', () => {
  test('a start later than the first credit is not shown to be true', () => {
    expect(startContradicted(2012, 1989, [2007, 2012])).toBe(true)
    expect(startContradicted(2012, 1989, [2011, 2015])).toBe(false)
    expect(startContradicted(2012, null, [])).toBe(false)
  })

  test('credits before birth plus five years are ignored', () => {
    expect(startContradicted(2012, 1989, [1980, 2013])).toBe(false)
    expect(startContradicted(2012, null, [1980])).toBe(true)
  })
})

describe('agencies', () => {
  const names = new Map([
    ['Ken Production', 20],
    ['Aoni Production', 40],
    ['Atomic Monkey', 9],
    ['Stay Luck', 3],
  ])

  test('a handle or domain is not a name', () => {
    for (const value of ['aoni', 'atomicmonkey.jp', '@Maseki', 'stay-luck'])
      expect(isHandle(value)).toBe(true)
    for (const value of ['Aoni Production', 'Amuse', '青二プロダクション'])
      expect(isHandle(value)).toBe(false)
    expect(readAgency('kenproduction')).toBeNull()
  })

  test('it maps to the name the database already has, or to nothing', () => {
    expect(mapAgency('kenproduction', names)).toBe('Ken Production')
    expect(mapAgency('aoni', names)).toBe('Aoni Production')
    expect(mapAgency('atomicmonkey.jp', names)).toBe('Atomic Monkey')
    expect(mapAgency('@stay-luck.com', names)).toBe('Stay Luck')
    expect(mapAgency('ina', names)).toBeNull()
    expect(isHandle('Wise.ne.jp')).toBe(true)
    expect(mapAgency('atomicmonkey.ne.jp', names)).toBe('Atomic Monkey')
  })
})

describe('stray values', () => {
  test('unbalanced quotes go, balanced ones stay', () => {
    expect(readValue('" Cadin')).toBe('Cadin')
    expect(readValue('the nickname of "Prince of Ice')).toBe(
      'the nickname of Prince of Ice'
    )
    expect(readValue('The "Ace"')).toBe('The "Ace"')
  })

  test('a former remark drops the value, a present one is removed', () => {
    for (const value of [
      'Goblin (formally)',
      'Apollo Familia (past)',
      'Babyls Watchdog (retired)',
      '81 Produce (final affiliation)',
    ])
      expect(readValue(value)).toBeNull()
    expect(readValue('Aoki Family (currently)')).toBe('Aoki Family')
    expect(readValue('Human (Cyborg)')).toBe('Human (Cyborg)')
  })

  test('a glued label is cut off', () => {
    expect(readValue('Amazoness Height: 175 cm (5\'9")')).toBe('Amazoness')
    expect(readValue('HumanHeight: 164 cm (5\'5")')).toBe('Human')
  })
})
