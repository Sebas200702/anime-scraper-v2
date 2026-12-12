import { describe, expect, test } from 'bun:test'
import { selectBestSourcesPerProviderAudio } from '../src/libs/miruro/miruro-promote.js'
import type { MiruroEpisodeRow } from '../src/libs/miruro/miruro-types.js'

const TOKEN = 'o8FU9Se7l1zWPEIo28kel7S1tthb6ldF'
const SEALED_SAMPLE = 'zTlM7GtoUrCgk4IJEESVkQ-opaque-sealed-stream'

const makeEpisodeRow = (
  overrides: Partial<MiruroEpisodeRow> = {}
): MiruroEpisodeRow => ({
  id: 1,
  token: TOKEN,
  episodeNumber: 1,
  audio: 'sub',
  provider: 'sun',
  serverName: 'icarus-1',
  format: 'hls',
  quality: '1080p',
  headers: { Referer: 'https://strm.cx/' },
  sealedSrc: SEALED_SAMPLE,
  priority: 100,
  fetchedAt: new Date('2026-12-08T10:00:00Z'),
  ...overrides,
})

describe('selectBestSourcesPerProviderAudio', () => {
  test('returns empty array for empty input', () => {
    expect(selectBestSourcesPerProviderAudio([])).toEqual([])
  })

  test('picks lowest priority ASC within the same (episodeNumber, provider, audio)', () => {
    const rows = [
      makeEpisodeRow({ id: 1, serverName: 's-low', priority: 200 }),
      makeEpisodeRow({ id: 2, serverName: 's-best', priority: 50 }),
      makeEpisodeRow({ id: 3, serverName: 's-mid', priority: 100 }),
    ]
    const winners = selectBestSourcesPerProviderAudio(rows)
    expect(winners).toHaveLength(1)
    expect(winners[0]?.id).toBe(2)
    expect(winners[0]?.serverName).toBe('s-best')
  })

  test('prefers non-null serverName when priority is tied', () => {
    const rows = [
      makeEpisodeRow({
        id: 1,
        serverName: null,
        priority: 100,
        fetchedAt: new Date('2026-12-08T12:00:00Z'),
      }),
      makeEpisodeRow({
        id: 2,
        serverName: 'vault-1',
        priority: 100,
        fetchedAt: new Date('2026-12-08T09:00:00Z'),
      }),
    ]
    const winners = selectBestSourcesPerProviderAudio(rows)
    expect(winners).toHaveLength(1)
    expect(winners[0]?.id).toBe(2)
    expect(winners[0]?.serverName).toBe('vault-1')
  })

  test('picks newest fetchedAt DESC when priority and serverName nullness tie', () => {
    const rows = [
      makeEpisodeRow({
        id: 1,
        serverName: 'srv-old',
        priority: 100,
        fetchedAt: new Date('2026-12-08T08:00:00Z'),
      }),
      makeEpisodeRow({
        id: 2,
        serverName: 'srv-new',
        priority: 100,
        fetchedAt: new Date('2026-12-08T12:00:00Z'),
      }),
      makeEpisodeRow({
        id: 3,
        serverName: 'srv-mid',
        priority: 100,
        fetchedAt: new Date('2026-12-08T10:00:00Z'),
      }),
    ]
    const winners = selectBestSourcesPerProviderAudio(rows)
    expect(winners).toHaveLength(1)
    expect(winners[0]?.id).toBe(2)
    expect(winners[0]?.serverName).toBe('srv-new')
  })

  test('picks lowest id ASC when priority, serverName nullness, and fetchedAt all tie', () => {
    const sameTime = new Date('2026-12-08T10:00:00Z')
    const rows = [
      makeEpisodeRow({
        id: 15,
        serverName: 'srv-b',
        priority: 100,
        fetchedAt: sameTime,
      }),
      makeEpisodeRow({
        id: 4,
        serverName: 'srv-a',
        priority: 100,
        fetchedAt: sameTime,
      }),
      makeEpisodeRow({
        id: 9,
        serverName: 'srv-c',
        priority: 100,
        fetchedAt: sameTime,
      }),
    ]
    const winners = selectBestSourcesPerProviderAudio(rows)
    expect(winners).toHaveLength(1)
    expect(winners[0]?.id).toBe(4)
  })

  test('keeps distinct (episodeNumber, provider, audio) groups separate and deterministic', () => {
    const rows = [
      makeEpisodeRow({
        id: 1,
        episodeNumber: 2,
        provider: 'sun',
        audio: 'sub',
      }),
      makeEpisodeRow({
        id: 2,
        episodeNumber: 1,
        provider: 'sun',
        audio: 'dub',
      }),
      makeEpisodeRow({
        id: 3,
        episodeNumber: 1,
        provider: 'bee',
        audio: 'sub',
      }),
      makeEpisodeRow({
        id: 4,
        episodeNumber: 1,
        provider: 'sun',
        audio: 'sub',
        priority: 50,
      }),
      makeEpisodeRow({
        id: 5,
        episodeNumber: 1,
        provider: 'sun',
        audio: 'sub',
        priority: 100,
      }),
    ]
    const winners = selectBestSourcesPerProviderAudio(rows)
    expect(winners).toHaveLength(4)
    expect(
      winners.map((w) => `${w.episodeNumber}:${w.provider}:${w.audio}:${w.id}`)
    ).toEqual(['1:bee:sub:3', '1:sun:dub:2', '1:sun:sub:4', '2:sun:sub:1'])
  })
})
