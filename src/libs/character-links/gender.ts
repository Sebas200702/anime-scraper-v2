/** A character's gender as the biography states it, or null. */
export type Gender = 'Male' | 'Female' | 'Non-binary'

const LINE = /(?:^|\n)[ \t*_]*gender[ \t*_]*:[*_ \t]*([^\n]*)/i
const PLAIN: Record<string, Gender> = {
  male: 'Male',
  female: 'Female',
  'non-binary': 'Non-binary',
}
/** Words that say the gender is hidden, changed or left open on purpose. */
const PLOT =
  /\b(?:gender\w*|cross-?dress\w*|disguis\w*|androgyn\w*|transgender|intersex|hermaphrodite|sex change|assigned (?:male|female)|(?:fe)?male form|resembles? an? (?:young )?(?:man|woman|boy|girl)|born an? (?:man|woman|boy|girl)|as an? (?:man|woman|boy|girl)|(?:actually|really) an? (?:man|woman|boy|girl)|mistaken for|switch\w* (?:from one (?:body|corpse)|bodies))\b/i
const SHE = /\b(?:she|her|hers|herself)\b/i
const HE = /\b(?:he|him|his|himself)\b/i

export const genderFromBio = (about: string | null): Gender | null => {
  if (!about) return null
  const line = LINE.exec(about)?.[1]
  if (line !== undefined) {
    const value = line.replace(/<[^>]*>.*|[*_~!♀♂]/g, '').trim()
    return PLAIN[value.toLowerCase()] ?? null
  }
  if (PLOT.test(about)) return null
  const she = SHE.test(about)
  return she === HE.test(about) ? null : she ? 'Female' : 'Male'
}
