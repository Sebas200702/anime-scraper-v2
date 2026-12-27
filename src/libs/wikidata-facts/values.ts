/** Wikidata / AniList values mapped to what the database already stores. */

const qid = (uri: string) => uri.split('/').pop() ?? ''

const WIKIDATA_GENDERS: Record<string, string> = {
  Q6581097: 'Male',
  Q6581072: 'Female',
  Q48270: 'Non-binary',
  Q505371: 'Agender',
}

const STORED_GENDERS = new Set(['Male', 'Female', 'Non-binary', 'Agender'])

export const mapWikidataGender = (uri: string): string | null =>
  WIKIDATA_GENDERS[qid(uri)] ?? null

export const mapAnilistGender = (value: string | null): string | null =>
  value && STORED_GENDERS.has(value) ? value : null

/** ABO letter of an English label (`blood type A`, `AB Rh+`, `O−`). */
export const mapBloodType = (label: string): string | null => {
  const match =
    /^(?:blood (?:type|group) )?(AB|A|B|O)(?:\s*(?:rh\s*d?)?\s*(?:[+\-−]|positive|negative))?$/i.exec(
      label.trim()
    )
  return match?.[1]?.toUpperCase() ?? null
}

/** Centimetres per Wikidata unit item. */
const UNITS: Record<string, number> = {
  Q174728: 1, // centimetre
  Q11573: 100, // metre
  Q174789: 0.1, // millimetre
  Q218593: 2.54, // inch
  Q3710: 30.48, // foot
}

/** `character.height` is whole centimetres (the app prints `N cm`). */
export const toCentimetres = (amount: string, unit: string): number | null => {
  const factor = UNITS[qid(unit)]
  if (!factor) return null
  const cm = Math.round(Number(amount) * factor)
  return cm >= 1 && cm <= 10_000 ? cm : null
}
