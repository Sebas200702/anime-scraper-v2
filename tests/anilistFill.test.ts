import { describe, expect, test } from 'bun:test'
import { StopRun, createFillClient } from '../src/libs/anilist-fill/client.js'
import {
  cleanDescription,
  mapCharacter,
  mapStaff,
  sameEntity,
} from '../src/libs/anilist-fill/map.js'

const full = 'Takes many forms and is described here at some length.'

describe('AniList fill', () => {
  test('the same entity by name, native name and birthday', () => {
    const got = { id: 1, name: { full: 'Kouji Yusa', native: '遊佐浩二' } }
    const ours = { name: 'Yusa, Koji', native: null, birthday: null }
    expect(sameEntity(got, ours)).toBe(true)
    expect(sameEntity(got, { ...ours, name: 'Yusa, Hana' })).toBe(false)
    expect(
      sameEntity(got, { name: 'x', native: '遊佐 浩二', birthday: null })
    ).toBe(true)
    const born = { ...got, dateOfBirth: { year: 1968, month: 8, day: 12 } }
    expect(sameEntity(born, { ...ours, birthday: '1968-08-12' })).toBe(true)
    expect(sameEntity(born, { ...ours, birthday: '1968-03-01' })).toBe(false)
  })

  test('one shared word is not the same name, an alias is', () => {
    const got = (full: string) => ({ id: 1, name: { full } })
    const ours = { name: 'Kugimiya, Rie', native: null, birthday: null }
    expect(sameEntity(got('Rie'), ours)).toBe(false)
    expect(sameEntity(got('IA'), ours)).toBe(false)
    expect(sameEntity(got('Rie Kugimiya'), ours)).toBe(true)
    expect(sameEntity(got('Lynn'), { ...ours, name: 'Lynn' })).toBe(true)
    expect(sameEntity(got('Kugirie'), { ...ours, aliases: ['Kugirie'] })).toBe(
      true
    )
  })

  test('a description loses spoilers, markup and links', () => {
    const raw = `__Height:__ 1m ~!He **dies**\nlater.!~ See [the wiki](https://x.test/a). <br>${full} https://y.test`
    expect(cleanDescription(raw)).toBe(
      `Height: 1m See the wiki. \n${full}\n\n(Source: AniList)`
    )
    expect(cleanDescription(`${full}\n\n(Source: Wikia)`)).toBe(
      `${full}\n\n(Source: Wikia)`
    )
    expect(cleanDescription('~!all of it, hidden from readers!~ ok')).toBeNull()
    expect(cleanDescription(`~!never closed ${full}`)).toBeNull()
  })

  test('staff values are checked, private ones dropped', () => {
    const mapped = mapStaff({
      id: 1,
      name: {},
      gender: 'Male',
      bloodType: 'ab',
      homeTown: ' Tokyo, Japan ',
      favourites: 0,
      yearsActive: [2001],
      dateOfBirth: { year: null, month: 2, day: 1 },
      primaryOccupations: ['Voice Actor', 'Politician', 'Former Idol'],
    })
    expect(mapped.columns).toEqual({
      gender: 'Male',
      blood_type: 'AB',
      birthplace: 'Tokyo, Japan',
      favorites: 0,
      active_from: 2001,
    })
    expect(mapped.occupations).toEqual(['voice actor'])
  })

  test('character values', () => {
    expect(
      mapCharacter({
        id: 1,
        name: {},
        gender: 'unknown to all',
        age: '17-18',
        dateOfBirth: { year: 2000, month: 2, day: 30 },
        description: 'short',
      }).columns
    ).toEqual({ age: '17-18' })
  })

  const reply = (status: number, wait?: string) =>
    new Response(JSON.stringify({ data: { Page: { staff: [] } } }), {
      status,
      headers: wait ? { 'retry-after': wait } : {},
    })

  test('a 429 waits its Retry-After once, a second one stops', async () => {
    const waits: number[] = []
    const answers = [reply(429, '7'), reply(200), reply(429, '1'), reply(429)]
    const client = createFillClient({
      send: async () => answers.shift()!,
      sleep: async (ms) => void waits.push(ms),
    })
    await client.page('staff', [1])
    expect(waits.some((ms) => ms >= 7000)).toBe(true)
    await expect(client.page('staff', [1])).rejects.toThrow(StopRun)
  })

  test('requests stay at least 3 seconds apart', async () => {
    const waits: number[] = []
    const client = createFillClient({
      send: async () => reply(200),
      sleep: async (ms) => void waits.push(ms),
    })
    await client.page('staff', [1])
    await client.page('staff', [2])
    expect(waits.at(-1)).toBeGreaterThan(3000)
  })
})
