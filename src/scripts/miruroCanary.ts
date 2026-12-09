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
 * Todos los fetches van directos con impit (los tests de CI son offline;
 * esta corrida en vivo es la excepción F7). Uso:
 *
 *   bun src/scripts/miruroCanary.ts
 */
import { CONFIG } from '../config/config.js'
import {
  fetchMiruroHtml,
  MiruroFetchError,
} from '../libs/miruro/miruro-fetch.js'
import { runMiruroCanary } from '../libs/miruro/miruro-canary.js'

/**
 * Fetch in-process. El error se re-lanza con el código (`code`) para que el
 * `observed` de cada chequeo del canary cuente qué pasó de verdad.
 */
const fetchText = async (url: string): Promise<string> => {
  try {
    return await fetchMiruroHtml(url)
  } catch (error) {
    if (error instanceof MiruroFetchError) {
      throw new Error(`${error.code}: ${error.message}`)
    }
    throw error
  }
}

const main = async (): Promise<void> => {
  console.log('miruro canary (direct impit fetch)')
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
