export interface AboutArgs {
  dry: boolean
  limit?: number
  allowRemote: boolean
  /** CSV `mal_id,year,...` of the cleared birth dates. */
  years?: string
}

export const parseAboutArgs = (argv: readonly string[]): AboutArgs => {
  const args: AboutArgs = { dry: false, allowRemote: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry') args.dry = true
    else if (arg === '--allow-remote') args.allowRemote = true
    else if (arg === '--limit') {
      const limit = Number(argv[++i])
      if (!Number.isInteger(limit) || limit <= 0)
        throw new Error('Invalid --limit')
      args.limit = limit
    } else if (arg === '--years') {
      args.years = argv[++i]
      if (!args.years) throw new Error('Invalid --years')
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  return args
}

export const parseYears = (csv: string): Map<number, number> =>
  new Map(
    csv
      .trim()
      .split('\n')
      .slice(1)
      .map((line) => {
        const [id, year] = line.split(',').map(Number)
        if (!Number.isInteger(id) || !Number.isInteger(year))
          throw new Error(`Bad --years line: ${line}`)
        return [id as number, year as number]
      })
  )
