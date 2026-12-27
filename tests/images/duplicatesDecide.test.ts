import { describe, expect, test } from 'bun:test'
import sharp from 'sharp'
import {
  type MediaRow,
  isSamePicture,
  planDuplicates,
} from '../../src/libs/images/duplicates/decide.js'
import {
  type Fingerprint,
  fingerprint,
} from '../../src/libs/images/duplicates/hash.js'

/** Smooth waves of one tint: structure for both hashes, no aliasing. */
const picture = async (
  width: number,
  height: number,
  tint: [number, number, number],
  step = 4
) => {
  const data = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const u = x / width
      const wave = Math.sin(u * step * 2) * Math.cos((y / height) * step)
      for (let c = 0; c < 3; c++)
        data[(y * width + x) * 3 + c] =
          ((128 + 90 * wave + 30 * u) * tint[c]!) / 255
    }
  return sharp(data, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer()
}

const print = (over: Partial<Fingerprint> = {}): Fingerprint => ({
  w: 200,
  h: 300,
  ph: '0000000000000000',
  dh: '0000000000000000',
  rgb: Buffer.alloc(192, 100).toString('base64'),
  ...over,
})

describe('fingerprint', () => {
  test('matches a resized copy and not a recoloured or other one', async () => {
    const red = await fingerprint(await picture(200, 300, [230, 40, 40]))
    const small = await fingerprint(await picture(100, 150, [230, 40, 40]))
    const blue = await fingerprint(await picture(200, 300, [40, 40, 230]))
    const other = await fingerprint(await picture(200, 300, [230, 40, 40], 7))
    expect(isSamePicture(red, small)).toBe(true)
    expect(isSamePicture(red, blue)).toBe(false)
    expect(isSamePicture(red, other)).toBe(false)
    expect([red.w, red.h]).toEqual([200, 300])
  })
})

describe('isSamePicture', () => {
  test('refuses another shape', () => {
    expect(isSamePicture(print(), print({ h: 200 }))).toBe(false)
  })
})

const row = (id: number, priority: number, over: Partial<MediaRow> = {}) => ({
  id,
  src: `s${id}`,
  priority,
  duplicateOf: null,
  ...over,
})
const prints = (...sizes: [string, number, string?][]) =>
  new Map(
    sizes.map(([src, w, ph]) => [
      src,
      print({ w, h: w * 1.5, ...(ph && { ph }) }),
    ])
  )
const FAR = 'ffffffffffffffff'

describe('planDuplicates', () => {
  test('never marks the hero, even when a copy is larger', () => {
    expect(
      planDuplicates([row(1, 10), row(2, 25)], prints(['s1', 100], ['s2', 500]))
    ).toEqual([{ id: 2, keeper: 1 }])
  })
  test('keeps the best resolution among the rest, then the priority', () => {
    const rows = [row(1, 10), row(2, 25), row(3, 20), row(4, 15)]
    const known = prints(
      ['s1', 100, FAR],
      ['s2', 500],
      ['s3', 100],
      ['s4', 100]
    )
    expect(planDuplicates(rows, known)).toEqual([
      { id: 4, keeper: 2 },
      { id: 3, keeper: 2 },
    ])
  })
  test('ignores rows without a fingerprint or already marked', () => {
    const rows = [row(1, 10), row(2, 25), row(3, 30, { duplicateOf: 1 })]
    expect(planDuplicates(rows, prints(['s1', 100], ['s3', 100]))).toEqual([])
  })
  test('does not chain: each copy matches its keeper', () => {
    const known = prints(
      ['s1', 100, '0000000000000000'],
      ['s2', 100, '000000000000000f'],
      ['s3', 100, '00000000000000ff']
    )
    expect(
      planDuplicates([row(1, 10), row(2, 20), row(3, 30)], known, {
        phash: 4,
        dhash: 4,
        colour: 10,
        aspect: 0.03,
      })
    ).toEqual([{ id: 2, keeper: 1 }])
  })
})
