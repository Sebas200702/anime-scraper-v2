import { describe, expect, test } from 'bun:test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { proxyManager } from '../src/core/proxyManager.js'
import { RateGate } from '../src/core/rateGate.js'
import { TaskDispatcher } from '../src/core/taskDispatcher.js'
import { fetcher } from '../src/libs/fetcher.js'
import { FetchError } from '../src/libs/httpError.js'
import type { ProxyState } from '../src/types/index.js'

const state = (url: string): ProxyState => ({
  url,
  failures: 0,
  lastUsed: 0,
  cooldownUntil: 0,
  totalRequests: 0,
})

const refused = () =>
  new FetchError({ kind: 'blocked', url: 'https://x/1', status: 407 })

const setup = (urls: (string | undefined)[]) => {
  const reported: (string | undefined)[] = []
  let next = 0
  const dispatcher = new TaskDispatcher({
    maxInFlight: 1,
    maxConsecutiveFailures: 1,
    gate: new RateGate({ now: () => 0, sleep: async () => {} }),
    acquireProxy: () => {
      const url = urls[Math.min(next++, urls.length - 1)]
      return url ? state(url) : undefined
    },
    limitsFor: () => ({
      host: 'kitsu.io',
      limits: { perSecond: 0, perMinute: 1e9 },
    }),
    reportProxy: (url, error) => {
      if (error) reported.push(url)
    },
  })
  return { dispatcher, reported }
}

const drain = async (
  dispatcher: TaskDispatcher,
  answer: (proxy?: string) => string,
  batch = false
) => {
  const used: (string | undefined)[] = []
  const errors: unknown[] = []
  const call = (proxy?: string) => {
    used.push(proxy)
    return answer(proxy)
  }
  const summary = await dispatcher.drain([{ id: 1, taskType: 't' }], {
    run: async (_task, proxy) => call(proxy),
    runBatch: batch
      ? async (_tasks, proxy) => new Map([[1, call(proxy)]])
      : undefined,
    onDone: () => {},
    onError: (_task, error) => {
      errors.push(error)
    },
  })
  return { summary, used, errors }
}

const onlyB = (proxy?: string) => {
  if (proxy !== 'http://b:1') throw refused()
  return 'ok'
}

describe('TaskDispatcher: a proxy answering 407', () => {
  test('is reported and the task runs on another one', async () => {
    const { dispatcher, reported } = setup(['http://a:1', 'http://b:1'])

    const { summary, used } = await drain(dispatcher, onlyB)

    expect(used).toEqual(['http://a:1', 'http://b:1'])
    expect(reported).toEqual(['http://a:1'])
    expect(summary).toMatchObject({ processed: 1, failed: 0, byKind: {} })
    expect(summary.aborted).toBe(false)
  })

  test('works the same for a batch request', async () => {
    const { dispatcher } = setup(['http://a:1', 'http://b:1'])
    Object.assign((dispatcher as unknown as { options: object }).options, {
      fetchBatchSize: 5,
    })

    const { summary } = await drain(dispatcher, onlyB, true)

    expect(summary).toMatchObject({ processed: 1, failed: 0 })
  })

  test('never goes direct when no other proxy is left', async () => {
    const { dispatcher } = setup(['http://a:1', undefined])

    const { summary, used, errors } = await drain(dispatcher, onlyB)

    expect(used).toEqual(['http://a:1'])
    expect(errors).toHaveLength(1)
    expect(summary.byKind).toEqual({ proxy_auth: 1 })
  })

  test('gives up after a few proxies', async () => {
    const urls = [1, 2, 3, 4, 5, 6].map((n) => `http://p:${n}`)
    const { dispatcher } = setup(urls)

    const { summary, used } = await drain(dispatcher, onlyB)

    expect(used).toEqual(urls.slice(0, 4))
    expect(summary.byKind).toEqual({ proxy_auth: 1 })
  })
})

describe('proxyManager: a 407', () => {
  test('sets the proxy aside at once', () => {
    proxyManager.proxies = [state('http://a:1'), state('http://b:1')]

    proxyManager.reportFailure('http://a:1', 407)

    expect(proxyManager.getHealthSummary()).toMatchObject({ dead: 1 })
    expect(proxyManager.acquire()?.url).toBe('http://b:1')
  })
})

describe('fetcher: a 407 from the proxy', () => {
  test.skipIf(!process.versions.bun)(
    'does not retry through the same proxy',
    async () => {
      let hits = 0
      const proxy = createServer((_req, res) => {
        hits++
        res.writeHead(407)
        res.end('Proxy Authentication Required')
      })
      await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done))
      const { port } = proxy.address() as AddressInfo

      try {
        await expect(
          fetcher({
            url: 'http://ingest-proxy-check.invalid/ok',
            agent: `http://127.0.0.1:${port}`,
            retry: { baseDelayMs: 0 },
          })
        ).rejects.toMatchObject({ status: 407, retryable: true })
        expect(hits).toBe(1)
      } finally {
        proxy.close()
      }
    }
  )
})
