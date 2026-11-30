/** In-process slots; a waiter gives up after its own deadline instead of queueing forever. */
export class Semaphore {
  private active = 0;
  private readonly waiters: (() => void)[] = [];

  constructor(private readonly size: number) {}

  /** Resolves false when no slot frees up within `waitMs`. */
  acquire(waitMs: number): Promise<boolean> {
    if (this.active < this.size) {
      this.active += 1;
      return Promise.resolve(true);
    }
    if (waitMs <= 0) return Promise.resolve(false);
    return new Promise((resolve) => {
      const grant = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(grant), 1);
        resolve(false);
      }, waitMs);
      this.waiters.push(grant);
    });
  }

  /** Hands the slot straight to the oldest waiter, so `active` never dips below a waiting caller. */
  release() {
    const next = this.waiters.shift();
    if (next) next();
    else this.active -= 1;
  }
}
