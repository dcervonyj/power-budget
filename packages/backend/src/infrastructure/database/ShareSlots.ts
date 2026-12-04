/**
 * Caps how many callers hold a pooled connection (a row lock transaction) while the work inside
 * needs more connections of the same pool: with the cap below the pool size a holder can always
 * get the connections it waits for, so the holders can never starve each other.
 */
export class ShareSlots {
  private free: number;
  private readonly waiting: Array<() => void> = [];

  constructor(slots: number) {
    this.free = slots;
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    await this.take();
    try {
      return await work();
    } finally {
      this.give();
    }
  }

  private take(): Promise<void> {
    if (this.free > 0) {
      this.free -= 1;

      return Promise.resolve();
    }

    return new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  private give(): void {
    const next = this.waiting.shift();
    if (next === undefined) {
      this.free += 1;

      return;
    }
    next();
  }
}
