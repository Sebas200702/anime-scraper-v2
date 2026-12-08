import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { CONFIG } from '../src/config/config.js'
import {
  type MiruroCanaryDeps,
  runMiruroCanary,
} from '../src/libs/miruro/miruro-canary.js'

/**
 * Canary diario de Miruro (S7/F6). Todo offline: fixtures grabadas del SSR
 * + HTML escrito a mano para los caminos de drift. Ningún test de CI pega a
 * Miruro ni al sidecar (S8): el `fetchText` es un fake en memoria.
 */

// Valores verbatim medidos (fixtures grabadas + corrida del sidecar en vivo).
const IDENT = '3a11831a515eb2ae74db062f3a8606fd93cf204be861ffaac09696365e0254b1'
const SEAL_KEY = 'a54d389c18527d9fd3e7f0643e27edbe'
const UNSEAL_CHUNK = '20.De5sJIaw.js'
const ORIGIN = 'https://miruro.tv'

const trendingHtml = readFileSync(
  new URL('./fixtures/miruro/trending.html', import.meta.url),
  'utf-8'
)
const discoverHtml = readFileSync(
  new URL('./fixtures/miruro/discover.html', import.meta.url),
  'utf-8'
)

/**
 * Entry app del bundle real: la página solo expone el nombre del entry
 * (content-hash); la lista de chunks de nodos (con el unseal en `nodes/20`)
 * vive adentro, con rutas relativas `../nodes/...`.
 */
const entryAppJs = [
  'const routes = { "/": "0", "/trending": "2", "/info/[id]": "3" }',
  'const nodes = [',
  '  "../nodes/0.CmIwDlhW.js",',
  '  "../nodes/1.BoWBekG1.js",',
  '  "../nodes/2.PQaGBulJ.js",',
  '  "../nodes/3.D7YaneiE.js",',
  `  "../nodes/${UNSEAL_CHUNK}",`,
  '].map((p) => new URL(p, import.meta.url))',
  'export { nodes, routes }',
].join('\n')

const healthBody = (identityVersion: string): string =>
  `{"status":"ok","identity_version":"${identityVersion}","version":"2.1.6",` +
  `"timestamp":"2026-12-08T17:09:42.794Z"}`

interface FakeRoutes {
  readonly [url: string]: string | Error
}

const fakeFetch = (routes: FakeRoutes) => {
  const calls: string[] = []
  const fetchText = async (url: string): Promise<string> => {
    calls.push(url)
    const route = routes[url]
    if (typeof route !== 'string') {
      throw route instanceof Error
        ? route
        : new Error(`no recorded response for ${url}`)
    }
    return route
  }
  return { calls, fetchText }
}

const expected = {
  identityVersion: IDENT,
  unsealChunk: UNSEAL_CHUNK,
  sealKey: SEAL_KEY,
}

const depsWith = (
  origins: readonly string[],
  routes: FakeRoutes
): MiruroCanaryDeps & { calls: string[] } => {
  const fake = fakeFetch(routes)
  return {
    fetchText: fake.fetchText,
    origins,
    expected,
    calls: fake.calls,
  }
}

const healthyRoutes = (origin: string): FakeRoutes => ({
  [`${origin}/`]: trendingHtml,
  [`${origin}/trending`]: discoverHtml,
  [`${origin}/health`]: healthBody(IDENT),
  [`${origin}/_app/immutable/entry/app.D5WfhuXG.js`]: entryAppJs,
})

/** Bloque de hydratación SvelteKit con N entradas inline `type:"data"`. */
const inlineEntries = (...payloads: readonly string[]): string =>
  `<script>kit.start(app, element, { node_ids: [0, 2], data: [${payloads
    .map((payload) => `{type:"data",data:${payload},uses:{}}`)
    .join(',')}], form: null })</script>`

const identityPayload = (value: string): string =>
  `{branding:{},identityVersion:"${value}",baseUrl:"${ORIGIN}"}`

