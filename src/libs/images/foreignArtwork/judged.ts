/** Verdicts decided by looking at the images, for what the rules leave open. */
import { readFile } from 'node:fs/promises'
import type { Finding } from './evaluate.js'

export interface Judged {
  malId: number
  key: string
  verdict: 'match' | 'franchise' | 'foreign'
  evidence: string
}

export const loadJudged = async (): Promise<Judged[]> =>
  JSON.parse(await readFile(new URL('judged.json', import.meta.url), 'utf8'))

/** Only `review` findings change; a rule verdict is never overridden. */
export const applyJudged = (findings: Finding[], judged: readonly Judged[]) => {
  const bySlot = new Map(judged.map((j) => [`${j.malId} ${j.key}`, j]))
  for (const finding of findings) {
    const decided = bySlot.get(`${finding.malId} ${finding.key}`)
    if (!decided || finding.verdict !== 'review') continue
    finding.verdict = decided.verdict
    finding.evidence = `judged by eye: ${decided.evidence}`
    if (decided.verdict === 'foreign')
      finding.reason = finding.owner?.genres.some((g) => /anim/i.test(g))
        ? 'different-title'
        : 'live-action'
  }
}
