import { describe, expect, test } from 'bun:test'
import {
  KITSU_PLACEHOLDER_BYTES,
  checkPoster,
} from '../../src/libs/images/kitsu/placeholder.js'

const bytes = new Uint8Array([1, 2, 3])

describe('kitsu poster placeholder by bytes', () => {
  test('different content-length is real without downloading', async () => {
    let downloaded = 0
    const verdict = await checkPoster('u', {
      head: async () => 201_495,
      bytes: async () => {
        downloaded++
        return bytes
      },
    })
    expect(verdict).toBe('real')
    expect(downloaded).toBe(0)
  })

  test('placeholder-sized image is downloaded and rejected by hash', async () => {
    const verdict = await checkPoster(
      'u',
      { head: async () => KITSU_PLACEHOLDER_BYTES, bytes: async () => bytes },
      (b) => b === bytes
    )
    expect(verdict).toBe('placeholder')
  })

  test('placeholder-sized image with other bytes is real (real hash list)', async () => {
    const verdict = await checkPoster('u', {
      head: async () => KITSU_PLACEHOLDER_BYTES,
      bytes: async () => bytes,
    })
    expect(verdict).toBe('real')
  })

  test('unknown size and failed download is unverified (never stored)', async () => {
    const verdict = await checkPoster('u', {
      head: async () => null,
      bytes: async () => null,
    })
    expect(verdict).toBe('unverified')
  })
})
