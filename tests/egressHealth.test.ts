import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_UNHEALTHY_AFTER_MS,
  createEgressWatch,
  isEgressUnhealthy,
  parseUnhealthyAfterMs,
} from '../src/libs/egress/egress-health.js'
import type { TunnelStatus } from '../src/libs/egress/tunnel-monitor.js'

const NOW = Date.parse('2026-12-16T12:00:00Z')
const status = (up: boolean, downForMs: number): TunnelStatus => ({
  up,
  endpoint: 'a:1',
  restarts: 3,
  since: new Date(NOW - downForMs).toISOString(),
})
const LIMIT = 600_000

describe('isEgressUnhealthy', () => {
  test('down for less than the threshold is healthy', () => {
    expect(isEgressUnhealthy(status(false, LIMIT - 1), NOW, LIMIT)).toBe(false)
  })
  test('down for longer than the threshold is unhealthy', () => {
    expect(isEgressUnhealthy(status(false, LIMIT + 1), NOW, LIMIT)).toBe(true)
  })
  test('an up tunnel is always healthy, however old `since` is', () => {
    expect(isEgressUnhealthy(status(true, LIMIT * 10), NOW, LIMIT)).toBe(false)
  })
  test('no monitor is healthy', () => {
    expect(isEgressUnhealthy(null, NOW, LIMIT)).toBe(false)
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
  test('warns once per outage and re-arms after recovery', () => {
    const warnings: string[] = []
    const watch = createEgressWatch(LIMIT, (message) => warnings.push(message))
    expect(watch(status(false, LIMIT + 1), NOW)).toBe(true)
    expect(watch(status(false, LIMIT + 2), NOW)).toBe(true)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('egress')
    expect(watch(status(true, 0), NOW)).toBe(false)
    expect(watch(status(false, LIMIT + 1), NOW)).toBe(true)
    expect(warnings).toHaveLength(2)
  })
  test('never warns below the threshold or without a monitor', () => {
    const warnings: string[] = []
    const watch = createEgressWatch(LIMIT, (message) => warnings.push(message))
    expect(watch(status(false, 1000), NOW)).toBe(false)
    expect(watch(null, NOW)).toBe(false)
    expect(warnings).toHaveLength(0)
  })
})
