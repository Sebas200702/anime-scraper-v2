/**
 * Fingerprint of a picture. pHash and dHash follow the app's
 * `lib/image-hash`; the colour thumbnail separates recoloured drawings, which
 * grayscale hashes cannot.
 */
import sharp from 'sharp'

export interface Fingerprint {
  w: number
  h: number
  ph: string
  dh: string
  /** 8x8 RGB thumbnail, base64. */
  rgb: string
}

const raster = async (bytes: Uint8Array, width: number, height: number) =>
  sharp(bytes)
    .rotate()
    .flatten({ background: '#ffffff' })
    .grayscale()
    .resize(width, height, { fit: 'fill' })
    .raw()
    .toBuffer()

const hex = (bits: bigint) => bits.toString(16).padStart(16, '0')

const dhash = (px: Uint8Array): bigint => {
  let bits = 0n
  for (let row = 0; row < 8; row++)
    for (let col = 0; col < 8; col++) {
      const i = row * 9 + col
      bits = (bits << 1n) | (px[i]! > px[i + 1]! ? 1n : 0n)
    }
  return bits
}

const N = 32
const K = 8
const COS = Array.from({ length: K }, (_, k) =>
  Array.from({ length: N }, (_, n) =>
    Math.cos(((2 * n + 1) * k * Math.PI) / (2 * N))
  )
)

const phash = (px: Uint8Array): bigint => {
  const rows = Array.from({ length: N }, (_, y) =>
    COS.map((cos) => cos.reduce((s, c, x) => s + px[y * N + x]! * c, 0))
  )
  const coeffs = COS.flatMap((cos) =>
    Array.from({ length: K }, (_, u) =>
      cos.reduce((s, c, y) => s + rows[y]![u]! * c, 0)
    )
  )
  const median = coeffs.slice(1).sort((a, b) => a - b)[31]!
  return coeffs.reduce((bits, c) => (bits << 1n) | (c > median ? 1n : 0n), 0n)
}

export const fingerprint = async (bytes: Uint8Array): Promise<Fingerprint> => {
  const meta = await sharp(bytes).metadata()
  const turned = (meta.orientation ?? 1) > 4
  const colour = await sharp(bytes)
    .rotate()
    .flatten({ background: '#ffffff' })
    .toColourspace('srgb')
    .resize(8, 8, { fit: 'fill' })
    .raw()
    .toBuffer()
  return {
    w: (turned ? meta.height : meta.width) ?? 0,
    h: (turned ? meta.width : meta.height) ?? 0,
    ph: hex(phash(await raster(bytes, N, N))),
    dh: hex(dhash(await raster(bytes, 9, 8))),
    rgb: colour.toString('base64'),
  }
}
