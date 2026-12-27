/** The title in Japanese letters, only where the page ties it to the work. */
const CJK = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u
const COMMITTEE = /[「『]([^「」『』]{2,60})[」』]\s?(?:製作|制作)委員会/gu

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const nativeTitleIn = (
  lines: string[],
  work: string
): string | undefined => {
  const after = new RegExp(`${escape(work)} ?\\(([^()]{2,80})\\)`, 'giu')
  const found = new Set<string>()
  for (const line of lines)
    for (const form of [COMMITTEE, after])
      for (const [, name] of line.matchAll(form)) {
        const [first = ''] = name!.split(/, | \/ /)
        if (CJK.test(first)) found.add(first.trim())
      }
  return found.size === 1 ? [...found][0] : undefined
}
