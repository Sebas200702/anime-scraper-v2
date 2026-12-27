/** Lines split into sentences, in memory only. */
const BREAK =
  /(?<=[.!?]["'”’)]?)(?<!\b(?:Vol|No|Mr|Mrs|Dr|St|Inc|vs)\.)(?<!\b[ap]\.m\.(?=\s+[A-Z]{3}\b))\s+(?=["'“‘(]?\p{Lu})|(?<=\p{Ll}{2}\.)(?=\p{Lu}\p{Ll})/u

export const sentencesOf = (lines: string[]): string[] =>
  lines.flatMap((line) => line.split(BREAK)).filter((s) => s.length <= 600)
