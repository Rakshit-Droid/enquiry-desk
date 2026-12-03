import type { Db, Enquiry, Event, Job, JobKind, Status } from '../src/db.ts';

/** What would be the database file. It outlives a restart, but not the tab. */
export interface Disk {
  enquiries: (Enquiry & { key: string; body: string })[];
  jobs: (Job & { status: string; run_at: number })[];
  events: (Event & { enquiry_id: string })[];
}
export const blank = (): Disk => ({ enquiries: [], jobs: [], events: [] });

/** The same operations as src/db.ts, kept in memory. `stop` acts like the server dying: nothing can be written after it. */
export function openStore(disk: Disk, clock: () => number = Date.now, onChange: () => void = () => {}) {
  let alive = true;
  const live = () => { if (!alive) throw new Error('stopped'); };
  const find = (id: string) => { live(); return disk.enquiries.find((e) => e.id === id); };
  const log = (id: string, type: string, detail = '') => { live(); disk.events.push({ enquiry_id: id, at: Date.now(), type, detail }); onChange(); return 1; };
  const addJob = (id: string, kind: JobKind) => { live(); return disk.jobs.push({ id: disk.jobs.length + 1, enquiry_id: id, kind, attempts: 0, status: 'pending', run_at: clock() }); };
  const move = (id: string, from: Status, to: Status) => {
    const e = find(id);
    if (e?.status !== from) return false;
    e.status = to;
    onChange();
    return true;
  };
  const setJob = (id: number, change: object) => { live(); const j = disk.jobs.find((x) => x.id === id); if (j) Object.assign(j, change); return j ? 1 : 0; };

  const db: Db = {
    tx: (fn) => fn(), log, addJob, move,
    close: () => { alive = false; },
    createEnquiry(key, e) {
      live();
      const body = JSON.stringify([e.name, e.email, e.message]), old = disk.enquiries.find((x) => x.key === key);
      if (old) return { id: old.id, outcome: old.body === body ? 'duplicate' : 'conflict' };
      const id = crypto.randomUUID();
      disk.enquiries.push({
        id, key, body, ...e, status: 'received', category: null, urgency: null, summary: null, draft: null,
        confidence: null, flags: '[]', ai_source: null, final_reply: null, created_at: Date.now(),
      });
      addJob(id, 'triage');
      log(id, 'received');
      return { id, outcome: 'created' };
    },
    // A copy, as a database row would be.
    get: (id) => { const e = find(id); return e && { ...e }; },
    list: () => disk.enquiries.map((e) => ({ ...e })).reverse(),
    events: (id) => disk.events.filter((e) => e.enquiry_id === id),
    finishTriage(id, a, flags, source) {
      const e = find(id);
      if (e?.status !== 'received') return;
      Object.assign(e, {
        status: 'awaiting_review', category: a?.category ?? null, urgency: a?.urgency ?? null, summary: a?.summary ?? null,
        draft: a?.reply ?? null, confidence: a?.confidence ?? null, flags: JSON.stringify(flags), ai_source: source,
      });
      log(id, 'triaged', flags.join(', '));
      addJob(id, 'alert');
    },
    approve(id, reply) {
      if (!move(id, 'awaiting_review', 'sending')) return false;
      find(id)!.final_reply = reply;
      addJob(id, 'email');
      log(id, 'approved');
      return true;
    },
    transition(id, from, to, event) {
      if (!move(id, from, to)) return false;
      log(id, event);
      return true;
    },
    claimJob(now) {
      live();
      const j = disk.jobs.filter((x) => x.status === 'pending' && x.run_at <= now).sort((a, b) => a.run_at - b.run_at || a.id - b.id)[0];
      if (!j) return undefined;
      j.status = 'running';
      j.attempts++;
      return { id: j.id, enquiry_id: j.enquiry_id, kind: j.kind, attempts: j.attempts };
    },
    endJob: (id, status) => setJob(id, { status }),
    retryJob: (id, run_at) => setJob(id, { status: 'pending', run_at }),
    recover() {
      for (const j of disk.jobs.filter((x) => x.status === 'running')) {
        j.status = j.kind === 'email' ? 'failed' : 'pending';
        if (j.kind === 'email' && move(j.enquiry_id, 'sending', 'send_unknown')) log(j.enquiry_id, 'email_unknown', 'restarted during send');
      }
    },
  };
  return db;
}