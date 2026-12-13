/** Opaque series ref: titles to re-match on each language host + known paths. */
export interface NovelCoolSeriesState {
  readonly titles: readonly string[]
  /** Subdomain -> series path (`/novel/X.html`) already located. */
  readonly paths: Readonly<Record<string, string>>
}

export const encodeState = (state: NovelCoolSeriesState): string =>
  JSON.stringify(state)

export const decodeState = (ref: string): NovelCoolSeriesState | undefined => {
  try {
    const value = JSON.parse(ref) as Partial<NovelCoolSeriesState> | null
    if (value === null || !Array.isArray(value.titles)) return undefined
    const paths =
      value.paths !== null && typeof value.paths === 'object' ? value.paths : {}
    return {
      titles: value.titles.filter((title) => typeof title === 'string'),
      paths,
    }
  } catch {
    return undefined
  }
}
