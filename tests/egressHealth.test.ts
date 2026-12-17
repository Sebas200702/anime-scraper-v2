import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_UNHEALTHY_AFTER_MS,
  createEgressWatch,
  isEgressDown,
  parseUnhealthyAfterMs,
} from '../src/libs/egress/egress-health.js'
import type { TunnelStatus } from '../src/libs/egress/tunnel-monitor.js'

const NOW = Date.parse('2026-12-16T12:00:00Z')
const status = (up: boolean, downForMs: number, outages = 1): TunnelStatus => ({
  up,
  endpoint: 'a:1',
  restarts: 3,
  outages,
  since: new Date(NOW - downForMs).toISOString(),
})
const LIMIT = 600_000

describe('isEgressDown', () => {
  test('down for less than the threshold is healthy', () => {
    expect(isEgressDown(status(false, LIMIT - 1), NOW, LIMIT)).toBe(false)
  })
  test('down for longer than the threshold is unhealthy', () => {
    expect(isEgressDown(status(false, LIMIT + 1), NOW, LIMIT)).toBe(true)
  })
  test('an up tunnel is always healthy, however old `since` is', () => {
    expect(isEgressDown(status(true, LIMIT * 10), NOW, LIMIT)).toBe(false)
  })
  test('no monitor is healthy', () => {
    expect(isEgressDown(null, NOW, LIMIT)).toBe(false)
  })
})

describe('parseUnhealthyAfterMs', () => {
  test('reads seconds from the env value', () => {
    expect(parseUnhealthyAfterMs('90')).toBe(90_000)
  })
  test.each([undefined, '', '0', '-5', '1.5', 'abc'])(
    'falls back to 10 minutes for %p',
    (value) => {
      expect(parseUnhealthyAfterMs(value)).toBe(DEFAULT_UNHEALTHY_AFTER_MS)
    }
  )
  test('default is 10 minutes', () => {
    expect(DEFAULT_UNHEALTHY_AFTER_MS).toBe(600_000)
  })
})

describe('createEgressWatch', () => {
  const setup = () => {
    const warnings: string[] = []
    return {
      warnings,
      watch: createEgressWatch(LIMIT, (message) => warnings.push(message)),
    }
  }

  test('warns once per outage and re-arms after recovery', () => {
    const { warnings, watch } = setup()
    expect(watch(status(false, LIMIT + 1), NOW).replace).toBe(true)
    expect(watch(status(false, LIMIT + 2), NOW).replace).toBe(true)
    expect(warnings).toHaveLength(1)
    expect(watch(status(true, 0), NOW)).toEqual({ down: false, replace: false })
    watch(status(false, LIMIT + 1), NOW)
    expect(warnings).toHaveLength(2)
  })

  test('a tunnel that never worked is reported but does not loop restarts', () => {
    const { warnings, watch } = setup()
    expect(watch(status(false, LIMIT + 1, 0), NOW)).toEqual({
      down: true,
      replace: false,
    })
    expect(warnings[0]).toContain('WARP_WIREGUARD_CONF_B64')
  })
})
