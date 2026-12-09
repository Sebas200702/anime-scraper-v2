/**
 * Canary diario de Miruro (S7/F6): salud de selectores + identidad + bundle.
 *
 * Chequeos sobre el origin elegido (todos con resultado tipado, nunca 0
 * silencioso):
 * - home y catálogo (`/trending`): `extractMiruroCards` debe rendir > 0
 *   cards — 0 items en una página que debería traer items es alerta de
 *   redesign, y un parseo roto falla con el error del parser.
 * - `GET <origin>/health`: `identity_version` debe ser 64-hex.
 * - identidad: la `identityVersion` inline de la hydratación, la de
 *   `/health` y el baseline de config deben coincidir (drift = alerta).
 * - llave del env: la home debe seguir trayendo la llave de sellado
 *   (`PUBLIC_PROXY_OBF_KEY`); sin ella la ruta proxy de video no puede
 *   desellar los blobs (prioridad del owner).
 * - bundle: la home expone el nombre del entry app (content-hash) y el
 *   entry lleva la lista de chunks de nodos; el nombre de
 *   `nodes/<nodo>.<hash>.js` del unseal se compara contra el baseline —
 *   drift = el bundle cambió y el unseal puede requerir revalidar.
 *
 * Rotación de dominio (F6): los origins vienen de config por orden. Se rota
 * SOLO cuando el fetch de la home falla (transporte); un fallo de contenido
 * en el origin elegido es un fallo tipado del chequeo, no una rotación (un
 * redesign afecta a todos los dominios por igual). Presupuesto F6: 1 fetch
 * de home + 1 de catálogo + 1 de health + 1 del entry app.
 *
 * Módulo puro e inyectable: `fetchText` lo aporta el caller (el script
 * diario usa el sidecar); sin db, sin timers, sin red propia.
 */
import { extractMiruroCards } from './miruro-cards.js'
import { extractMiruroInlinePayloads } from './miruro-extract.js'

/** Códigos tipados del canary: cada chequeo termina en exactamente uno. */
export type MiruroCanaryCode =
  | 'config_invalid'
  | 'domain_unreachable'
  | 'home_cards_ok'
  | 'home_cards_zero'
  | 'catalog_cards_ok'
  | 'catalog_cards_zero'
  | 'catalog_fetch'
  | 'health_ok'
  | 'health_fetch'
  | 'health_parse'
  | 'health_format'
  | 'identity_ok'
  | 'identity_missing'
  | 'identity_drift'
  | 'seal_key_ok'
  | 'seal_key_missing'
  | 'unseal_chunk_ok'
  | 'entry_chunk_missing'
  | 'entry_fetch'
  | 'unseal_chunk_missing'
  | 'bundle_drift'

/** Resultado tipado de un chequeo individual (S7: code/ok/observed/expected). */
export interface MiruroCanaryCheck {
  readonly code: MiruroCanaryCode
  readonly ok: boolean
  readonly observed: string
  readonly expected: string
}

/** Valores esperados (baseline) que el caller toma de config. */
export interface MiruroCanaryExpectations {
  /** `identity_version` de `/health` y de la hydratación inline (64 hex). */
  readonly identityVersion: string
  /** Nombre del chunk de unseal, p. ej. `20.De5sJIaw.js`. */
  readonly unsealChunk: string
  /** Llave de sellado del env del SSR (`PUBLIC_PROXY_OBF_KEY`). */
  readonly sealKey: string
}

/** Dependencias inyectables: fetch puro + origins + baseline. */
export interface MiruroCanaryDeps {
  /**
   * Fetch de un URL que devuelve el body como texto (el script pasa por el
   * sidecar `POST /fetch`); los fallos de transporte/upstream se lanzan.
   */
  readonly fetchText: (url: string) => Promise<string>
  /** Origins por orden de rotación, p. ej. `https://miruro.tv`. */
  readonly origins: readonly string[]
  readonly expected: MiruroCanaryExpectations
}

