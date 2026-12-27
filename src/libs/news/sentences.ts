/** Lines split into sentences, in memory only. */
const BREAK =
  /(?<=[.!?]["'”’)]?)(?<!\b(?:Vol|No|Mr|Mrs|Dr|St|Inc|vs)\.)\s+(?=["'“‘(]?\p{Lu})/u

export const sentencesOf = (lines: string[]): string[] =>
  lines.flatMap((line) => line.split(BREAK)).filter((s) => s.length <= 600)
