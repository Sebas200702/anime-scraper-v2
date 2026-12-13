/**
 * Lyric alignment worker CLI (TypeScript, Bun).
 *
 *   bun run lyrics:align --cut version:15105 --once [--engine auto]
 *   bun run lyrics:align --watch              (poll the pending queue)
 *   bun run lyrics:align --once               (one queued cut)
 *
 * Flags: `--engine whispercpp|gemini|auto`, `--force` (overwrite a finished
 * row), `--if-better` (overwrite only when the result is better), `--out
 * <file>` (save the candidate lines as JSON), `--transcript-lyrics
 * auto|never|always` (build lines from the transcript when the lyrics do not
 * match the audio; default auto), `--transcript-out <file>` (save the ASR
 * words) and `--transcript-in <file>` (replay them, no ASR call). Without `--force`/`--if-better`
 * a finished row is never touched (dry run + comparison).
 */
import { writeFileSync } from 'node:fs'
import {
  createReplay,
  readTranscript,
} from '../src/libs/lyric-aligner/asr/replay.js'
import {
  makeEngines,
  makeSongTranslator,
  makeTranslator,
} from '../src/libs/lyric-aligner/asr/select.js'
import {
  type EngineChoice,
  loadConfig,
} from '../src/libs/lyric-aligner/config.js'
import { createStore } from '../src/libs/lyric-aligner/db/store.js'
import {
  TRANSCRIPT_LYRICS_MODES,
  type TranscriptLyricsMode,
} from '../src/libs/lyric-aligner/transcript-lines.js'
import {
  runCut,
  runNext,
  watchQueue,
} from '../src/libs/lyric-aligner/worker.js'

export interface CliArgs {
  cut?: string
  once: boolean
  watch: boolean
  force: boolean
  ifBetter: boolean
  engine?: EngineChoice
  out?: string
  transcriptLyrics?: TranscriptLyricsMode
  transcriptOut?: string
  transcriptIn?: string
}

/** Parse argv (`--flag` or `--flag value` / `--flag=value`). */
export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    once: false,
    watch: false,
    force: false,
    ifBetter: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const [flag = '', inline] = (argv[i] ?? '').split('=')
    const value = () => inline ?? argv[++i]
    if (flag === '--cut') args.cut = value()
    else if (flag === '--engine') args.engine = value() as EngineChoice
    else if (flag === '--out') args.out = value()
    else if (flag === '--transcript-out') args.transcriptOut = value()
    else if (flag === '--transcript-in') args.transcriptIn = value()
    else if (flag === '--transcript-lyrics') {
      const mode = value() as TranscriptLyricsMode
      if (!TRANSCRIPT_LYRICS_MODES.includes(mode))
        throw new Error('--transcript-lyrics must be auto|never|always')
      args.transcriptLyrics = mode
    } else if (flag === '--once') args.once = true
    else if (flag === '--watch') args.watch = true
    else if (flag === '--force') args.force = true
    else if (flag === '--if-better') args.ifBetter = true
    else throw new Error(`unknown argument: ${flag}`)
  }
  return args
}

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
  const store = createStore(config.databaseUrl, config)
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
    translator: makeTranslator(config),
    songTranslator: makeSongTranslator(),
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
      await watchQueue(store, deps, controller.signal)
    } else {
      console.log(JSON.stringify({ processed: await runNext(store, deps) }))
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
