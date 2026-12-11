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
  ['ch', 'Chinese (中文（简体） Netflix)', 'zh-Hans'],
  ['ch', 'Chinese (中文（繁體）| 繁化姬 Netflix)', 'zh-Hant'],
  ['ch', 'Chinese (Traditional)', 'zh-Hant'],
  // Miruro `sun` two-letter prefixes of English names (audit labels)
  ['ma', 'Malay (Bahasa Melayu Malay, Netflix)', 'ms'],
  ['ma', undefined, null],
  ['ta', 'Tamil', 'ta'],
  ['te', 'Telugu', 'te'],
  ['mi', 'Middle English (English Honorific, MTBB)', 'en'],
  ['pi', 'Pilipino (Filipino) [Netflix', 'fil'],
  ['pi', undefined, null],
  ['ar', 'Arabic (العربية Saudi Arabia, Crunchyroll)', 'ar'],
  ['fi', 'Finnish', 'fi'],
  ['hi', 'Hindi (हिंदी Hindi, Crunchyroll)', 'hi'],
  ['gr', undefined, 'el'],
  ['cz', undefined, 'cs'],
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
  // generic ISO 639-1 / 639-2 (T and B) coverage
  ['hun', undefined, 'hu'],
  ['ger', undefined, 'de'],
  ['fre', undefined, 'fr'],
  ['swe', undefined, 'sv'],
  ['heb', undefined, 'he'],
  ['fi', undefined, 'fi'],
  ['hi', undefined, 'hi'],
  ['he', undefined, 'he'],
  ['da', undefined, 'da'],
  ['no', undefined, 'no'],
  ['sw', undefined, 'sw'],
  ['ro', undefined, 'ro'],
  ['ca', undefined, 'ca'],
  ['el', undefined, 'el'],
  ['hu', undefined, 'hu'],
  ['dan', undefined, 'da'],
  ['bul', undefined, 'bg'],
  ['ukr', undefined, 'uk'],
  ['fa', undefined, 'fa'],
  ['hr', undefined, 'hr'],
  ['bn', undefined, 'bn'],
  ['ta', undefined, 'ta'],
  ['tam', undefined, 'ta'],
  ['swa', undefined, 'sw'],
  ['gre', undefined, 'el'],
  ['cze', undefined, 'cs'],
  ['ice', undefined, 'is'],
  ['wel', undefined, 'cy'],
  ['iw', undefined, 'he'],
  ['HUN', undefined, 'hu'],
  ['sv-SE', undefined, 'sv'],
  // unknown
  ['qqq', undefined, null],
  ['123', undefined, null],
  ['!!', undefined, null],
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