const cardsPayload = (token: string): string =>
  `{items:[{id:'${token}',external_ids:{animeschedule:['${token}-slug']},` +
  `title:{romaji:'Card ${token}'}}]}`

/** Home sana escrita a mano: identity + cards + entry + llave del env. */
const handwrittenHome = (opts?: {
  identity?: string
  withSeal?: boolean
  withEntry?: boolean
}): string => {
  const parts = [
    inlineEntries(
      identityPayload(opts?.identity ?? IDENT),
      cardsPayload('home-tok')
    ),
  ]
  if (opts?.withEntry !== false) {
    parts.push(
      '<link rel="modulepreload" href="/_app/immutable/entry/app.D5WfhuXG.js">'
    )
  }
  if (opts?.withSeal !== false) parts.push(SEAL_KEY)
  return parts.join('\n')
}

/** Catálogo sano escrito a mano: una card con slug. */
const handwrittenCatalog = (): string => inlineEntries(cardsPayload('cat-tok'))

const handwrittenRoutes = (origin: string): FakeRoutes => ({
  [`${origin}/`]: handwrittenHome(),
  [`${origin}/trending`]: handwrittenCatalog(),
  [`${origin}/health`]: healthBody(IDENT),
  [`${origin}/_app/immutable/entry/app.D5WfhuXG.js`]: entryAppJs,
})

