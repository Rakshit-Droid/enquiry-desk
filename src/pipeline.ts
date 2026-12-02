import type { Db, Job } from './db.ts';
import { attentionFlags } from './rules.ts';
import { analysis, type Analysis } from './schema.ts';
import { ServiceError, type Ai, type Alerts, type Email } from './adapters/types.ts';

export interface Services { ai: Ai; alerts: Alerts; email: Email; aiTimeoutMs?: number }

function check(text: string): { ok: Analysis } | { problem: string } {
  try {
    const result = analysis.safeParse(JSON.parse(text));
    return result.success
      ? { ok: result.data }
      : { problem: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
  } catch {
    return { problem: 'not valid JSON' };
  }
}

async function ask(ai: Ai, message: string, timeoutMs: number, problem?: string): Promise<string> {
  const signal = AbortSignal.timeout(timeoutMs);
  // The race means a service that ignores the signal still can't hang the queue.
  const timeout = new Promise<never>((_, reject) =>
    signal.addEventListener('abort', () => reject(new ServiceError('ai_timeout', true)), { once: true }));
  return Promise.race([ai.analyse(message, { signal, problem }), timeout]);
}

/** Asks once, and gives the AI one chance to repair a badly shaped answer. */
export async function analyse(ai: Ai, message: string, timeoutMs = 30_000): Promise<Analysis | null> {
  const first = check(await ask(ai, message, timeoutMs));
  if ('ok' in first) return first.ok;
  const second = check(await ask(ai, message, timeoutMs, first.problem));
  return 'ok' in second ? second.ok : null;
}

export async function runJob(db: Db, services: Services, job: Job): Promise<void> {
  const e = db.get(job.enquiry_id);
  if (!e) return;
  if (job.kind === 'triage') {
    if (e.status !== 'received') return;
    const result = await analyse(services.ai, e.message, services.aiTimeoutMs);
    db.finishTriage(e.id, result, attentionFlags(e.message, result), services.ai.source);
  } else if (job.kind === 'alert') {
    await services.alerts.send({ id: e.id, category: e.category ?? 'unsorted', flags: JSON.parse(e.flags) });
    db.log(e.id, 'alerted');
  } else {
    if (e.status !== 'sending' || !e.final_reply) return;
    await services.email.send({ id: e.id, to: e.email, text: e.final_reply });
    db.transition(e.id, 'sending', 'sent', 'email_sent');
  }
}

/** Called when a job won't be tried again: leaves the enquiry where a person can deal with it. */
export function giveUp(db: Db, services: Services, job: Job, err: unknown): void {
  const reason = err instanceof ServiceError ? err.message : 'unexpected_error';
  const e = db.get(job.enquiry_id);
  if (!e) return;
  if (job.kind === 'triage') {
    db.log(e.id, 'ai_failed', reason);
    db.finishTriage(e.id, null, attentionFlags(e.message, null), services.ai.source);
  } else if (job.kind === 'alert') {
    db.log(e.id, 'alert_failed', reason);
  } else if (err instanceof ServiceError) {
    db.transition(e.id, 'sending', 'awaiting_review', 'email_not_sent');
  } else {
    db.transition(e.id, 'sending', 'send_unknown', 'email_unknown');
  }
}
