/** Rows whose URL id no longer proves an owner go back to `unattributed`. */
import type { MediaRow } from './data.js'
import type { Finding } from './evaluate.js'
import { readOwner } from './ownerCache.js'
import { urlOwnerUnproven } from './proof.js'

export const settleProof = async (
  findings: Finding[],
  unattributed: MediaRow[]
) => {
  for (const finding of findings) {
    const provider = finding.owner?.provider
    if (!provider) continue
    const files = (await readOwner(finding.key))?.files ?? []
    if (urlOwnerUnproven(finding.verdict, provider, files, finding.rows))
      unattributed.push(...finding.rows.splice(0))
  }
}
