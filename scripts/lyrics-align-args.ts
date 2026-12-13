/**
 * Argument parsing of the `lyrics:align` CLI.
 */
import type { EngineChoice } from '../src/libs/lyric-aligner/config.js'
import {
  TRANSCRIPT_LYRICS_MODES,
  type TranscriptLyricsMode,
} from '../src/libs/lyric-aligner/transcript-lines.js'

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
  allowFallback: boolean
}

/** Parse argv (`--flag` or `--flag value` / `--flag=value`). */
export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    once: false,
    watch: false,
    force: false,
    ifBetter: false,
    allowFallback: false,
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
    else if (flag === '--allow-fallback') args.allowFallback = true
    else throw new Error(`unknown argument: ${flag}`)
  }
  return args
}
