/**
 * Studios whose TMDB logo was reviewed by eye and judged wrong, by producer
 * id. No logo is written or exported for them.
 */
export const EXCLUDED_STUDIOS: ReadonlyMap<number, string> = new Map([
  [
    1846,
    'Tokyo Movie: TMDB shows the logo of TMS Entertainment, the company that carries the studio on',
  ],
])

/**
 * Doubtful matches reviewed by eye and accepted, by producer id. They count
 * only while TMDB still gives the reviewed company.
 */
export const REVIEWED_STUDIOS: ReadonlyMap<
  number,
  { companyId: number; reason: string }
> = new Map([
  [
    1426,
    {
      companyId: 134119,
      reason: 'Meditation With a Pencil: the same name without "Studio"',
    },
  ],
  [
    2635,
    {
      companyId: 217996,
      reason: 'Escape Velocity Animation Studio: the logo spells the name',
    },
  ],
  [2656, { companyId: 188756, reason: 'UchuPeople LLC: legal suffix' }],
  [2940, { companyId: 73191, reason: 'OCON Studios: plural of the name' }],
  [
    3395,
    {
      companyId: 121669,
      reason:
        'LOCUS Corporation: the company behind the studio, same logo name',
    },
  ],
])
