import { afterAll, describe, expect, setSystemTime, test } from 'bun:test'
import { createServer } from 'node:http'
import { type AddressInfo, createServer as createTcpServer } from 'node:net'
import { proxyManager } from '../src/core/proxyManager.js'
import { RateGate } from '../src/core/rateGate.js'
import { TaskDispatcher } from '../src/core/taskDispatcher.js'
import { fetcher } from '../src/libs/fetcher.js'
import { FetchError } from '../src/libs/httpError.js'
import type { ProxyState } from '../src/types/index.js'

const originalProxies = proxyManager.proxies
afterAll(() => {
  proxyManager.proxies = originalProxies
})

const state = (url: string): ProxyState => ({
  url,
  failures: 0,
  lastUsed: 0,
  cooldownUntil: 0,
  totalRequests: 0,
})

const refused = () =>
  new FetchError({ kind: 'blocked', url: 'https://x/1', status: 407 })

const setup = (urls: (string | null)[]) => {
  const reported: (string | undefined)[] = []
  let next = 0
  const dispatcher = new TaskDispatcher({
    maxInFlight: 1,
    maxConsecutiveFailures: 1,
    gate: new RateGate({ now: () => 0, sleep: async () => {} }),
    acquireProxy: () => {
      const url = urls[Math.min(next++, urls.length - 1)]
      return url ? state(url) : null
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
    const { dispatcher } = setup(['http://a:1', null])

    const { summary, used, errors } = await drain(dispatcher, onlyB)

    expect(used).toEqual(['http://a:1'])
    expect(errors).toHaveLength(0)
    expect(summary).toMatchObject({
      failed: 0,
      unprocessedIds: [1],
      aborted: true,
      noProxy: true,
    })
  })

  test('gives up after a few proxies without failing the task', async () => {
    const urls = [1, 2, 3, 4, 5, 6].map((n) => `http://p:${n}`)
    const { dispatcher } = setup(urls)

    const { summary, used, errors } = await drain(dispatcher, onlyB)

    expect(used).toEqual(urls.slice(0, 4))
    expect(errors).toHaveLength(0)
    expect(summary).toMatchObject({ failed: 0, unprocessedIds: [1] })
    expect(summary.aborted).toBe(false)
  })

  test('a task out of swaps twice in one run stops the source', async () => {
    const urls = Array.from({ length: 50 }, (_, n) => `http://p:${n}`)
    const { dispatcher } = setup(urls)

    const first = await drain(dispatcher, onlyB)
    const second = await drain(dispatcher, onlyB)

    expect(first.summary.aborted).toBe(false)
    expect(second.summary).toMatchObject({
      failed: 0,
      unprocessedIds: [1],
      aborted: true,
      noProxy: true,
    })
  })

  test('the same proxy handed out again is no failure of the task', async () => {
    const { dispatcher } = setup(['http://a:1'])

    const { summary, used, errors } = await drain(dispatcher, onlyB)

    expect(used).toEqual(['http://a:1'])
    expect(errors).toHaveLength(0)
    expect(summary.unprocessedIds).toEqual([1])
  })
})

/** 50 proxies y 20 tareas contra el pool real; `answer` decide cada request. */
const drainPool = async (
  answer: (request: number) => void,
  { batch = false, maxInFlight = 1 } = {}
) => {
  proxyManager.proxies = Array.from({ length: 50 }, (_, n) =>
    state(`http://p:${n}`)
  )
  const failed: number[] = []
  let requests = 0
  const dispatcher = new TaskDispatcher({
    maxInFlight,
    maxConsecutiveFailures: 10,
    fetchBatchSize: batch ? 2 : undefined,
    gate: new RateGate({ now: () => 0, sleep: async () => {} }),
    acquireProxy: () => proxyManager.acquireFor(),
    limitsFor: () => ({
      host: 'kitsu.io',
      limits: { perSecond: 0, perMinute: 1e9 },
    }),
    reportProxy: (url, error) => {
      if (url && error) proxyManager.reportFailure(url, error.status)
    },
  })
  const tasks = Array.from({ length: 20 }, (_, id) => ({ id, taskType: 't' }))
  const summary = await dispatcher.drain(tasks, {
    run: async () => answer(requests++),
    runBatch: batch
      ? async (group) => {
          answer(requests++)
          return new Map(group.map((task) => [task.id, undefined]))
        }
      : undefined,
    onDone: () => {},
    onError: (task) => {
      failed.push(task.id)
    },
  })
  return { summary, failed, requests }
}

