/**
 * @module lyric-aligner/asr/whisper-parse
 * Parse `whisper-cli -ml 1 -sow -ojf` JSON into words (pure).
 *
 * whisper.cpp writes raw UTF-8 and may split one character's bytes across two
 * tokens, so the file is read as latin1 (one char per byte) and each token's
 * bytes are rejoined before decoding.
 */
import type { TranscriptWord } from '../types.js'

export interface WhisperSegment {
  text?: string
  offsets: { from: number; to: number }
}
export interface WhisperPayload {
  transcription?: WhisperSegment[]
}

const CJK = /[぀-ヿ㐀-鿿]/
const STRICT = new TextDecoder('utf-8', { fatal: true })

/** Bytes of a token: latin1 byte-string (from a file) or a real string. */
function toBytes(text: string): Buffer {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 255) return Buffer.from(text, 'utf8')
  }
  return Buffer.from(text, 'latin1')
}

/** (text, start s, end s); bytes of a split character rejoin. */
export function* segments(
  payload: WhisperPayload
): Generator<[string, number, number]> {
  let pending = Buffer.alloc(0)
  let begin = 0
  for (const seg of payload.transcription ?? []) {
    if (pending.length === 0) begin = seg.offsets.from / 1000
    pending = Buffer.concat([pending, toBytes(seg.text ?? '')])
    let text: string
    try {
      text = STRICT.decode(pending)
    } catch {
      continue // half a character: wait for the next token
    }
    pending = Buffer.alloc(0)
    yield [text, begin, seg.offsets.to / 1000]
  }
}

/** Segments to words; unspaced latin pieces merge into one word. */
export function parseWords(payload: WhisperPayload): TranscriptWord[] {
  const words: TranscriptWord[] = []
  for (const [raw, start, end] of segments(payload)) {
    const text = raw.trim()
    if (!text || text.startsWith('[') || text.startsWith('(')) continue
    const previous = words[words.length - 1]
    const glued = previous && !/^\s/.test(raw) && !CJK.test(text)
    if (previous && glued && !CJK.test(previous.text)) {
      words[words.length - 1] = {
        text: previous.text + text,
        start: previous.start,
        end,
      }
    } else {
      words.push({ text, start, end })
    }
  }
  return words
}

/** ja/ko/zh/en from the dominant script; `auto` when unsure. */
export function whisperLanguage(lines: string[]): string {
  const text = lines.join('')
  const count = (re: RegExp) => [...text].filter((c) => re.test(c)).length
  const kana = count(/[぀-ヿ]/)
  const han = count(/[㐀-鿿]/)
  const hangul = count(/[가-힯]/)
  const latin = count(/[A-Za-z]/)
  const accented = count(/\p{L}/u) - latin
  if (kana >= 3) return 'ja'
  if (hangul > Math.max(han, latin)) return 'ko'
  if (han > latin && han >= 3) return 'zh'
  if (latin > 12 * accented && latin > 0) return 'en'
  return 'auto'
}

/** Title plus the first lyric words: primes spelling, names and language. */
export function buildPrompt(
  title: string,
  lines: string[],
  maxWords = 24
): string {
  const head = lines
    .join(' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, maxWords)
    .join(' ')
  return title ? `${title}. ${head}`.replace(/^[. ]+|[. ]+$/g, '') : head
}
