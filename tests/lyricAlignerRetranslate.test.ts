import { describe, expect, test } from 'bun:test'
import { parseArgs } from '../scripts/lyrics-translate.js'
import {
  patchLines,
  translateSong,
} from '../src/libs/lyric-aligner/translate/retranslate.js'
import type { OutputLine } from '../src/libs/lyric-aligner/types.js'

const lyrics = { lrc: null, plain: null, translationLrc: null, title: 't' }
const song = {
  translate: async (lines: string[], _s: string, targets: string[]) =>
    Object.fromEntries(targets.map((t) => [t, lines.map((l) => `${t}:${l}`)])),
}

describe('retranslate', () => {
  test('patches es/en by sourceIndex and keeps the rest of the line', async () => {
    const texts = ['あ', 'い', 'う']
    const input = {
      texts,
      times: [],
      lyrics,
      lang: 'ja',
      targets: ['es', 'en'],
      song,
    }
    const translated = await translateSong([2, 0], input)
    const lines: OutputLine[] = [
      { timeMs: 1, text: 'a', sourceIndex: 0, es: 'old', romaji: 'r' },
      { timeMs: 2, text: 'c', sourceIndex: 2 },
      { timeMs: 3, text: 'x' },
    ]
    const forced = patchLines(lines, translated, ['es', 'en'])
    expect(forced.lines[0]).toMatchObject({
      es: 'es:あ',
      en: 'en:あ',
      romaji: 'r',
    })
    expect(forced.lines[2]).toEqual(lines[2])
    expect(forced.changed).toBe(4)
    const kept = patchLines(lines, translated, ['es', 'en'], false)
    expect(kept.lines[0]?.es).toBe('old')
    expect(kept.lines[0]?.en).toBe('en:あ')
  })

  test('a Gemini failure with nothing translated throws', async () => {
    const broken = {
      translate: async () => {
        throw new Error('boom')
      },
    }
    const input = {
      texts: ['a'],
      times: [],
      lyrics,
      lang: 'ja',
      targets: ['es'],
      song: broken,
    }
    await expect(translateSong([0], input)).rejects.toThrow('boom')
  })

  test('CLI arguments', () => {
    expect(
      parseArgs(['--cut', 'version:1', '--langs=es', '--force', '--dry-run'])
    ).toEqual({
      cut: 'version:1',
      langs: ['es'],
      force: true,
      dryRun: true,
      missing: false,
    })
    expect(() => parseArgs([])).toThrow('usage')
  })
})
