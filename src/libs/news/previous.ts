/** A sentence about an earlier installment is context, never the news. */
const EARLIER =
  /\b(first|previous|original|prior|last) (season|series|anime|film|movie|installment|cour)\b|\b(season|temporada) 1\b|\bpreviously\b|\b(primera|anterior) temporada\b|\btemporada anterior\b/i

export const isEarlier = (sentence: string): boolean => EARLIER.test(sentence)
