/**
 * Gemini lyric translation CLI (TypeScript, Bun).
 *
 *   bun run lyrics:translate --cut version:15105 [--langs es,en] [--force]
 *   bun run lyrics:translate --music 6055 [--langs es,en] [--force]
 *   ... --dry-run      (print a quality sample, write nothing)
 *
 * Translates the WHOLE song in one request and stores `es`/`en` on the cut
 * lines (by `sourceIndex`); `--music` patches every aligned cut of the track
 *. Without `--force` existing
 * translations are kept and only missing ones are filled.
 */
import { makeSongTranslator } from '../src/libs/lyric-aligner/asr/select.js'
import { loadConfig } from '../src/libs/lyric-aligner/config.js'
import { createStore } from '../src/libs/lyric-aligner/db/store.js'
import { detectLanguage, sourceLines } from '../src/libs/lyric-aligner/lrc.js'
import {
  patchLines,
  translateSong,
} from '../src/libs/lyric-aligner/translate/retranslate.js'

export interface CliArgs {
  cut?: string
  music?: number
  langs?: string[]
  force: boolean
  dryRun: boolean
}

/** Parse argv (`--flag value` or `--flag=value`). */
export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { force: false, dryRun: false }
  for (let i = 0; i < argv.length; i++) {
    const [flag = '', inline] = (argv[i] ?? '').split('=')
    const value = () => inline ?? argv[++i]
    if (flag === '--cut') args.cut = value()
    else if (flag === '--music') args.music = Number(value())
    else if (flag === '--langs')
      args.langs = (value() ?? '').split(',').filter(Boolean)
    else if (flag === '--force') args.force = true
    else if (flag === '--dry-run') args.dryRun = true
    else throw new Error(`unknown argument: ${flag}`)
  }
  if (!args.cut && !args.music)
    throw new Error('usage: lyrics:translate --music <id> | --cut version:<id>')
  return args
}

const words = (text = '') => text.split(/\s+/).slice(0, 8).join(' ')

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const config = loadConfig()
  const usage = { prompt: 0, output: 0, calls: 0 }
  const song = makeSongTranslator({
    onUsage: (u) => {
      usage.prompt += u.prompt
      usage.output += u.output
      usage.calls++
    },
  })
  if (!song)
    throw new Error('no Gemini API key (or LYRICS_TRANSLATE_ENGINE=libre)')
  const store = createStore(config.databaseUrl, config)
  const t0 = Date.now()
  try {
    const cut = args.cut ? await store.getCut(args.cut) : null
    const musicId = cut?.musicId ?? args.music
    if (args.cut && !cut) throw new Error(`no such cut: ${args.cut}`)
    if (!musicId) throw new Error('no music id')
    const lyrics = await store.lyrics(musicId)
    if (!lyrics) throw new Error('no lyrics stored for this track')
    const { texts, times } = sourceLines(lyrics)
    const lang = detectLanguage(texts)
    const targets = args.langs ?? config.translateLangs
    const cuts = cut ? [cut] : await store.cutsOfMusic(musicId)
    const indices = cut
      ? (cut.lines ?? []).flatMap((l) =>
          l.sourceIndex === undefined ? [] : [l.sourceIndex]
        )
      : texts.map((_, i) => i)
    const input = {
      texts,
      times,
      lyrics,
      lang,
      targets,
      song,
      info: { title: lyrics.title },
    } // prettier-ignore
    const translated = await translateSong(indices, input)
    const samples: string[] = []
    let changed = 0
    for (const row of cuts) {
      const patched = patchLines(
        row.lines ?? [],
        translated,
        targets,
        args.force
      )
      changed += patched.changed
      for (const [n, line] of patched.lines.entries()) {
        const old = row.lines?.[n]
        const target = targets.find((t) => t !== lang) as 'es' | 'en'
        if (
          samples.length < 3 &&
          line[target] &&
          line[target] !== old?.[target]
        )
          samples.push(`${words(old?.[target])} => ${words(line[target])}`)
      }
      if (!args.dryRun && patched.changed > 0)
        await store.saveCutLines(row.id, patched.lines)
    }
    console.log(
      JSON.stringify({
        musicId,
        lang,
        targets,
        sourceLines: texts.length,
        cuts: cuts.length,
        changed,
        dryRun: args.dryRun,
        samples,
        usage,
        wallS: Math.round((Date.now() - t0) / 100) / 10,
      }) // prettier-ignore
    )
  } finally {
    await store.close()
  }
}

if (import.meta.main) {
  main().catch((error: Error) => {
    console.error(`[translate] ${error.name}: ${error.message}`)
    process.exit(1)
  })
}
