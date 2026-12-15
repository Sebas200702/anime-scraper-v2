import { type Subprocess, spawn } from 'bun'
import { closeSync, openSync, writeFileSync } from 'node:fs'
import { getProviderProxyUrl } from '../video-providers/provider-proxy.js'
import { setEgressGuard } from './guard.js'
import { TunnelMonitor } from './tunnel-monitor.js'
import {
  buildWireproxyConf,
  decodeWireguardConf,
  listEndpoints,
} from './wireguard-conf.js'

const BIND_ADDRESS = '127.0.0.1:1081'
const CONF_PATH = '/tmp/wireproxy.conf'
const LOG_PATH = '/tmp/wireproxy.log'
const PROBE_URL = 'https://www.cloudflare.com/cdn-cgi/trace'
const PROBE_TIMEOUT_MS = 5_000

const log = (event: string, data: Record<string, unknown>): void =>
  console.log(JSON.stringify({ scope: 'egress', event, ...data }))

const createProbe = (proxy: string) => async (): Promise<boolean> => {
  const response = await fetch(PROBE_URL, {
    proxy,
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  } as RequestInit)
  await response.body?.cancel()
  return response.ok
}

/** Runs wireproxy, one process at a time, restarting it per endpoint. */
const createLauncher = (conf: string) => {
  let child: Subprocess | undefined
  const stop = async (): Promise<void> => {
    child?.kill('SIGKILL')
    await child?.exited
    child = undefined
  }
  const launch = async (endpoint: string): Promise<void> => {
    await stop()
    writeFileSync(CONF_PATH, buildWireproxyConf(conf, endpoint, BIND_ADDRESS), {
      mode: 0o600,
    })
    const output = openSync(LOG_PATH, 'w', 0o600)
    try {
      child = spawn(['wireproxy', '-c', CONF_PATH], {
        stdout: output,
        stderr: output,
      })
    } finally {
      closeSync(output)
    }
  }
  return { launch, stop }
}

const readProfile = (profile: string): string | undefined => {
  try {
    return decodeWireguardConf(profile)
  } catch (error) {
    log('invalid_profile', {
      error: error instanceof Error ? error.message : String(error),
    })
    return undefined
  }
}

export interface Egress {
  readonly monitor: TunnelMonitor
  stop(): Promise<void>
}

/**
 * Starts the provider egress: WARP when `WARP_WIREGUARD_CONF_B64` is set, or
 * only the monitor of an explicit `PROVIDER_PROXY_URL`. `undefined` when
 * neither is configured (local development). Call it before any provider is
 * built: they read `PROVIDER_PROXY_URL`.
 */
export const startEgress = (
  env: Record<string, string | undefined> = process.env
): Egress | undefined => {
  const external = getProviderProxyUrl(env)
  const profile = env.WARP_WIREGUARD_CONF_B64?.trim()
  if (external === undefined && !profile) return undefined

  // An unreadable profile keeps providers blocked instead of going direct.
  const proxy = external ?? `http://${BIND_ADDRESS}`
  const conf =
    external === undefined && profile ? readProfile(profile) : undefined
  const launcher = conf === undefined ? undefined : createLauncher(conf)
  const monitor = new TunnelMonitor({
    probe: createProbe(proxy),
    log,
    ...(launcher === undefined || conf === undefined
      ? {}
      : { launch: launcher.launch, endpoints: listEndpoints(conf) }),
  })
  env.PROVIDER_PROXY_URL = proxy
  setEgressGuard(monitor)
  monitor.start()
  return {
    monitor,
    stop: async () => {
      monitor.stop()
      await launcher?.stop()
    },
  }
}
