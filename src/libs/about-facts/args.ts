export interface AboutArgs {
  dry: boolean
  limit?: number
  allowRemote: boolean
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
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  return args
}
