/** Lines of one member of a compressed archive, streamed: nothing extracted. */
import { spawn } from 'node:child_process'

/**
 * Splits on `\n` only: JSON strings may hold U+2028, which `readline` also
 * takes as the end of a line.
 */
export async function* splitLines(
  chunks: AsyncIterable<string>
): AsyncGenerator<string> {
  let rest = ''
  for await (const chunk of chunks) {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop() ?? ''
    yield* lines
  }
  if (rest) yield rest
}

export async function* memberLines(
  archive: string,
  member: string
): AsyncGenerator<string> {
  const tar = spawn('tar', ['-xOf', archive, '--wildcards', member], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const closed = new Promise<number | null>((resolve) =>
    tar.on('close', resolve)
  )
  tar.stdout.setEncoding('utf8')
  yield* splitLines(tar.stdout)
  const code = await closed
  if (code !== 0) throw new Error(`tar ${archive} ended with ${code}`)
}
