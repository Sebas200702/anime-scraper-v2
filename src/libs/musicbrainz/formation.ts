/** A group's formation date: stored only as far as both sources agree. */
type Columns = Record<string, string | number>

export const agreedFormation = (
  columns: Columns,
  inception: string | null
): Columns => {
  const date = String(columns.formed_date ?? '')
  if (!date || !inception || date.slice(0, 4) !== inception.slice(0, 4))
    return {}
  if (columns.formed_precision === 'day' && inception === date)
    return { formed_date: date, formed_precision: 'day' }
  return {
    formed_date: `${date.slice(0, 4)}-01-01`,
    formed_precision: 'year',
  }
}

/** MusicBrainz and Wikidata columns as one, fit to be stored. */
export const settledColumns = (
  brainz: Columns,
  wikidata: Columns,
  inception: string | null
): Columns => {
  const { formed_date, formed_precision, ...rest } = { ...wikidata, ...brainz }
  if (brainz.kind !== 'group') return rest
  const agreed = agreedFormation(brainz, inception)
  // A start of activity is the same claim: it must not contradict.
  const year = Number(String(brainz.formed_date ?? '').slice(0, 4))
  if (rest.active_from !== year || !agreed.formed_date) delete rest.active_from
  return { ...rest, ...agreed }
}
