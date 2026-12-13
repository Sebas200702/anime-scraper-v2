import type { TranscriptWord } from '../src/libs/lyric-aligner/types.js'

export const LYRICS = [
  'walking down the empty street tonight',
  'carrying all the memories of home',
  'shine on shine on shine forever bright',
  'burning like a thousand golden suns',
  'morning breaks the silence of the sea',
  'waves are calling out my name again',
]
export const LRC_MS = LYRICS.map((_, i) => 1000 + 5000 * i)

/** ASR words for the `order` of lyric lines; returns words, starts, end. */
export function sing(order: number[], gapS = 1.2) {
  const words: TranscriptWord[] = []
  const starts: number[] = []
  let now = 0.5
  for (const index of order) {
    starts.push(now)
    for (const text of (LYRICS[index] as string).split(' ')) {
      words.push({ text: ` ${text}`, start: now, end: now + 0.4 })
      now += 0.4
    }
    now += gapS
  }
  return { words, starts, end: now }
}
