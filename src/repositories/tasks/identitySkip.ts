/**
 * A task skipped by the identity gate would be skipped again with the same
 * data, at the cost of provider lookups: no timer re-arms it. A new id does
 * (new task, or the episode payload refresh).
 */
export const notIdentitySkip = (alias: string) =>
  `(${alias}.status <> 'skipped' OR coalesce(${alias}.skip_reason, '') NOT LIKE 'identity:%')`
