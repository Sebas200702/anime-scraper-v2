import { describe, expect, test } from 'bun:test'
import { parseArgs } from '../scripts/lyrics-translate-args.js'
import { GeminiRateLimitError } from '../src/libs/lyric-aligner/asr/gemini-errors.js'
import {
  fallbackAllowed,
  makeTranslator,
} from '../src/libs/lyric-aligner/asr/select.js'
import { loadConfig } from '../src/libs/lyric-aligner/config.js'
import type { CutRow } from '../src/libs/lyric-aligner/db/store.js'
import { repairMissing } from '../src/libs/lyric-aligner/translate/missing.js'
import { repairNeed } from '../src/libs/lyric-aligner/translate/repair.js'

const line = (text: string, extra: Record<string, string> = {}) => ({
  timeMs: 0,
  text,
  ...extra,
})
const cut = (id: number, lines: ReturnType<typeof line>[]): CutRow => ({
  id,
  musicId: id,
  cutKey: `version:${id}`,
  attempts: 0,
  status: 'aligned',
  confidence: 0.9,
  lines,
})
const done = (a: string, b: string) => ({ es: a, en: b })
const good = [
  line('take a break now', { es: 'tómate un descanso ya' }),
  line('see you tomorrow', { es: 'nos vemos mañana' }),
]
const cuts = [
  cut(1, good), // complete (English song: only es is wanted)
  cut(2, [line('take a break now', { es: 'take a break now' }), good[1]!]), // es == text
  cut(3, [line('take a break now'), good[1]!]), // es absent
  cut(
    4,
    [
      line('Kimi no koe ga kikoeru kara', { es: 'x', en: 'y' }),
      line('Boku wa arukidasu yo', { es: 'x', en: 'y' }),
    ].map((l) => ({ ...l }))
  ), // romaji, valid
]

function fakeStore(rows: CutRow[]) {
  const saved: Record<number, unknown> = {}
  return {
    saved,
    store: {
      repairableCuts: async () => rows,
      lyrics: async () => ({
        lrc: null,
        plain: null,
        translationLrc: null,
        title: 'T',
      }),
      saveCutLines: async (id: number, lines: unknown) => {
        saved[id] = lines
      },
    },
  }
}
const song = {
  translate: async (l: string[], _s: string, targets: string[]) =>
    Object.fromEntries(targets.map((t) => [t, l.map((x) => `${t} ${x} ya`)])),
}

describe('lyrics:translate --missing', () => {
  test('repairNeed flags absent and source-equal translations only', () => {
    expect(repairNeed(good as never)).toBeNull()
    expect(repairNeed(cuts[1]?.lines as never)).toEqual({
      lang: 'en',
      targets: ['es'],
    })
    expect(repairNeed(cuts[2]?.lines as never)?.targets).toEqual(['es'])
  })

  test('dry run lists counts and keys and writes nothing', async () => {
    const { store, saved } = fakeStore(cuts)
    const report = await repairMissing({
      store,
      song: null,
      targets: ['es', 'en'],
      dryRun: true,
    }) // prettier-ignore
    expect(report).toMatchObject({
      scanned: 4,
      needing: 2,
      cutKeys: ['version:2', 'version:3'],
      dryRun: true,
    })
    expect(Object.keys(saved)).toEqual([])
  })

  test('repairs one request per cut and respects --limit', async () => {
    const { store, saved } = fakeStore(cuts)
    let calls = 0
    const counting = {
      translate: (...args: Parameters<typeof song.translate>) => {
        calls++
        return song.translate(...args)
      },
    }
    const report = await repairMissing({
      store,
      song: counting,
      targets: ['es', 'en'],
      dryRun: false,
      limit: 1,
    }) // prettier-ignore
    expect(calls).toBe(1)
    expect(report).toMatchObject({ needing: 2, repaired: 1, linesChanged: 1 })
    expect(Object.keys(saved)).toEqual(['2'])
  })

  test('stops on the first GeminiRateLimitError and reports counts', async () => {
    const { store, saved } = fakeStore(cuts)
    let calls = 0
    const limited = {
      translate: async () => {
        calls++
        throw new GeminiRateLimitError('quota', 429)
      },
    }
    const report = await repairMissing({
      store,
      song: limited,
      targets: ['es', 'en'],
      dryRun: false,
    }) // prettier-ignore
    expect(calls).toBe(1)
    expect(report).toMatchObject({
      stoppedBy: 'rate-limit',
      repaired: 0,
      failed: 0,
      needing: 2,
    })
    expect(Object.keys(saved)).toEqual([])
  })

  test('CLI flags', () => {
    expect(parseArgs(['--missing', '--limit', '5', '--dry-run'])).toMatchObject(
      {
        missing: true,
        limit: 5,
        dryRun: true,
      }
    )
  })
})