describe('runMiruroCanary (S7/F6, sin red: fixtures grabadas + HTML a mano)', () => {
  test('camino sano: home + catálogo con cards, health 64-hex, identidad coherente, llave del env y chunk de unseal presentes', async () => {
    const result = await runMiruroCanary(
      depsWith([ORIGIN], healthyRoutes(ORIGIN))
    )
    expect(result.ok).toBe(true)
    expect(result.origin).toBe(ORIGIN)
    expect(result.rotated).toBe(false)
    expect(result.domainFailures).toEqual([])
    expect(result.checks.map((c) => c.code)).toEqual([
      'home_cards_ok',
      'catalog_cards_ok',
      'health_ok',
      'identity_ok',
      'seal_key_ok',
      'unseal_chunk_ok',
    ])
  })

  test('presupuesto de requests (F6): 1 home + 1 catálogo + 1 health + 1 entry, nada más', async () => {
    const deps = depsWith([ORIGIN], healthyRoutes(ORIGIN))
    await runMiruroCanary(deps)
    expect(deps.calls).toEqual([
      `${ORIGIN}/`,
      `${ORIGIN}/trending`,
      `${ORIGIN}/health`,
      `${ORIGIN}/_app/immutable/entry/app.D5WfhuXG.js`,
    ])
  })

  test('0 cards en home → home_cards_zero con el error del parser (nunca 0 silencioso)', async () => {
    const routes = healthyRoutes(ORIGIN)
    routes[`${ORIGIN}/`] = inlineEntries(identityPayload(IDENT), '{items:[]}')
    const result = await runMiruroCanary(depsWith([ORIGIN], routes))
    expect(result.ok).toBe(false)
    const failing = result.checks.find((c) => c.code === 'home_cards_zero')
    expect(failing?.ok).toBe(false)
    expect(failing?.observed).toContain('0 cards')
    expect(failing?.expected).toBe('> 0 cards')
  })

  test('0 cards en catálogo → catalog_cards_zero', async () => {
    const routes = healthyRoutes(ORIGIN)
    routes[`${ORIGIN}/trending`] = '<html>sin hydratacion</html>'
    const result = await runMiruroCanary(depsWith([ORIGIN], routes))
    expect(result.ok).toBe(false)
    const failing = result.checks.find((c) => c.code === 'catalog_cards_zero')
    expect(failing?.ok).toBe(false)
    expect(failing?.expected).toBe('> 0 cards')
  })

  test('identity_version de /health distinta del inline → identity_drift', async () => {
    const DRIFT = 'f'.repeat(64)
    const routes = healthyRoutes(ORIGIN)
    routes[`${ORIGIN}/health`] = healthBody(DRIFT)
    const result = await runMiruroCanary(depsWith([ORIGIN], routes))
    expect(result.ok).toBe(false)
    const failing = result.checks.find((c) => c.code === 'identity_drift')
    expect(failing?.ok).toBe(false)
    expect(failing?.observed).toContain(`inline ${IDENT}`)
    expect(failing?.observed).toContain(`/health ${DRIFT}`)
  })

  test('identity_version del /health ya no es el baseline → identity_drift (actualizar config)', async () => {
    const NEW = 'a'.repeat(64)
    const routes = handwrittenRoutes(ORIGIN)
    routes[`${ORIGIN}/health`] = healthBody(NEW)
    routes[`${ORIGIN}/`] = handwrittenHome({ identity: NEW })
    const result = await runMiruroCanary(depsWith([ORIGIN], routes))
    const failing = result.checks.find((c) => c.code === 'identity_drift')
    expect(failing?.ok).toBe(false)
    expect(failing?.observed).toContain(`baseline ${IDENT}`)
    expect(failing?.observed).toContain(NEW)
  })

  test('identityVersion inline ausente del payload de hydratación → identity_missing', async () => {
    const routes = healthyRoutes(ORIGIN)
    routes[`${ORIGIN}/`] = inlineEntries(cardsPayload('no-identity-tok'))
    const result = await runMiruroCanary(depsWith([ORIGIN], routes))
    const failing = result.checks.find((c) => c.code === 'identity_missing')
    expect(failing?.ok).toBe(false)
    expect(failing?.observed).toContain('no inline identityVersion')
  })

  test('llave del env ausente del SSR de home → seal_key_missing (alerta de la ruta proxy)', async () => {
    const routes = healthyRoutes(ORIGIN)
    routes[`${ORIGIN}/`] = handwrittenHome({ withSeal: false })
    const result = await runMiruroCanary(depsWith([ORIGIN], routes))
    expect(result.ok).toBe(false)
    const failing = result.checks.find((c) => c.code === 'seal_key_missing')
    expect(failing?.ok).toBe(false)
    expect(failing?.observed).toBe('absent')
  })

  test('entry app ausente del SSR de home → entry_chunk_missing y sin fetch del entry', async () => {
    const routes = healthyRoutes(ORIGIN)
    routes[`${ORIGIN}/`] = handwrittenHome({ withEntry: false })
    const deps = depsWith([ORIGIN], routes)
    const result = await runMiruroCanary(deps)
    const failing = result.checks.find((c) => c.code === 'entry_chunk_missing')
    expect(failing?.ok).toBe(false)
    expect(deps.calls).not.toContain(
      `${ORIGIN}/_app/immutable/entry/app.D5WfhuXG.js`
    )
  })

  test('el entry no expone el chunk del unseal → unseal_chunk_missing', async () => {
    const routes = healthyRoutes(ORIGIN)
    routes[`${ORIGIN}/_app/immutable/entry/app.D5WfhuXG.js`] =
      'const routes = { "/": "0" }\nexport { routes }'
    const result = await runMiruroCanary(depsWith([ORIGIN], routes))
    const failing = result.checks.find((c) => c.code === 'unseal_chunk_missing')
    expect(failing?.ok).toBe(false)
    expect(failing?.observed).toContain('no nodes/20.')
  })

  test('chunk de unseal rehasheado → bundle_drift (observed trae el nombre nuevo)', async () => {
    const routes = healthyRoutes(ORIGIN)
    routes[`${ORIGIN}/_app/immutable/entry/app.D5WfhuXG.js`] =
      entryAppJs.replace(UNSEAL_CHUNK, '20.R3pl4c3d.js')
    const result = await runMiruroCanary(depsWith([ORIGIN], routes))
    const failing = result.checks.find((c) => c.code === 'bundle_drift')
    expect(failing?.ok).toBe(false)
    expect(failing?.observed).toBe('nodes/20.R3pl4c3d.js')
    expect(failing?.expected).toBe(UNSEAL_CHUNK)
  })

  test('/health sin JSON → health_parse (y la identidad queda sin comparar, en fallo)', async () => {
    const routes = healthyRoutes(ORIGIN)
    routes[`${ORIGIN}/health`] = '<html>cloudflare challenge</html>'
    const result = await runMiruroCanary(depsWith([ORIGIN], routes))
    expect(result.ok).toBe(false)
    expect(result.checks.find((c) => c.code === 'health_parse')?.ok).toBe(false)
    expect(
      result.checks.find((c) => c.code === 'identity_missing')
    ).toBeDefined()
  })

  test('identity_version de /health no es 64-hex → health_format', async () => {
    const routes = healthyRoutes(ORIGIN)
    routes[`${ORIGIN}/health`] = '{"status":"ok","identity_version":"short"}'
    const result = await runMiruroCanary(depsWith([ORIGIN], routes))
    const failing = result.checks.find((c) => c.code === 'health_format')
    expect(failing?.ok).toBe(false)
    expect(failing?.observed).toContain('"short"')
  })

  test('expected inválidos → config_invalid sin tocar la red', async () => {
    const deps = depsWith([ORIGIN], healthyRoutes(ORIGIN))
    const result = await runMiruroCanary({
      ...deps,
      expected: {
        identityVersion: 'nope',
        unsealChunk: UNSEAL_CHUNK,
        sealKey: SEAL_KEY,
      },
    })
    expect(result.ok).toBe(false)
    expect(result.origin).toBeNull()
    expect(result.checks.map((c) => c.code)).toEqual(['config_invalid'])
    expect(deps.calls).toEqual([])
  })

  test('rotación: dominio caído → los chequeos corren contra el segundo dominio de la config', async () => {
    const OTHER = 'https://miruro.to'
    const routes: FakeRoutes = {
      [`${ORIGIN}/`]: new Error('connect ECONNREFUSED 1.2.3.4:443'),
    }
    Object.assign(routes, handwrittenRoutes(OTHER))
    const deps = depsWith([ORIGIN, OTHER], routes)
    const result = await runMiruroCanary(deps)
    expect(result.ok).toBe(true)
    expect(result.origin).toBe(OTHER)
    expect(result.rotated).toBe(true)
    expect(result.domainFailures.map((f) => f.code)).toEqual([
      'domain_unreachable',
    ])
    expect(deps.calls[0]).toBe(`${ORIGIN}/`)
    expect(deps.calls).toContain(`${OTHER}/`)
    expect(deps.calls).not.toContain(`${ORIGIN}/trending`)
    const home = result.checks.find((c) => c.code === 'home_cards_ok')
    expect(home?.observed).toBe('1 cards')
  })

  test('ningún dominio responde → ok=false, origin null, domain_unreachable por dominio', async () => {
    const OTHER = 'https://miruro.to'
    const deps = depsWith([ORIGIN, OTHER], {})
    const result = await runMiruroCanary(deps)
    expect(result.ok).toBe(false)
    expect(result.origin).toBeNull()
    expect(result.rotated).toBe(true)
    expect(result.domainFailures.map((f) => f.code)).toEqual([
      'domain_unreachable',
      'domain_unreachable',
    ])
    expect(result.checks).toEqual([])
  })

  test('la config del repo trae el baseline de miruro (campos aditivos de CONFIG)', () => {
    expect(CONFIG.MIRURO_ORIGINS).toEqual(['https://miruro.tv'])
    expect(CONFIG.MIRURO_SIDECAR_URL).toBe('http://127.0.0.1:8099')
    expect(CONFIG.MIRURO_IDENTITY_VERSION).toBe(IDENT)
    expect(CONFIG.MIRURO_UNSEAL_CHUNK).toBe(UNSEAL_CHUNK)
    expect(CONFIG.MIRURO_SEAL_KEY).toBe(SEAL_KEY)
  })
})
