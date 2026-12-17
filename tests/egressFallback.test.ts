import { afterEach, describe, expect, test } from 'bun:test'
import { FailoverGuard } from '../src/libs/egress/failover.js'
import {
  createFallbackLine,
  parseFallbackProxies,
} from '../src/libs/egress/fallback.js'
import {
  EgressDownError,
  setEgressGuard,
  throughEgress,
} from '../src/libs/egress/guard.js'
import { startEgress } from '../src/libs/egress/start.js'
import { TunnelMonitor } from '../src/libs/egress/tunnel-monitor.js'

const until = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !check(); i += 1) await Bun.sleep(5)
  expect(check()).toBe(true)
}

const FAST = {
  checkIntervalMs: 10,
  settleMs: 0,
  retryDelayMs: 10,
  readyWaitMs: 20,
}
const stops: (() => void)[] = []

const setup = () => {
  const works = { warp: true, fallback: true }
  const line = (name: 'warp' | 'fallback') =>
    new TunnelMonitor({
      ...FAST,
      proxyUrl: () => `http://${name}`,
      probe: async () => works[name],
    })
  const warp = line('warp')
  const fallback = line('fallback')
  warp.start()
  fallback.start()
  stops.push(
    () => warp.stop(),
    () => fallback.stop()
  )
  const guard = new FailoverGuard(warp, fallback)
  setEgressGuard(guard)
  return { works, guard }
}

const send = () => throughEgress(async (proxy) => proxy)

afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  setEgressGuard(undefined)
})

describe('FailoverGuard', () => {
  test('uses WARP, moves to the fallback when it dies and comes back', async () => {
    const { works, guard } = setup()
    await until(() => guard.status().via === 'primary')
    expect(await send()).toBe('http://warp')
    works.warp = false
    await until(() => guard.status().via === 'fallback')
    expect(await send()).toBe('http://fallback')
    expect(guard.status().up).toBe(true)
    works.warp = true
    await until(() => guard.status().via === 'primary')
    expect(await send()).toBe('http://warp')
  })

  test('stays closed when both are down', async () => {
    const { works, guard } = setup()
    works.warp = false
    works.fallback = false
    await until(() => !guard.status().up)
    await Bun.sleep(30)
    await expect(send()).rejects.toBeInstanceOf(EgressDownError)
    expect(guard.status().via).toBeNull()
  })
})

describe('fallback proxies', () => {
  test('parses a list, skips unusable entries and adds credentials', () => {
    expect(
      parseFallbackProxies(
        'http://u:p@1.1.1.1:80, 2.2.2.2:81\nsocks5://3.3.3.3:1 nope',
        {
          user: 'a',
          pass: 'b',
        }
      )
    ).toEqual(['http://u:p@1.1.1.1', 'http://a:b@2.2.2.2:81'])
  })

  test('rotates to a working proxy without showing credentials', async () => {
    const logs: string[] = []
    const line = createFallbackLine(
      ['http://u:secret@1.1.1.1:80', 'http://u:secret@2.2.2.2:80'],
      {
        ...FAST,
        probe: async (proxy) => proxy.includes('2.2.2.2'),
        log: (event, data) => logs.push(JSON.stringify({ event, ...data })),
      }
    )
    stops.push(() => line.stop())
    line.start()
    await until(() => line.status().up)
    expect(line.proxyUrl).toBe('http://u:secret@2.2.2.2:80')
    expect(line.status().endpoint).toBe('proxy-2')
    expect(logs.join()).not.toContain('secret')
  })

  test('an unusable list still keeps production closed', async () => {
    const egress = startEgress({
      NODE_ENV: 'production',
      EGRESS_FALLBACK_PROXIES: 'nope',
    })
    expect(egress?.monitor.status().up).toBe(false)
    await egress?.stop()
  })
})
