import type { ModelsClient } from '../src/libs/lyric-aligner/translate/gemini-translate.js'

export const KEY = 'AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKE12345'
export const env: Record<string, string> = {
  GEMINI_API_KEY: KEY,
  GEMINI_MIN_INTERVAL_S: '0',
}

export type Params = {
  model: string
  contents: string
  config: Record<string, any>
}

/** Fake client answering every numbered line with `<target>:<text>`. */
export function fake(answer?: (p: Params, n: number) => string) {
  const calls: Params[] = []
  const client: ModelsClient = {
    models: {
      async generateContent(params) {
        const p = params as unknown as Params
        calls.push(p)
        const targets = Object.keys(
          p.config.responseSchema.items.properties
        ).filter((k) => k !== 'i')
        const rows = [...p.contents.matchAll(/^(\d+)\. (.*)$/gm)].map((m) => ({
          i: Number(m[1]),
          ...Object.fromEntries(
            targets.map((t) => [
              t,
              `${t}:${m[2]?.replace(/[^\x00-\x7f]/g, 'x')}`,
            ])
          ),
        }))
        return {
          text: answer ? answer(p, calls.length) : JSON.stringify(rows),
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
        }
      },
    },
  }
  return { calls, make: () => client }
}
