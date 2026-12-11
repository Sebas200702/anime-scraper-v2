import { describe, expect, test } from 'bun:test'
import { canonicalizeLanguage } from '../src/libs/languages/canonical.js'

const CASES: ReadonlyArray<
  readonly [raw: string, label: string | undefined, code: string | null]
> = [
  // Miruro truncations, disambiguated by label
  ['po', 'POL', 'pl'],
  ['po', 'Polski', 'pl'],
  ['po', 'POR', 'pt-BR'],
  ['po', 'Português (Brasil)', 'pt-BR'],
  ['po', 'Brazilian', 'pt-BR'],
  ['po', 'Portugal', 'pt'],
  ['po', 'Portuguese (Brazilian)', 'pt-BR'],
  ['po', undefined, null],
  ['sp', 'Latino', 'es-419'],
  ['sp', 'Español (Latinoamérica)', 'es-419'],
  ['sp', 'Europeo', 'es'],
  ['sp', 'European', 'es'],
  ['sp', 'Spanish (Latin American)', 'es-419'],
  ['sp', 'Spanish (European)', 'es'],
  ['sp', undefined, 'es'],
  ['ch', 'CHI', 'zh-Hans'],
  ['ch', undefined, 'zh-Hans'],
  ['tu', 'TUR', 'tr'],
  ['du', 'DUT', 'nl'],
  ['ge', 'GER', 'de'],
  ['in', 'IND', 'id'],
  // ISO 639-1
  ['es', undefined, 'es'],
  ['en', undefined, 'en'],
  ['ja', undefined, 'ja'],
  ['fr', undefined, 'fr'],
  // ISO 639-2
  ['eng', undefined, 'en'],
  ['spa', undefined, 'es'],
  ['ara', undefined, 'ar'],
  ['rus', undefined, 'ru'],
  ['por', undefined, 'pt'],
  ['pob', undefined, 'pt-BR'],
  ['jpn', undefined, 'ja'],
  ['zho', undefined, 'zh-Hans'],
  // BCP-47
  ['pt-BR', undefined, 'pt-BR'],
  ['pt_br', undefined, 'pt-BR'],
  ['pt-PT', undefined, 'pt'],
  ['zh-hans', undefined, 'zh-Hans'],
  ['zh-TW', undefined, 'zh-Hant'],
  ['zh-Hant', undefined, 'zh-Hant'],
  ['es-419', undefined, 'es-419'],
  ['es-MX', undefined, 'es-419'],
  ['es-ES', undefined, 'es'],
  ['en-US', undefined, 'en'],
  // English names
  ['English', undefined, 'en'],
  ['Spanish', undefined, 'es'],
  ['Japanese', undefined, 'ja'],
  ['Arabic', undefined, 'ar'],
  ['Brazilian Portuguese', undefined, 'pt-BR'],
  // unknown
  ['xx', undefined, null],
  ['zzz', undefined, null],
  ['', undefined, null],
  ['  ', undefined, null],
  ['Klingonese', undefined, null],
]

describe('canonicalizeLanguage', () => {
  for (const [raw, label, code] of CASES) {
    test(`${JSON.stringify(raw)} + ${JSON.stringify(label)} -> ${code}`, () => {
      expect(canonicalizeLanguage(raw, label)?.code ?? null).toBe(code)
    })
  }

  test('es-419 carries a native label', () => {
    expect(canonicalizeLanguage('sp', 'Latino')).toEqual({
      code: 'es-419',
      label: 'Español (Latinoamérica)',
    })
  })

  test('native labels for common codes', () => {
    expect(canonicalizeLanguage('ja')?.label).toBe('日本語')
    expect(canonicalizeLanguage('pt-BR')?.label).toBe('Português (Brasil)')
    expect(canonicalizeLanguage('en')?.label).toBe('English')
  })

  test('is idempotent on canonical codes', () => {
    for (const code of ['es-419', 'pt-BR', 'zh-Hans', 'zh-Hant', 'es', 'ja']) {
      expect(canonicalizeLanguage(code)?.code).toBe(code)
    }
  })
})
