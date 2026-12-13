/**
 * Lyric alignment worker CLI (TypeScript, Bun).
 *
 *   bun run lyrics:align --cut version:15105 --once [--engine auto]
 *   bun run lyrics:align --watch              (poll the pending queue)
 *   bun run lyrics:align --once               (one queued cut)
 *
 * `--watch` and `--once` respect `LYRICS_DAILY_MAX` songs per local day
 * (default 60, 0 = unlimited); explicit `--cut` runs are not counted.
 *
 * Flags: `--engine whispercpp|gemini|auto`, `--force` (overwrite a finished
 * row), `--if-better` (overwrite only when the result is better), `--out
 * <file>` (save the candidate lines as JSON), `--transcript-lyrics
 * auto|never|always` (build lines from the transcript when the lyrics do not
 * match the audio; default auto), `--transcript-out <file>` (save the ASR
 * words) and `--transcript-in <file>` (replay them, no ASR call). Without `--force`/`--if-better`
 * a finished row is never touched (dry run + comparison). A failed Gemini
 * translation leaves es/en absent (repair with `lyrics:translate --missing`);
 * `--allow-fallback` (or `LYRICS_TRANSLATE_FALLBACK=libretranslate`) lets
 * LibreTranslate fill in instead.
 */
import { writeFileSync } from 'node:fs'
import {
  createReplay,
  readTranscript,
} from '../src/libs/lyric-aligner/asr/replay.js'
import {
  fallbackAllowed,
  makeEngines,
  makeSongTranslator,
  makeTranslator,
} from '../src/libs/lyric-aligner/asr/select.js'
import { createDailyBudget } from '../src/libs/lyric-aligner/budget.js'
import { loadConfig } from '../src/libs/lyric-aligner/config.js'
import { createStore } from '../src/libs/lyric-aligner/db/store.js'
import { watchQueue } from '../src/libs/lyric-aligner/watch.js'
import { runCut, runNext } from '../src/libs/lyric-aligner/worker.js'
import { parseArgs } from './lyrics-align-args.js'

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.cut && !args.once && !args.watch) {
    throw new Error(
      'usage: lyrics:align --cut version:<id> --once | --watch | --once'
    )
  }
  const config = loadConfig()
  const log = (message: string) => console.error(`[lyrics] ${message}`)
  const usage: Record<string, number>[] = []
  const budget = createDailyBudget({
    path: config.budgetFile,
    max: config.dailyMax,
  })
  const store = createStore(config.databaseUrl, config)
  const songTranslator = makeSongTranslator()
  const allowFallback = fallbackAllowed(process.env, args.allowFallback)
  const deps = {
    config,
    store,
    log,
    transcriptLyrics: args.transcriptLyrics,
    engines: args.transcriptIn
      ? [createReplay(readTranscript(args.transcriptIn))]
      : makeEngines(config, args.engine ?? config.engine, {
          onUsage: (u) => usage.push(u),
        }),
    translator: makeTranslator(config, {
      hasSong: songTranslator !== null,
      allowFallback,
    }),
    songTranslator,
  } // prettier-ignore
  try {
    if (args.cut) {
      const t0 = Date.now()
      const report = await runCut(store, deps, args.cut, args)
      const { outcome, transcript, ...rest } = report.result
      if (args.transcriptOut)
        writeFileSync(args.transcriptOut, JSON.stringify(transcript))
      if (args.out) writeFileSync(args.out, JSON.stringify(outcome))
      console.log(
        JSON.stringify({
          cut: report.cutKey,
          written: report.written,
          stored: report.stored,
          status: outcome.status,
          confidence: outcome.confidence,
          lines: outcome.lines.length,
          wallS: Math.round((Date.now() - t0) / 100) / 10,
          usage,
          ...rest,
          comparison: report.comparison,
        })
      ) // prettier-ignore
    } else if (args.watch) {
      const controller = new AbortController()
      for (const sig of ['SIGINT', 'SIGTERM'])
        process.on(sig, () => controller.abort())
      await watchQueue(store, deps, controller.signal, { budget })
    } else if (budget.reached()) {
      log(`daily budget reached (${budget.used()}/${budget.max} songs)`)
      console.log(JSON.stringify({ processed: false, budgetReached: true }))
    } else {
      const processed = await runNext(store, deps, () => budget.spend())
      console.log(JSON.stringify({ processed }))
    }
  } finally {
    await store.close()
  }
}

if (import.meta.main) {
  main().catch((error: Error) => {
    console.error(`[lyrics] ${error.name}: ${error.message}`)
    process.exit(1)
  })
}