/** Resultado del canary completo para un corrida. */
export interface MiruroCanaryResult {
  /** `true` solo si TODOS los chequeos del origin elegido pasan. */
  readonly ok: boolean
  /** Origin donde corrieron los chequeos; null si ningún dominio respondió. */
  readonly origin: string | null
  /** `true` si hubo que rotar (algún dominio anterior no levantó la home). */
  readonly rotated: boolean
  /** Chequeos del origin elegido, en orden de ejecución. */
  readonly checks: readonly MiruroCanaryCheck[]
  /** Fallos de dominio (`domain_unreachable`) de los origins descartados. */
  readonly domainFailures: readonly MiruroCanaryCheck[]
}

/** Página de catálogo del canary (una por corrida, F6: 1 home + 1 catálogo). */
const CATALOG_PATH = '/trending'

const HEX64 = /^[0-9a-f]{64}$/
/** Origin: esquema + host, sin path ni barra final (la home es `<origin>/`). */
const ORIGIN_RE = /^https?:\/\/[^\s/]+$/
/** Chunk de unseal: `<nodo>.<hash>.js`, p. ej. `20.De5sJIaw.js`. */
const UNSEAL_CHUNK_RE = /^\d+\.[A-Za-z0-9_-]+\.js$/
/** El SSR expone el entry app con su hash de contenido. */
const ENTRY_APP_RE = /\/_app\/immutable\/entry\/app\.[A-Za-z0-9_-]+\.js/

const asCheck = (
  code: MiruroCanaryCode,
  ok: boolean,
  observed: string,
  expected: string
): MiruroCanaryCheck => ({ code, ok, observed, expected })

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * Gate de baseline: un valor malformado es un `config_invalid` y el canary
 * no toca la red. Nunca fallback silencioso a "no chequear".
 */
const configCheck = (
  origins: readonly string[],
  expected: MiruroCanaryExpectations
): MiruroCanaryCheck | null => {
  const problems: string[] = []
  if (origins.length === 0) problems.push('no origins configured')
  for (const origin of origins) {
    if (!ORIGIN_RE.test(origin)) {
      problems.push(`origin "${origin}" must be http(s)://host without path`)
    }
  }
  if (!HEX64.test(expected.identityVersion)) {
    problems.push('identityVersion must be 64 hex chars')
  }
  if (!UNSEAL_CHUNK_RE.test(expected.unsealChunk)) {
    problems.push('unsealChunk must be <node>.<hash>.js')
  }
  if (expected.sealKey.length === 0) problems.push('sealKey must not be empty')
  if (problems.length === 0) return null
  return asCheck(
    'config_invalid',
    false,
    problems.join('; '),
    'valid origins + 64-hex identityVersion + <node>.<hash>.js unsealChunk + non-empty sealKey'
  )
}

/**
 * `identityVersion` inline de la hydratación (viene en el payload del
 * layout, verificado en todas las fixtures grabadas). null = ausente, y la
 * ausencia es un fallo tipado del chequeo de identidad, no un silencio.
 */
const readInlineIdentity = (html: string): string | null => {
  for (const payload of extractMiruroInlinePayloads(html)) {
    if (
      payload !== null &&
      typeof payload === 'object' &&
      !Array.isArray(payload)
    ) {
      const version = (payload as Record<string, unknown>).identityVersion
      if (typeof version === 'string') return version
    }
  }
  return null
}

/**
 * Health check de selectores vía `extractMiruroCards` (la primitiva
 * existente, que lanza `MiruroParseError` en 0 cards): 0 items en una
 * página de catálogo es alerta de redesign, nunca un paseo silencioso.
 */
const cardsCheck = (
  okCode: MiruroCanaryCode,
  zeroCode: MiruroCanaryCode,
  html: string
): MiruroCanaryCheck => {
  try {
    const cards = extractMiruroCards(html)
    return asCheck(okCode, true, `${cards.length} cards`, '> 0 cards')
  } catch (error) {
    return asCheck(
      zeroCode,
      false,
      `0 cards (${messageOf(error)})`,
      '> 0 cards'
    )
  }
}

