import { closeDb } from '../libs/db.js'
import { parseMissingArgs } from '../libs/missingTasks/args.js'
import {
  MISSING_TARGETS,
  getMissingTarget,
} from '../libs/missingTasks/targets.js'
import { enqueueMissing } from '../repositories/missingTasks.js'

/**
 * "Missing-field" initializer: encola solo las filas del catálogo a las que
 * les falta el campo (preset `--target`). Ver `docs/BACKFILL.md`.
 *
 *   bun src/scripts/initializeMissingTasks.ts --target mal-details-missing --dry
 *   bun src/scripts/initializeMissingTasks.ts --list
 */
const main = async () => {
  if (process.argv.includes('--list')) {
    for (const [name, t] of Object.entries(MISSING_TARGETS)) {
      console.log(`${name}: ${t.description}`)
    }
    return
  }
  const args = parseMissingArgs(process.argv.slice(2))
  const result = await enqueueMissing(getMissingTarget(args.target), args)
  const mode = args.dry ? 'DRY (sin escribir)' : 'enqueued'
  console.log(
    `${args.target} [${mode}]: matched=${result.matched} created=${result.created} rearmed=${result.rearmed}`
  )
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(closeDb)
