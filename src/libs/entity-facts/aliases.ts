/**
 * Which other names of a real person may be stored. A string cannot show that
 * a different name is not a legal, maiden, married or adult-work one, so only
 * the person's own name written another way, or a name already credited on
 * songs, is kept.
 */
import { fold } from './values.js'

const MARKED = /本名|旧名|\b(?:real|legal|birth|maiden|married) name\b|\bnée\b/i
const VARIANTS: [RegExp, string][] = [
  [/﨑/g, '崎'],
  [/[邊邉]/g, '辺'],
  [/濱/g, '浜'],
  [/[齋齊]/g, '斎'],
]
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u

const words = (value: string): string[] => {
  let text = value.normalize('NFKC').replace(/\([^)]*\)/g, ' ')
  for (const [from, to] of VARIANTS) text = text.replace(from, to)
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => w.replace(/o[uo]|oh(?![aeiouy])/g, 'o').replace(/uu/g, 'u'))
}

export const isPublicAlias = (
  value: string,
  names: (string | null)[],
  credited: ReadonlySet<string> = new Set()
): boolean => {
  if (MARKED.test(value)) return false
  if (credited.has(fold(value))) return true
  // "Name from Band" says where they play, not another name.
  const alias = words(value.replace(/\s(?:from|of)\s.*$/i, ''))
  if (alias.length === 0) return false
  const known = names.flatMap((n) => (n ? [words(n)] : []))
  const own = new Set(known.flat())
  if (alias.every((w) => own.has(w))) return true
  const joined = alias.join('')
  return known.some((n) =>
    CJK.test(joined)
      ? joined.length > 1 && n.join('').includes(joined)
      : n.join('') === joined || [...n].reverse().join('') === joined
  )
}