describe('a pool of 50 proxies', () => {
  for (const batch of [false, true]) {
    for (const maxInFlight of [1, 10]) {
      const name = `${batch ? 'batched' : 'single'}, ${maxInFlight} in flight`

      test(`all refusing stops early and fails no task (${name})`, async () => {
        const { summary, failed, requests } = await drainPool(
          () => {
            throw refused()
          },
          { batch, maxInFlight }
        )

        expect(failed).toEqual([])
        expect(summary).toMatchObject({
          processed: 0,
          failed: 0,
          byKind: {},
          aborted: true,
          noProxy: true,
        })
        expect(summary.unprocessedIds.toSorted((a, b) => a - b)).toEqual(
          Array.from({ length: 20 }, (_, id) => id)
        )
        expect(requests).toBeLessThan(50)
      })
    }
  }

  test('one unlucky task does not stop the others', async () => {
    const { summary, failed } = await drainPool((request) => {
      if (request < 4) throw refused()
    })

    expect(failed).toEqual([])
    expect(summary).toMatchObject({ processed: 19, unprocessedIds: [0] })
    expect(summary.aborted).toBe(false)
  })

  test('a 403 of the source still counts for the task', async () => {
    const { summary, failed } = await drainPool(() => {
      throw new FetchError({ kind: 'blocked', url: 'https://x/1', status: 403 })
    })

    expect(failed).toHaveLength(10)
    expect(summary).toMatchObject({ failed: 10, byKind: { blocked: 10 } })
    expect(summary.noProxy).toBeUndefined()
  })
})

describe('proxyManager: a 407', () => {
  test('sets the proxy aside for a while, not for good', () => {
    proxyManager.proxies = [state('http://a:1')]
    setSystemTime(new Date('2026-01-01T00:00:00Z'))
    try {
      for (let i = 0; i < 20; i++) proxyManager.reportFailure('http://a:1', 407)
      proxyManager.reportFailure('http://a:1')
      setSystemTime(new Date('2026-01-01T00:01:00Z'))
      expect(proxyManager.acquireFor()).toBeNull()
      setSystemTime(new Date('2026-01-01T00:11:00Z'))
      expect(proxyManager.acquireFor()?.url).toBe('http://a:1')
    } finally {
      setSystemTime()
    }
  })

  test('a shard never hands out a refused proxy', () => {
    proxyManager.proxies = [state('http://a:1'), state('http://b:1')]

    proxyManager.reportFailure('http://a:1', 407)

    expect(proxyManager.acquireFor({ index: 0, count: 2 })?.url).toBe(
      'http://b:1'
    )
  })

  test('without a configured pool the request goes direct', () => {
    proxyManager.proxies = []

    expect(proxyManager.acquireFor()).toBeUndefined()
  })

  test('with every proxy refused, no task leaves without one', async () => {
    proxyManager.proxies = [state('http://a:1'), state('http://b:1')]
    const used: (string | undefined)[] = []
    const dispatcher = new TaskDispatcher({
      maxInFlight: 1,
      gate: new RateGate({ now: () => 0, sleep: async () => {} }),
      acquireProxy: () => proxyManager.acquireFor(),
      limitsFor: () => ({
        host: 'kitsu.io',
        limits: { perSecond: 0, perMinute: 1e9 },
      }),
      reportProxy: (url, error) => {
        if (url && error) proxyManager.reportFailure(url, error.status)
      },
    })
    const tasks = Array.from({ length: 20 }, (_, id) => ({ id, taskType: 't' }))

    const summary = await dispatcher.drain(tasks, {
      run: async (_task, proxy) => {
        used.push(proxy)
        throw refused()
      },
      onDone: () => {},
      onError: () => {},
    })

    expect(used).toEqual(['http://a:1', 'http://b:1'])
    expect(summary.failed).toBe(0)
    expect(summary.unprocessedIds).toHaveLength(20)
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

describe('fetcher: a 407 to CONNECT', () => {
  test.skipIf(!process.versions.bun)('is read as a 407', async () => {
    const proxy = createTcpServer((socket) => {
      socket.on('error', () => {})
      socket.once('data', () =>
        socket.end(
          'HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'
        )
      )
    })
    await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done))
    const { port } = proxy.address() as AddressInfo

    try {
      await expect(
        fetcher({
          url: 'https://ingest-proxy-check.invalid/ok',
          agent: `http://127.0.0.1:${port}`,
          retry: { baseDelayMs: 0 },
        })
      ).rejects.toMatchObject({ status: 407, kind: 'blocked' })
    } finally {
      proxy.close()
    }
  })
})
