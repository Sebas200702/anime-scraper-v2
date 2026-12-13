/**
 * @module lyric-aligner/run-process
 * Run an external command with a timeout (Bun.spawn), capturing output.
 */

export interface ProcessResult {
  code: number
  stdout: Uint8Array
  stderr: string
}

/** Spawn `cmd`; kills it after `timeoutS`. Never throws on a non-zero exit. */
export async function runProcess(
  cmd: string[],
  timeoutS: number
): Promise<ProcessResult> {
  const proc = Bun.spawn(cmd, {
    stdout: 'pipe',
    stderr: 'pipe',
    stdin: 'ignore',
  })
  const timer = setTimeout(() => proc.kill(), timeoutS * 1000)
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).arrayBuffer(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    return { code, stdout: new Uint8Array(stdout), stderr }
  } finally {
    clearTimeout(timer)
  }
}
