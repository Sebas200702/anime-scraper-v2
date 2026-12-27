/** Whether a sentence speaks of this production. */
import { norm } from './titles.js'

const REFERS =
  /\b(the|this) (new |upcoming |tv )?(anime|series|season|film|movie|show|sequel)\b/i

export const sentenceAboutShow = (sentence: string, work: string): boolean =>
  REFERS.test(sentence) || ` ${norm(sentence)} `.includes(` ${norm(work)} `)