const HEALTH_EXPECTED = '{"status":"ok","identity_version":"<64 hex>"}'

/** `/health` del origin: fetch + parse + formato 64-hex, todo tipado. */
const healthCheck = async (
  deps: MiruroCanaryDeps,
  origin: string
): Promise<{ check: MiruroCanaryCheck; identity: string | null }> => {
  let body: string
  try {
    body = await deps.fetchText(`${origin}/health`)
  } catch (error) {
    return {
      check: asCheck(
        'health_fetch',
        false,
        messageOf(error),
        'GET <origin>/health responds'
      ),
      identity: null,
    }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return {
      check: asCheck(
        'health_parse',
        false,
        `body is not JSON: ${body.slice(0, 80)}`,
        HEALTH_EXPECTED
      ),
      identity: null,
    }
  }
  const version =
    parsed !== null && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>).identity_version
      : undefined
  if (typeof version !== 'string' || !HEX64.test(version)) {
    return {
      check: asCheck(
        'health_format',
        false,
        `identity_version ${
          version === undefined ? 'missing' : JSON.stringify(version)
        } is not a 64-hex string`,
        'a 64-hex identity_version'
      ),
      identity: null,
    }
  }
  return {
    check: asCheck('health_ok', true, version, 'a 64-hex identity_version'),
    identity: version,
  }
}

/**
 * Identidad coherente en los tres planos: inline de la hydratación ==
 * `/health` == baseline de config. Un desacuerdo en cualquier par es
 * `identity_drift`; los datos ausentes son `identity_missing`.
 */
const identityCheck = (
  inline: string | null,
  health: string | null,
  baseline: string
): MiruroCanaryCheck => {
  const expected = 'inline identityVersion == /health == baseline'
  if (inline === null) {
    return asCheck(
      'identity_missing',
      false,
      'no inline identityVersion in the hydration payload',
      expected
    )
  }
  if (health === null) {
    return asCheck(
      'identity_missing',
      false,
      'health identity unavailable (the /health check failed)',
      expected
    )
  }
  if (inline !== health) {
    return asCheck(
      'identity_drift',
      false,
      `inline ${inline} != /health ${health}`,
      expected
    )
  }
  if (health !== baseline) {
    return asCheck(
      'identity_drift',
      false,
      `identity ${health} != baseline ${baseline} ` +
        '(update the config after a deliberate upstream change)',
      expected
    )
  }
  return asCheck('identity_ok', true, `${health} (all three agree)`, expected)
}

/**
 * Llave de sellado del env en el SSR de home: la ruta proxy de video
 * depende de ella (prioridad del owner). `observed` nunca imprime la
 * llave; el baseline vive en config.
 */
const sealKeyCheck = (html: string, sealKey: string): MiruroCanaryCheck => {
  const expected = 'seal key present in the home SSR (PUBLIC_PROXY_OBF_KEY)'
  return html.includes(sealKey)
    ? asCheck('seal_key_ok', true, 'present', expected)
    : asCheck('seal_key_missing', false, 'absent', expected)
}

/**
 * Nombre del chunk de unseal contra el baseline: la página solo expone el
 * entry app (`/_app/immutable/entry/app.<hash>.js`) y el entry lleva las
 * rutas relativas `../nodes/<nodo>.<hash>.js` (verificado en el bundle
 * real). Drift de nombre = el bundle cambió → revalidar el unseal.
 */
