/**
 * @module lyric-aligner/asr/lock
 * Machine-wide single-process lock (exclusive-create file with a pid), so
 * only one whisper-cli / ffmpeg-heavy step runs at a time.
 */
import { open, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const LOCK_PATH = join(tmpdir(), 'lyric-aligner-whisper.lock')

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function tryAcquire(path: string): Promise<boolean> {
  try {
    const handle = await open(path, 'wx')
    await handle.writeFile(String(process.pid))
    await handle.close()
    return true
  } catch {
    const owner = Number(await readFile(path, 'utf8').catch(() => ''))
    if (!owner || !alive(owner)) await rm(path, { force: true }) // stale
    return false
  }
}

/** Run `fn` holding the lock; waits up to `timeoutS` for it. */
export async function withLock<T>(
  fn: () => Promise<T>,
  timeoutS: number,
  path = LOCK_PATH
): Promise<T> {
  const deadline = Date.now() + timeoutS * 1000
  while (!(await tryAcquire(path))) {
    if (Date.now() > deadline) throw new Error('whisper lock busy')
    await Bun.sleep(500)
  }
  try {
    return await fn()
  } finally {
    await rm(path, { force: true })
  }
}
