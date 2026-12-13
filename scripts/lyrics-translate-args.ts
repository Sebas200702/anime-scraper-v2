/**
 * Argument parsing of the `lyrics:translate` CLI.
 */
export interface CliArgs {
  cut?: string
  music?: number
  langs?: string[]
  force: boolean
  dryRun: boolean
  missing: boolean
  limit?: number
}

/** Parse argv (`--flag value` or `--flag=value`). */
export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { force: false, dryRun: false, missing: false }
  for (let i = 0; i < argv.length; i++) {
    const [flag = '', inline] = (argv[i] ?? '').split('=')
    const value = () => inline ?? argv[++i]
    if (flag === '--cut') args.cut = value()
    else if (flag === '--music') args.music = Number(value())
    else if (flag === '--langs')
      args.langs = (value() ?? '').split(',').filter(Boolean)
    else if (flag === '--force') args.force = true
    else if (flag === '--dry-run') args.dryRun = true
    else if (flag === '--missing') args.missing = true
    else if (flag === '--limit') args.limit = Number(value())
    else throw new Error(`unknown argument: ${flag}`)
  }
  if (!args.cut && !args.music && !args.missing)
    throw new Error(
      'usage: lyrics:translate --music <id> | --cut version:<id> | --missing'
    )
  return args
}