const unsealChunkCheck = async (
  deps: MiruroCanaryDeps,
  origin: string,
  homeHtml: string
): Promise<MiruroCanaryCheck> => {
  const entryMatch = ENTRY_APP_RE.exec(homeHtml)
  const entryPath = entryMatch?.[0] ?? ''
  if (entryPath === '') {
    return asCheck(
      'entry_chunk_missing',
      false,
      'no /_app/immutable/entry/app.*.js in the home SSR',
      `the entry app chunk exposing nodes/${deps.expected.unsealChunk}`
    )
  }
  let entryJs: string
  try {
    entryJs = await deps.fetchText(`${origin}${entryPath}`)
  } catch (error) {
    return asCheck(
      'entry_fetch',
      false,
      `${entryPath}: ${messageOf(error)}`,
      'the entry app chunk loads'
    )
  }
  const [nodeId] = deps.expected.unsealChunk.split('.')
  const chunkMatch = new RegExp(`nodes/${nodeId}\\.[A-Za-z0-9_-]+\\.js`).exec(
    entryJs
  )
  const chunkRef = chunkMatch?.[0] ?? ''
  if (chunkRef === '') {
    return asCheck(
      'unseal_chunk_missing',
      false,
      `no nodes/${nodeId}.*.js in ${entryPath}`,
      deps.expected.unsealChunk
    )
  }
  const filename = chunkRef.slice('nodes/'.length)
  return filename === deps.expected.unsealChunk
    ? asCheck('unseal_chunk_ok', true, chunkRef, deps.expected.unsealChunk)
    : asCheck('bundle_drift', false, chunkRef, deps.expected.unsealChunk)
}

/** Chequeos completos sobre un origin ya seleccionado (la home respondió). */
const runChecksOn = async (
  deps: MiruroCanaryDeps,
  origin: string,
  homeHtml: string
): Promise<readonly MiruroCanaryCheck[]> => {
  const checks: MiruroCanaryCheck[] = []

  checks.push(cardsCheck('home_cards_ok', 'home_cards_zero', homeHtml))

  let catalogHtml: string | null = null
  try {
    catalogHtml = await deps.fetchText(`${origin}${CATALOG_PATH}`)
  } catch (error) {
    checks.push(
      asCheck(
        'catalog_fetch',
        false,
        `${CATALOG_PATH}: ${messageOf(error)}`,
        'the catalog page loads'
      )
    )
  }
  if (catalogHtml !== null) {
    checks.push(
      cardsCheck('catalog_cards_ok', 'catalog_cards_zero', catalogHtml)
    )
  }

  const health = await healthCheck(deps, origin)
  checks.push(health.check)
  checks.push(
    identityCheck(
      readInlineIdentity(homeHtml),
      health.identity,
      deps.expected.identityVersion
    )
  )
  checks.push(sealKeyCheck(homeHtml, deps.expected.sealKey))
  checks.push(await unsealChunkCheck(deps, origin, homeHtml))

  return checks
}

/**
 * Corre el canary completo (S7/F6). Rota entre `deps.origins` cuando el
 * fetch de la home falla; los chequeos corren contra el primer origin cuya
 * home responde. Con la config malformada falla `config_invalid` sin tocar
 * la red.
 */
export const runMiruroCanary = async (
  deps: MiruroCanaryDeps
): Promise<MiruroCanaryResult> => {
  const configFailure = configCheck(deps.origins, deps.expected)
  if (configFailure !== null) {
    return {
      ok: false,
      origin: null,
      rotated: false,
      checks: [configFailure],
      domainFailures: [],
    }
  }

  const domainFailures: MiruroCanaryCheck[] = []
  for (const origin of deps.origins) {
    let homeHtml: string
    try {
      homeHtml = await deps.fetchText(`${origin}/`)
    } catch (error) {
      domainFailures.push(
        asCheck(
          'domain_unreachable',
          false,
          `${origin}: ${messageOf(error)}`,
          'the home page loads'
        )
      )
      continue
    }
    const checks = await runChecksOn(deps, origin, homeHtml)
    return {
      ok: checks.every((item) => item.ok),
      origin,
      rotated: domainFailures.length > 0,
      checks,
      domainFailures,
    }
  }
  return {
    ok: false,
    origin: null,
    rotated: domainFailures.length > 0,
    checks: [],
    domainFailures,
  }
}
