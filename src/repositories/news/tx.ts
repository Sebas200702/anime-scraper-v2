import type { db } from '../../libs/db.js'

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
