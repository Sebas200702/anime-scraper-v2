import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  readGeminiKey,
  redact,
} from '../src/libs/lyric-aligner/asr/gemini-key.js'
import {
  parseGeminiWords,
  usageTokens,
} from '../src/libs/lyric-aligner/asr/gemini-parse.js'
import {
  GeminiError,
  GeminiUnavailable,
  type InteractionsClient,
  createGemini,
  resetGeminiState,
} from '../src/libs/lyric-aligner/asr/gemini.js'
import { makeEngines } from '../src/libs/lyric-aligner/asr/select.js'
import { loadConfig } from '../src/libs/lyric-aligner/config.js'

export const KEY = 'AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKE12345'
export const RESPONSE = {
  steps: [
    {
      content: [
        {
          annotations: [
            {
              type: 'word_info',
              text: 'hello',
              start_offset: '0.100s',
              end_offset: '0.500s',
            },
            {
              type: 'word_info',
              text: ' world ',
              start_offset: '0.600s',
              end_offset: '1.000s',
            },
            { type: 'other', text: 'x' },
            {
              type: 'word_info',
              text: '',
              start_offset: '1s',
              end_offset: '2s',
            },
          ],
        },
      ],
    },
  ],
  usage: { total_input_tokens: 120, total_output_tokens: 30, model: 'x' },
} // prettier-ignore
const encode = async () => ({
  data: new Uint8Array([1, 2, 3]),
  mime: 'audio/mp3',
})

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message = 'boom'
  ) {
    super(message)
  }
}

export function harness(
  script: (call: number) => unknown,
  env: Record<string, string> = { GEMINI_API_KEY: KEY }
) {
  const sleeps: number[] = []
  const requests: Record<string, unknown>[] = []
  let calls = 0
  const client: InteractionsClient = {
    interactions: {
      create: async (params) => {
        requests.push(params)
        const next = script(calls++)
        if (next instanceof Error) throw next
        return next
      },
    },
  } // prettier-ignore
  const usage: Record<string, number>[] = []
  const transcriber = createGemini({
    env: { GEMINI_MIN_INTERVAL_S: '0', ...env },
    client: () => client,
    encode,
    sleep: async (ms) => {
      sleeps.push(ms)
    },
    onUsage: (u) => usage.push(u),
  }) // prettier-ignore
  return { transcriber, sleeps, requests, usage, calls: () => calls }
}
