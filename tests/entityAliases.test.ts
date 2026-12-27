import { describe, expect, test } from 'bun:test'
import { isPublicAlias } from '../src/libs/entity-facts/aliases.js'

const ok = (value: string, ...names: string[]) => isPublicAlias(value, names)

describe('aliases of real people', () => {
  test('the same name written another way is kept', () => {
    expect(ok('Kumi Koda', 'Kouda, Kumi', '倖田來未')).toBe(true)
    expect(ok('Utada', 'Utada, Hikaru')).toBe(true)
    expect(ok('浜﨑あゆみ', 'Hamasaki, Ayumi', '浜崎 あゆみ')).toBe(true)
    expect(ok('Aimi Ozawa (≒JOY)', 'Aimi Ozawa')).toBe(true)
    expect(ok('Felix of Stray Kids', 'Felix')).toBe(true)
  })

  test('a marked or different name is refused', () => {
    expect(ok('熊谷 喜久子（本名）', 'Inoue, Kikuko', '井上喜久子')).toBe(false)
    expect(ok('井上喜久子（旧名）', 'Inoue, Kikuko', '井上喜久子')).toBe(false)
    expect(ok('née Hana Mori', 'Mori, Hana')).toBe(false)
    expect(ok('Lisa Example', 'Rial, Monica')).toBe(false)
    expect(ok('山田 花子', 'Sato, Hanako', '佐藤 花子')).toBe(false)
    expect(ok('Yukarin', 'Tamura, Yukari', '田村ゆかり')).toBe(false)
  })

  test('a name we already credit songs to is public', () => {
    expect(isPublicAlias('AiM', ['Maeda, Ai'], new Set(['aim']))).toBe(true)
    expect(isPublicAlias('AiM', ['Maeda, Ai'])).toBe(false)
  })
})
