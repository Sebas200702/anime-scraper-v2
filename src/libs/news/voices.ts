/** "Name as Character" and "Name voices Character" inside a sentence. */
import type { Claim } from './claims.js'

const NAME = "\\p{Lu}[\\p{L}'’-]*(?: \\p{Lu}[\\p{L}'’-]*){0,3}"
const VOICE = new RegExp(
  `(${NAME}) (?:(?:will |is )?(?:also )?(?:voic(?:e|es|ing)|play(?:s|ing)?|starr?(?:s|ing)? as|join(?:s|ed|ing)?(?: the)? (?:cast|anime|series) as)|as|como|dará voz a|interpreta(?:rá)? a) (?:the (?:[a-z-]+ ){0,3})?(${NAME})`,
  'gu'
)
/** "A replaces B as Vera": A is Vera. */
const REPLACED = new RegExp(
  `(${NAME}) (?:is |will |has )?(?:replac(?:e|es|ed|ing)|succeeds?|tak(?:es|ing) over (?:for|from)) (?:the late |former |voice actor |voice actress )*${NAME} (?=as )`,
  'gu'
)
const ABOUT_CAST =
  /\b(cast|casts|stars?|starring|voic\w+|voz|play(s|ing)?|join\w*|replac\w+|succeeds?|takes over|reparto|seiyuu)\b/i
const TITLE = /^(?:(?:Voice )?(?:Actor|Actress|Newcomer|Veteran)|The|Seiyuu) /

export const voicesIn = (sentences: string[]): Claim[] =>
  sentences.flatMap((text) => {
    const from = text.replace(REPLACED, '$1 joins the cast ')
    return ABOUT_CAST.test(from)
      ? [...from.matchAll(VOICE)].flatMap(({ 1: who, 2: role, index }) => {
          const actor = who!.replace(TITLE, '')
          return actor.includes(' ') && actor.length <= 40 && role!.length <= 40
            ? [
                {
                  kind: 'cast' as const,
                  value: `${role}: ${actor}`,
                  from,
                  at: index,
                },
              ]
            : []
        })
      : []
  })
