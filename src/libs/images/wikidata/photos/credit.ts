/**
 * What may be stored: with the credit columns any free picture, with its
 * credit in the same insert; without them only what needs no credit.
 */
import type { NewMedia } from '../../../../types/index.js'
import { type CommonsPost, fileInfos, fileOfSrc } from './find.js'
import { type Credit, judge } from './judge.js'

export type CreditedMedia = NewMedia & Credit

export interface CreditSink {
  columns: () => Promise<boolean>
  plain: (rows: NewMedia[]) => Promise<number>
  credited: (rows: CreditedMedia[]) => Promise<number>
}

const bare = ({
  license,
  licenseUrl,
  author,
  filePageUrl,
  needsCredit,
  ...media
}: CreditedMedia): NewMedia => media

export const saveCredited = async (
  rows: CreditedMedia[],
  { columns, plain, credited }: CreditSink
): Promise<number> => {
  if (!rows.length) return 0
  if (await columns()) return credited(rows)
  const open = rows.filter((r) => !r.needsCredit).map(bare)
  return open.length ? plain(open) : 0
}

/** The free ones among offered staff pictures, each with its credit. */
export const staffPictures = async (
  items: NewMedia[],
  post: CommonsPost
): Promise<CreditedMedia[]> => {
  const named = items.flatMap((item) => {
    const file = fileOfSrc(item.src)
    return file ? [{ item, file }] : []
  })
  const infos = await fileInfos([...new Set(named.map((n) => n.file))], post)
  return named.flatMap(({ item, file }) => {
    const info = infos.get(file)
    const verdict =
      info && judge(file, info, { born: null, died: null, began: null })
    return !verdict || 'skipped' in verdict ? [] : [{ ...item, ...verdict }]
  })
}
