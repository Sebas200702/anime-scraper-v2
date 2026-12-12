/** In-process token bucket: `capacity` tokens refilled evenly per minute. */
export class TokenBucket {
  private tokens: number
  private lastRefillAt: number

  constructor(
    private readonly capacity: number,
    private readonly now: () => number = () => Date.now()
  ) {
    this.tokens = capacity
    this.lastRefillAt = now()
  }

  /** Takes one token; `false` when the budget for this minute is spent. */
  tryTake(): boolean {
    const current = this.now()
    const refill = ((current - this.lastRefillAt) / 60_000) * this.capacity
    this.tokens = Math.min(this.capacity, this.tokens + refill)
    this.lastRefillAt = current
    if (this.tokens < 1) return false
    this.tokens -= 1
    return true
  }
}
