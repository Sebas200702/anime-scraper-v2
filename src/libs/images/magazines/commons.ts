/** Logo files of Wikidata items (P154) and their data on Wikimedia Commons. */
import { politeFetch } from '../polite.js'

export interface Logo {
  src: string
  license: string | null
  licenseUrl: string | null
  author: string | null
  filePageUrl: string
}

export interface ImageInfo {
  thumburl?: string
  url: string
  descriptionurl: string
  extmetadata?: Record<string, { value?: unknown }>
}

/** The standard Commons step that fills the magazine header. */
const WIDTH = 500
const AGENT = { 'User-Agent': 'anime-image-backfill/1.0' }

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  nbsp: ' ',
}

const plain = (value: unknown): string | null =>
  String(value ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ENTITIES[e]!)
    .replace(/\s+/g, ' ')
    .trim() || null

/** `null` when Commons serves no bitmap: an SVG is never stored. */
export const toLogo = (info: ImageInfo): Logo | null => {
  const src = (info.thumburl ?? info.url).split('?')[0]!
  if (/\.svg$/i.test(src)) return null
  const meta = (key: string) => plain(info.extmetadata?.[key]?.value)
  return {
    src,
    license: meta('LicenseShortName'),
    licenseUrl: meta('LicenseUrl'),
    author: meta('Artist'),
    filePageUrl: info.descriptionurl,
  }
}

const post = async (url: string, params: Record<string, string>) => {
  const res = await politeFetch(
    url,
    {
      method: 'POST',
      headers: { ...AGENT, Accept: 'application/json' },
      body: new URLSearchParams(params),
    },
    undefined,
    60_000
  )
  if (!res.ok)
    throw new Error(`${new URL(url).host}: HTTP ${res.status}, stopping`)
  return res.json() as Promise<any>
}

/** P154 file names by item, one query for all ids. */
export const logoFiles = async (
  qids: string[]
): Promise<Map<string, string[]>> => {
  const values = qids.filter((q) => /^Q\d+$/.test(q)).map((q) => `wd:${q}`)
  const body = await post('https://query.wikidata.org/sparql', {
    format: 'json',
    query: `SELECT ?item ?file WHERE { VALUES ?item { ${values.join(' ')} } ?item wdt:P154 ?file }`,
  })
  const found = new Map<string, string[]>()
  for (const row of body.results.bindings) {
    const qid = row.item.value.split('/').pop()
    const file = decodeURIComponent(
      row.file.value.split('Special:FilePath/')[1]
    )
    found.set(qid, [...(found.get(qid) ?? []), file])
  }
  return found
}

/** Commons data by file name, 50 files a request. No image is downloaded. */
export const fileLogos = async (
  files: string[]
): Promise<Map<string, Logo>> => {
  const logos = new Map<string, Logo>()
  for (let i = 0; i < files.length; i += 50) {
    await Bun.sleep(1000)
    const body = await post('https://commons.wikimedia.org/w/api.php', {
      action: 'query',
      format: 'json',
      formatversion: '2',
      prop: 'imageinfo',
      iiprop: 'url|extmetadata',
      iiurlwidth: String(WIDTH),
      titles: files
        .slice(i, i + 50)
        .map((f) => `File:${f}`)
        .join('|'),
    })
    const asked = new Map<string, string>(
      (body.query.normalized ?? []).map((n: any) => [n.to, n.from])
    )
    for (const page of body.query.pages) {
      const info = page.imageinfo?.[0]
      const logo = info && toLogo(info)
      const title = asked.get(page.title) ?? page.title
      if (logo) logos.set(title.replace(/^File:/, ''), logo)
    }
  }
  return logos
}
