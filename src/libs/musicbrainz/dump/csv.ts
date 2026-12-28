/** One line of a CSV file: quoted fields may hold commas and quotes. */
export const csvFields = (line: string): string[] => {
  const out: string[] = []
  let at = 0
  while (at <= line.length) {
    if (line[at] !== '"') {
      const end = line.indexOf(',', at)
      out.push(line.slice(at, end < 0 ? line.length : end))
      at = end < 0 ? line.length + 1 : end + 1
      continue
    }
    let value = ''
    let from = at + 1
    for (;;) {
      const quote = line.indexOf('"', from)
      if (quote < 0) return [...out, value + line.slice(from)]
      value += line.slice(from, quote)
      if (line[quote + 1] !== '"') {
        out.push(value)
        at = quote + 2
        break
      }
      value += '"'
      from = quote + 2
    }
  }
  return out
}
