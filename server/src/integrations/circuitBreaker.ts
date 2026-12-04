export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private failures = 0;
  private lastFailureAt = 0;

  constructor(
    public readonly name: string,
    private readonly failureThreshold = 3,
    private readonly resetTimeoutMs = 30000
  ) {}

  getStatus(): { name: string; state: CircuitState; failures: number } {
    if (this.state === 'OPEN' && Date.now() - this.lastFailureAt >= this.resetTimeoutMs) {
      this.state = 'HALF_OPEN';
    }
    return { name: this.name, state: this.state, failures: this.failures };
  }

  async execute<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
    const status = this.getStatus();
    if (status.state === 'OPEN') {
      throw new Error(`Circuit breaker OPEN for ${this.name}; failing fast.`);
    }

    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const result = await fn();
        this.failures = 0;
        this.state = 'CLOSED';
        return result;
      } catch (err) {
        lastError = err;
        this.failures += 1;
        this.lastFailureAt = Date.now();
        if (this.failures >= this.failureThreshold) {
          this.state = 'OPEN';
          break;
        }
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 150 * Math.pow(2, attempt)));
        }
      }
    }
    throw lastError;
  }
}
