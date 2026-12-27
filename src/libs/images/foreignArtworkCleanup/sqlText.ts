/** Literal and statement text. The files run with `standard_conforming_strings`. */
export const TAG = '$foreign$'
export const SUFFIX = 'foreign_removed_20261226'

export const literal = (value: string | number | boolean | null): string => {
  if (value === null) return 'NULL'
  if (typeof value !== 'string') return String(value)
  if (value.includes('\0') || value.includes(TAG))
    throw new Error(`Unsafe SQL value: ${JSON.stringify(value)}`)
  return `'${value.replaceAll("'", "''")}'`
}

export const insertValues = (
  table: string,
  rows: (string | number | boolean | null)[][]
): string => {
  const out: string[] = []
  for (let i = 0; i < rows.length; i += 500) {
    const tuples = rows
      .slice(i, i + 500)
      .map((row) => `(${row.map(literal).join(', ')})`)
    out.push(`INSERT INTO ${table} VALUES\n${tuples.join(',\n')};`)
  }
  return out.join('\n')
}

/** Runs `body` only when the tables exist. */
export const whenTables = (tables: string[], body: string): string => {
  const test = tables
    .map((table) => `to_regclass('${table}') IS NOT NULL`)
    .join(' AND ')
  return `DO ${TAG}\nBEGIN\nIF ${test} THEN\n${body}\nEND IF;\nEND\n${TAG};`
}

export const transaction = (header: string, parts: string[]): string =>
  `${[
    header,
    'BEGIN;',
    'SET LOCAL standard_conforming_strings = on;',
    "SET LOCAL client_min_messages = 'warning';",
    ...parts.filter(Boolean),
    'COMMIT;',
  ].join('\n\n')}\n`
