import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Analysis, NewEnquiry } from './schema.ts';

export type Status = 'received' | 'awaiting_review' | 'sending' | 'sent' | 'send_unknown' | 'rejected';
export type JobKind = 'triage' | 'alert' | 'email';

export interface Enquiry {
  id: string; name: string; email: string; message: string; status: Status;
  category: string | null; urgency: string | null; summary: string | null; draft: string | null;
  confidence: number | null; flags: string; ai_source: string | null; final_reply: string | null;
  created_at: number;
}
export interface Job { id: number; enquiry_id: string; kind: JobKind; attempts: number }
export interface Event { at: number; type: string; detail: string }

export type Db = ReturnType<typeof openDb>;

export function openDb(path: string) {
  const sql = new DatabaseSync(path);
  sql.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS enquiries (
      id TEXT PRIMARY KEY, idem_key TEXT NOT NULL UNIQUE, payload_hash TEXT NOT NULL,
      name TEXT NOT NULL, email TEXT NOT NULL, message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'received',
      category TEXT, urgency TEXT, summary TEXT, draft TEXT, confidence REAL,
      flags TEXT NOT NULL DEFAULT '[]', ai_source TEXT, final_reply TEXT, created_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY, enquiry_id TEXT NOT NULL REFERENCES enquiries(id),
      kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0, run_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS jobs_due ON jobs(status, run_at);
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY, enquiry_id TEXT NOT NULL REFERENCES enquiries(id),
      at INTEGER NOT NULL, type TEXT NOT NULL, detail TEXT NOT NULL
    ) STRICT;
  `);

  function tx<T>(fn: () => T): T {
    sql.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      sql.exec('COMMIT');
      return result;
    } catch (err) {
      sql.exec('ROLLBACK');
      throw err;
    }
  }

  const run = (q: string, ...args: (string | number | null)[]) => Number(sql.prepare(q).run(...args).changes);

  // Events hold codes and short notes, never names, emails or message text.
  const log = (id: string, type: string, detail = '') =>
    run('INSERT INTO events (enquiry_id, at, type, detail) VALUES (?, ?, ?, ?)', id, Date.now(), type, detail);
  const addJob = (id: string, kind: JobKind) =>
    run('INSERT INTO jobs (enquiry_id, kind, run_at) VALUES (?, ?, ?)', id, kind, Date.now());
  const move = (id: string, from: Status, to: Status) =>
    run('UPDATE enquiries SET status = ? WHERE id = ? AND status = ?', to, id, from) === 1;

  return {
    tx, log, addJob, move,
    close: () => sql.close(),

    createEnquiry(key: string, e: NewEnquiry): { id: string; outcome: 'created' | 'duplicate' | 'conflict' } {
      const hash = createHash('sha256').update(JSON.stringify([e.name, e.email, e.message])).digest('hex');
      return tx(() => {
        const old = sql.prepare('SELECT id, payload_hash FROM enquiries WHERE idem_key = ?').get(key) as
          { id: string; payload_hash: string } | undefined;
        if (old) return { id: old.id, outcome: old.payload_hash === hash ? 'duplicate' : 'conflict' };
        const id = randomUUID();
        run('INSERT INTO enquiries (id, idem_key, payload_hash, name, email, message, created_at) VALUES (?,?,?,?,?,?,?)',
          id, key, hash, e.name, e.email, e.message, Date.now());
        addJob(id, 'triage');
        log(id, 'received');
        return { id, outcome: 'created' };
      });
    },

    get: (id: string) => sql.prepare('SELECT * FROM enquiries WHERE id = ?').get(id) as unknown as Enquiry | undefined,
    list: () => sql.prepare('SELECT * FROM enquiries ORDER BY created_at DESC LIMIT 200').all() as unknown as Enquiry[],
    events: (id: string) =>
      sql.prepare('SELECT at, type, detail FROM events WHERE enquiry_id = ? ORDER BY id').all(id) as unknown as Event[],

    /** Saves the AI result and queues the alert together, so neither can happen alone. */
    finishTriage(id: string, a: Analysis | null, flags: string[], source: string) {
      tx(() => {
        const changed = run(
          `UPDATE enquiries SET status='awaiting_review', category=?, urgency=?, summary=?, draft=?, confidence=?, flags=?, ai_source=?
           WHERE id=? AND status='received'`,
          a?.category ?? null, a?.urgency ?? null, a?.summary ?? null, a?.reply ?? null, a?.confidence ?? null,
          JSON.stringify(flags), source, id);
        if (!changed) return;
        log(id, 'triaged', flags.join(', '));
        addJob(id, 'alert');
      });
    },

    /** The status check inside the UPDATE is what stops a double click sending twice. */
    approve(id: string, reply: string): boolean {
      return tx(() => {
        if (!move(id, 'awaiting_review', 'sending')) return false;
        run('UPDATE enquiries SET final_reply = ? WHERE id = ?', reply, id);
        addJob(id, 'email');
        log(id, 'approved');
        return true;
      });
    },

    transition(id: string, from: Status, to: Status, event: string): boolean {
      return tx(() => {
        if (!move(id, from, to)) return false;
        log(id, event);
        return true;
      });
    },

    claimJob(now: number): Job | undefined {
      return sql.prepare(
        `UPDATE jobs SET status='running', attempts=attempts+1 WHERE id =
           (SELECT id FROM jobs WHERE status='pending' AND run_at <= ? ORDER BY run_at, id LIMIT 1)
         RETURNING id, enquiry_id, kind, attempts`).get(now) as unknown as Job | undefined;
    },
    endJob: (id: number, status: 'done' | 'failed') => run('UPDATE jobs SET status = ? WHERE id = ?', status, id),
    retryJob: (id: number, runAt: number) => run("UPDATE jobs SET status='pending', run_at = ? WHERE id = ?", runAt, id),

    /** After a restart: safe work runs again; a half-finished email is left for a person to check. */
    recover() {
      tx(() => {
        const emails = sql.prepare("SELECT id, enquiry_id FROM jobs WHERE status='running' AND kind='email'").all() as
          { id: number; enquiry_id: string }[];
        for (const j of emails) {
          run("UPDATE jobs SET status='failed' WHERE id = ?", j.id);
          if (move(j.enquiry_id, 'sending', 'send_unknown')) log(j.enquiry_id, 'email_unknown', 'restarted during send');
        }
        run("UPDATE jobs SET status='pending' WHERE status='running'");
      });
    },
  };
}
