/**
 * Canary diario de Miruro (S7/F6): vigila `/health`, la identidad inline,
 * la llave del env del SSR (la ruta proxy de video depende de ella) y el
 * hash del bundle (nombre del chunk de unseal), además de 0-cards en
 * home/catálogo. Sale non-zero cuando cualquier chequeo falla.
 *
 * Baseline: los valores esperados viven en CONFIG (src/config/config.ts)
 * con overrides por env (`MIRURO_IDENTITY_VERSION`, `MIRURO_UNSEAL_CHUNK`,
 * `MIRURO_SEAL_KEY`, `MIRURO_ORIGINS`). No hay flag `--update-baseline`:
 * tras un cambio upstream deliberado se actualiza el env o el default de
 * config; el reporte siempre imprime observado vs esperado y el canary
 * nunca pasa silencioso (S7).
 *
 * Todos los fetches van por el sidecar `POST /fetch` (los tests de CI son
 * offline; esta corrida en vivo es la excepción F7). Uso:
 *
 *   bun src/scripts/miruroCanary.ts [--sidecar-url http://127.0.0.1:8099]
 */
import { CONFIG } from '../config/config.js'
import { FetchError, fetcher } from '../libs/fetcher.js'
import { runMiruroCanary } from '../libs/miruro/miruro-canary.js'

/** Páginas /info grandes (~400 KB) y home (~200 KB) a través del sidecar. */
const FETCH_TIMEOUT_MS = 30_000

interface SidecarFetch {
  readonly status: number
  readonly url: string
  readonly html: string
}

const flagValue = (flag: string): string | undefined => {
  const index = process.argv.indexOf(flag)
  return index === -1 ? undefined : process.argv[index + 1]
}

const sidecarUrl = flagValue('--sidecar-url') ?? CONFIG.MIRURO_SIDECAR_URL

/**
 * El envelope tipado del sidecar viaja como snippet del FetchError (los
 * errores upstream llegan con HTTP 502 y body `{"error":{code,message}}`).
 */
const sidecarEnvelope = (
  snippet: string | undefined
): { code: string; message: string } | null => {
  if (snippet === undefined) return null
  try {
    const parsed = JSON.parse(snippet) as {
      error?: { code?: string; message?: string }
    }
    if (parsed.error?.code === undefined) return null
    return { code: parsed.error.code, message: parsed.error.message ?? '' }
  } catch {
    return null
  }
}

/**
 * Fetch por el sidecar. El error se re-lanza con el código upstream del
 * envelope (o el `kind` del transporte) para que el `observed` de cada
 * chequeo del canary cuente qué pasó de verdad.
 */
const fetchText = async (url: string): Promise<string> => {
  let response: SidecarFetch
  try {
    response = await fetcher<SidecarFetch>({
      url: `${sidecarUrl}/fetch`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      timeoutMs: FETCH_TIMEOUT_MS,
    })
  } catch (error) {
    if (error instanceof FetchError) {
      const envelope = sidecarEnvelope(error.snippet)
      throw new Error(
        envelope === null
          ? `${error.kind}: ${error.message}`
          : `${envelope.code}: ${envelope.message}`
      )
    }
    throw error
  }
  return response.html
}

const main = async (): Promise<void> => {
  console.log(`miruro canary via sidecar ${sidecarUrl}`)
  const result = await runMiruroCanary({
    fetchText,
    origins: CONFIG.MIRURO_ORIGINS,
    expected: {
      identityVersion: CONFIG.MIRURO_IDENTITY_VERSION,
      unsealChunk: CONFIG.MIRURO_UNSEAL_CHUNK,
      sealKey: CONFIG.MIRURO_SEAL_KEY,
    },
  })

  for (const failure of result.domainFailures) {
    console.log(`  · [canary/${failure.code}] ${failure.observed}`)
  }
  for (const check of result.checks) {
    console.log(`  · [canary/${check.code}] ${check.observed}`)
  }

  const total = result.checks.length
  const failed = [...result.domainFailures, ...result.checks].filter(
    (item) => !item.ok
  ).length
  const origin = result.origin ?? 'none'
  if (result.ok) {
    const rotated = result.rotated ? ' · rotated' : ''
    console.log(
      `✓ miruro canary: origin ${origin} · checks ${total}/${total} ok${rotated}`
    )
    process.exit(0)
  }
  console.log(
    `✗ miruro canary: origin ${origin} · ${failed} failure(s) of ${total} check(s)` +
      (result.domainFailures.length > 0
        ? ` · ${result.domainFailures.length} unreachable domain(s)`
        : '')
  )
  process.exit(1)
}

await main()
