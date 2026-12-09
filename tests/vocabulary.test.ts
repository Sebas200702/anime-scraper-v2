import { describe, expect, test } from 'bun:test'
import {
  RELATION_TYPES,
  isSelfRelation,
  normalizeCastRole,
  normalizeMangaStatus,
  normalizeMusicType,
  normalizeRelationType,
} from '../src/shared/vocabulary/index.js'

describe('normalizeCastRole', () => {
  test.each([
    ['MAIN', 'Main'],
    ['Main', 'Main'],
    ['SUPPORTING', 'Supporting'],
    ['supporting', 'Supporting'],
    ['BACKGROUND', 'Background'],
    [' Background ', 'Background'],
  ])('%s → %s', (raw, expected) => {
    expect(normalizeCastRole(raw) as string).toBe(expected)
  })

  test('vacío o desconocido → Supporting', () => {
    expect(normalizeCastRole(null)).toBe('Supporting')
    expect(normalizeCastRole('')).toBe('Supporting')
    expect(normalizeCastRole('Unknown')).toBe('Supporting')
  })
})

describe('normalizeRelationType', () => {
  test.each([
    ['sequel', 'Sequel'],
    ['SEQUEL', 'Sequel'],
    ['Prequel', 'Prequel'],
    ['side story', 'Side Story'],
    ['SIDE_STORY', 'Side Story'],
    ['Side story', 'Side Story'],
    ['alternative_setting', 'Alternative Setting'],
    ['ALTERNATIVE', 'Alternative Setting'],
    ['alternative version', 'Alternative Version'],
    ['PARENT', 'Parent Story'],
    ['parent_story', 'Parent Story'],
    ['full_story', 'Full Story'],
    ['SPIN_OFF', 'Spin-off'],
    ['Spin-off', 'Spin-off'],
    ['COMPILATION', 'Summary'],
    ['character', 'Character'],
    ['ADAPTATION', 'Adaptation'],
    ['SOURCE', 'Other'],
    ['other', 'Other'],
  ])('%s → %s', (raw, expected) => {
    expect(normalizeRelationType(raw) as string).toBe(expected)
  })

  test('nulo o desconocido → Other', () => {
    expect(normalizeRelationType(null)).toBe('Other')
    expect(normalizeRelationType('WHATEVER')).toBe('Other')
  })

  test('todo valor canónico es un punto fijo', () => {
    for (const type of RELATION_TYPES) {
      expect(normalizeRelationType(type)).toBe(type)
    }
  })

  test('isSelfRelation', () => {
    expect(isSelfRelation(5, 5)).toBe(true)
    expect(isSelfRelation(5, 6)).toBe(false)
  })
})

describe('normalizeMangaStatus', () => {
  test.each([
    ['finished', 'finished'],
    ['FINISHED', 'finished'],
    ['RELEASING', 'currently_publishing'],
    ['currently_publishing', 'currently_publishing'],
    ['NOT_YET_RELEASED', 'not_yet_published'],
    ['not_yet_published', 'not_yet_published'],
    ['CANCELLED', 'discontinued'],
    ['discontinued', 'discontinued'],
    ['HIATUS', 'on_hiatus'],
    ['on_hiatus', 'on_hiatus'],
  ])('%s → %s', (raw, expected) => {
    expect(normalizeMangaStatus(raw)).toBe(expected)
  })

  test('nulo/vacío → null; desconocido se conserva en minúsculas', () => {
    expect(normalizeMangaStatus(null)).toBeNull()
    expect(normalizeMangaStatus('  ')).toBeNull()
    expect(normalizeMangaStatus('Weird')).toBe('weird')
  })
})

describe('normalizeMusicType', () => {
  test.each([
    ['OP', 'OP'],
    ['ED', 'ED'],
    ['opening', 'OP'],
    ['Ending', 'ED'],
    ['OP2', 'OP'],
    ['ED1', 'ED'],
    ['Opening Theme', 'OP'],
  ])('%s → %s', (raw, expected) => {
    expect(normalizeMusicType(raw) as string).toBe(expected)
  })

  test('otros tipos → null', () => {
    expect(normalizeMusicType('IN')).toBeNull()
    expect(normalizeMusicType('Unknown')).toBeNull()
    expect(normalizeMusicType(undefined)).toBeNull()
  })
})

describe('parseRelationType', () => {
  test('null si el valor no es reconocido', async () => {
    const { parseRelationType } = await import(
      '../src/shared/vocabulary/index.js'
    )
    expect(parseRelationType('FANFARE')).toBeNull()
    expect(parseRelationType('SIDE_STORY')).toBe('Side Story')
  })
})
