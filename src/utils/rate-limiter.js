export const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 指定された最小リクエスト間隔を直列に厳守するレートリミッター。
 * 楽天API / Yahoo!ショッピングAPIの「1秒1リクエスト以下」制約を保証します。
 */
export class RateLimiter {
  constructor(minIntervalMs = 1100, { now = () => Date.now(), sleep = defaultSleep } = {}) {
    this.minIntervalMs = Math.max(0, Number(minIntervalMs) || 0);
    this.now = now;
    this.sleep = sleep;
    this.lastRunAt = null;
    this.queue = Promise.resolve();
    this.waitedMsHistory = [];
  }

  async schedule(task) {
    const run = async () => {
      if (this.lastRunAt !== null && this.minIntervalMs > 0) {
        const elapsed = this.now() - this.lastRunAt;
        const waitMs = this.minIntervalMs - elapsed;
        if (waitMs > 0) {
          this.waitedMsHistory.push(waitMs);
          await this.sleep(waitMs);
        }
      }
      this.lastRunAt = this.now();
      return task();
    };

    const result = this.queue.then(run, run);
    this.queue = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }
}
