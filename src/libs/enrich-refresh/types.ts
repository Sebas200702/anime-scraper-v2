export interface Outcome {
  /** Values written. */
  filled: number
  /** Ids not looked up: they are asked again on the next run. */
  failed?: number[]
  /** Ids to look at again on the next run, with nothing wrong: left unmarked. */
  again?: number[]
}

/** One entry of the list; a new source joins by adding one. */
export interface Step {
  /** Also the `task_type` of its state rows. */
  name: string
  /** A tried id is left alone this long; `ingest.task_policy` overrides it. */
  intervalDays: number
  batch: number
  /** Entities that lack something this step fills. */
  candidates(): Promise<number[]>
  run(ids: number[]): Promise<Outcome>
}

export interface State {
  /** Never tried first, then the longest ago; the rest are not due. */
  due(step: Step, ids: number[]): Promise<number[]>
  mark(step: Step, ids: number[]): Promise<void>
}

export interface StepReport {
  step: string
  tried: number
  filled: number
  skipped: number
  failed: number
  left: number
  error?: string
}
