import type { MissingArgs } from './types.js'

const readValue = (argv: string[], name: string): string | undefined => {
  const eq = argv.find((arg) => arg.startsWith(`${name}=`))
  if (eq) return eq.slice(name.length + 1)
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : undefined
}

/** CLI de `initializeMissingTasks`: `--target <name> [--dry] [--limit N]`. */
export const parseMissingArgs = (argv: string[]): MissingArgs => {
  const target = readValue(argv, '--target')
  if (!target) throw new Error('Falta --target <nombre>')

  const rawLimit = readValue(argv, '--limit')
  let limit: number | undefined
  if (rawLimit !== undefined) {
    limit = Number(rawLimit)
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new Error(`--limit inválido: ${rawLimit}`)
    }
  }
  return { target, dry: argv.includes('--dry'), limit }
}
