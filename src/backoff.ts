// spec/index.md, "A payout, client account call, books write, check read or transfer read keeps failing once it has failed with no success since for a ninety-sixth of the Worker's day; a client account call that reverts, at once"
export const FIRST_RETRY_MS = 1_000;
export const LAST_RETRY_MS = 300_000;

export class Backoff {
  private failures = 0;
  private at: number | undefined;

  constructor(private readonly longest: number) {}

  failed(): void {
    this.failures += 1;
    this.at = Date.now() + Math.min(this.longest, FIRST_RETRY_MS * 2 ** (this.failures - 1));
  }

  succeeded(): void {
    this.failures = 0;
    this.at = undefined;
  }

  waiting(): boolean {
    return (this.at ?? 0) > Date.now();
  }

  next(): number {
    return this.at ?? Date.now() + FIRST_RETRY_MS;
  }
}
