import { chunk } from '../../utils/chunk.js'
import { DeferredError } from '../images/wikidata/deferred.js'
import type { State, Step, StepReport } from './types.js'

export interface RunnerDeps {
  state: State
  dry?: boolean
  limit?: number
  /** Epoch ms after which no batch starts. */
  deadline?: number
  now?: () => number
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

const runStep = async (step: Step, deps: RunnerDeps): Promise<StepReport> => {
  const now = deps.now ?? Date.now
  const report: StepReport = {
    step: step.name,
    tried: 0,
    filled: 0,
    skipped: 0,
    failed: 0,
    left: 0,
  }
  let due = 0
  try {
    const candidates = await step.candidates()
    const open = await deps.state.due(step, candidates)
    report.skipped = candidates.length - open.length
    const ids = open.slice(0, deps.limit)
    due = open.length
    for (const part of deps.dry ? [] : chunk(ids, step.batch)) {
      if (now() >= (deps.deadline ?? Number.POSITIVE_INFINITY)) break
      // A batch that fails is left unmarked; the later ones still run.
      try {
        const out = await step.run(part, deps.deadline)
        const failed = new Set(out.failed)
        const again = new Set(out.again)
        const done = part.filter((id) => !failed.has(id) && !again.has(id))
        const soon = new Set(out.soon)
        await deps.state.mark(
          step,
          done.filter((id) => !soon.has(id))
        )
        if (soon.size)
          await deps.state.mark(
            step,
            done.filter((id) => soon.has(id)),
            step.soonDays
          )
        report.tried += done.length
        report.filled += out.filled
        report.failed += failed.size
      } catch (error) {
        // Not a failure: the next run takes it from here.
        if (error instanceof DeferredError) break
        report.failed += part.length
        report.error = messageOf(error)
      }
    }
  } catch (error) {
    if (!(error instanceof DeferredError)) report.error = messageOf(error)
  }
  report.left = due - report.tried - report.failed
  return report
}

/** One step at a time, in list order; a failure never stops the next one. */
export const runRefresh = async (
  steps: Step[],
  deps: RunnerDeps
): Promise<StepReport[]> => {
  const out: StepReport[] = []
  for (const step of steps) out.push(await runStep(step, deps))
  return out
}

export const exitCode = (report: StepReport[]): 0 | 1 =>
  report.some((r) => r.error || r.failed > 0) ? 1 : 0
