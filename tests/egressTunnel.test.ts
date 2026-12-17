import { afterEach, describe, expect, test } from 'bun:test'
import {
  EgressDownError,
  setEgressGuard,
  throughEgress,
} from '../src/libs/egress/guard.js'
import { TunnelMonitor } from '../src/libs/egress/tunnel-monitor.js'
import {
  buildWireproxyConf,
  decodeWireguardConf,
  listEndpoints,
} from '../src/libs/egress/wireguard-conf.js'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { SiteClient } from '../src/libs/manga-providers/site-client.js'
import { createProviderFetch } from '../src/libs/video-providers/provider-proxy.js'

const until = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !check(); i += 1) await Bun.sleep(5)
  expect(check()).toBe(true)
}

const monitors: TunnelMonitor[] = []
const FAST = {
  checkIntervalMs: 10,
  settleMs: 5,
  retryDelayMs: 10,
  readyWaitMs: 20,
}

/** A tunnel that only works while `state.works` accepts its endpoint. */
const setup = (works: (endpoint: string) => boolean) => {
  const state = { works, launched: [] as string[] }
  const monitor = new TunnelMonitor({
    ...FAST,
    endpoints: ['a:1', 'b:2', 'c:3'],
    launch: async (endpoint) => {
      state.launched.push(endpoint)
    },
    probe: async () => state.works(state.launched.at(-1) ?? ''),
  })
  monitors.push(monitor)
  return { state, monitor }
}

afterEach(() => {
  for (const monitor of monitors.splice(0)) monitor.stop()
  setEgressGuard(undefined)
})

describe('TunnelMonitor', () => {
  test('moves to the next endpoint when one does not answer', async () => {
    const { state, monitor } = setup((endpoint) => endpoint === 'c:3')
    monitor.start()
    await until(() => monitor.status().up)
    expect(monitor.status().endpoint).toBe('c:3')
    expect(state.launched).toEqual(['a:1', 'a:1', 'b:2', 'c:3'])
  })

  test('restarts a tunnel that dies and recovers it', async () => {
    const { state, monitor } = setup(() => true)
    monitor.start()
    await until(() => monitor.status().up)
    state.works = () => false
    await until(() => !monitor.status().up)
    state.works = () => true
    await until(() => monitor.status().up)
    expect(monitor.status().restarts).toBeGreaterThan(0)
    expect(monitor.status().outages).toBe(1)
  })

  test('a failed request marks a dead tunnel down at once', async () => {
    const { state, monitor } = setup(() => true)
    monitor.start()
    await until(() => monitor.status().up)
    state.works = () => false
    expect(await monitor.confirm()).toBe(false)
    expect(monitor.status().up).toBe(false)
  })
})

describe('throughEgress', () => {
  const guard = (up: boolean, alive = up) =>
    setEgressGuard({
      ready: async () => up,
      confirm: async () => alive,
      status: () => ({ up, outages: 0 }),
    })

  test('never sends a request while the tunnel is down', async () => {
    guard(false)
    let sent = false
    const request = throughEgress(async () => {
      sent = true
    })
    await expect(request).rejects.toBeInstanceOf(EgressDownError)
    expect(sent).toBe(false)
  })

  test('keeps the source error when the tunnel is fine', async () => {
    guard(true)
    const request = throughEgress(async () => {
      throw new Error('source timeout')
    })
    await expect(request).rejects.toThrow('source timeout')
  })

  test('a tunnel that drops and returns mid-request is not a source error', async () => {
    let outages = 1
    setEgressGuard({
      ready: async () => true,
      confirm: async () => true,
      status: () => ({ up: true, outages }),
    })
    const request = throughEgress(async () => {
      outages += 1
      throw new Error('timeout')
    })
    await expect(request).rejects.toBeInstanceOf(EgressDownError)
  })

  test('a dead tunnel does not pause the source', async () => {
    guard(true, false)
    const store = createMemoryStore()
    const client = new SiteClient({
      id: 'demo',
      store,
      intervalMs: 0,
      fetchImpl: createProviderFetch('http://127.0.0.1:1'),
    })
    for (let i = 0; i < 6; i += 1) {
      await expect(client.text('https://example.test/')).rejects.toBeInstanceOf(
        EgressDownError
      )
    }
  })
})

describe('wireguard conf', () => {
  const PROFILE =
    '[Interface]\r\nPrivateKey = secret\r\n[Peer]\r\nPublicKey = k\r\nEndpoint = engage.cloudflareclient.com:2408\r\n'

  test('lists the own endpoint first, without repeats', () => {
    const conf = decodeWireguardConf(btoa(PROFILE))
    expect(listEndpoints(conf)).toEqual([
      'engage.cloudflareclient.com:2408',
      'engage.cloudflareclient.com:500',
      'engage.cloudflareclient.com:1701',
      'engage.cloudflareclient.com:4500',
    ])
    const built = buildWireproxyConf(conf, 'host:500', '127.0.0.1:1081')
    expect(built).toContain('Endpoint = host:500\n')
    expect(built).not.toContain(':2408')
    expect(built).toEndWith('[http]\nBindAddress = 127.0.0.1:1081\n')
  })

  test('rejects a broken profile without showing it', () => {
    expect(() => decodeWireguardConf(btoa('PrivateKey = secret'))).toThrow(
      /^WARP_WIREGUARD_CONF_B64 is not a base64 WireGuard profile$/
    )
  })
})
