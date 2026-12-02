import { ServiceError } from './adapters/types.ts';
import type { Db } from './db.ts';
import { giveUp, runJob, type Services } from './pipeline.ts';

const MAX_ATTEMPTS = 4;
export const backoffMs = (attempt: number) => 5_000 * 2 ** (attempt - 1); // 5s, 10s, 20s

export function createQueue(db: Db, services: Services) {
  db.recover();
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  let active: Promise<void> = Promise.resolve();

  /** Runs one due job. Returns false when there is nothing to do. */
  async function step(now = Date.now()): Promise<boolean> {
    const job = db.claimJob(now);
    if (!job) return false;
    const startedAt = performance.now();
    try {
      await runJob(db, services, job);
      db.endJob(job.id, 'done');
    } catch (err) {
      // Emails are never retried automatically: a duplicate email is worse than a delay.
      const retry = job.kind !== 'email' && err instanceof ServiceError && err.retryable && job.attempts < MAX_ATTEMPTS;
      if (retry) {
        db.log(job.enquiry_id, `${job.kind}_retry`, err.message);
        // Wait from when the attempt ended: a slow timeout mustn't use up the whole wait.
        const endedAt = now + Math.round(performance.now() - startedAt);
        db.retryJob(job.id, endedAt + backoffMs(job.attempts));
      } else {
        giveUp(db, services, job, err);
        db.endJob(job.id, 'failed');
      }
    }
    return true;
  }

  async function loop() {
    try {
      while (!stopped && (await step()));
    } catch {
      console.error('queue step failed');
    }
    if (!stopped) timer = setTimeout(() => (active = loop()), 500);
  }

  return {
    step,
    start: () => void (active = loop()),
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await active;
    },
  };
}
