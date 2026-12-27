/** Lines of one member of a compressed archive, streamed: nothing extracted. */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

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
  yield* createInterface({ input: tar.stdout, crlfDelay: Infinity })
  const code = await closed
  if (code !== 0) throw new Error(`tar ${archive} ended with ${code}`)
}
