import '@fontsource-variable/newsreader/index.css';
import '@fontsource/courier-prime/400.css';
import './style.css';
import type { Db, Enquiry } from '../src/db.ts';
import { createQueue } from '../src/queue.ts';
import { newEnquiry, replyBody } from '../src/schema.ts';
import { demoServices, FAULTS, SAMPLES, type Fault } from './services.ts';
import { blank, openStore } from './store.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
// Text is only ever added as text, so an enquiry can't run code here.
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e as HTMLElementTagNameMap[K];
}
const words = (s: string) => s.replaceAll('_', ' ');
const SPEED = 5, started = Date.now(), clock = () => started + (Date.now() - started) * SPEED;

const FLAGS: Record<string, string> = { ai_failed: 'AI failed', low_confidence: 'AI unsure', possible_injection: 'Tries to give orders', link_in_draft: 'Link in draft', medical_legal: 'Health or legal' };
const flag = (f: string) => FLAGS[f] ?? words(f).replace(/^./, (c) => c.toUpperCase());
const STATUS: Record<string, string> = { received: 'Being sorted', awaiting_review: 'Needs you', sending: 'Sending', sent: 'Sent', send_unknown: 'Check if sent', rejected: 'Rejected' };
const REASON: Record<string, string> = { ai_busy: 'it was busy', ai_timeout: 'no answer in time', alert_down: 'the alert service is down', 'restarted during send': 'the server restarted while sending' };
function event(type: string, detail: string): string {
  const why = REASON[detail] ? `: ${REASON[detail]}` : '';
  const text: Record<string, string> = {
    received: 'Received and saved', triaged: detail ? `Sorted. Flagged: ${detail.split(', ').map(flag).join(', ')}` : 'Sorted with nothing to flag',
    triage_retry: `The AI will be tried again${why}`, ai_failed: `The AI was given up on${why}. A person takes over`,
    alerted: 'Team alerted', alert_retry: `The alert will be tried again${why}`, alert_failed: 'The alert failed, but the enquiry is still here',
    approved: 'Approved by a person', email_sent: 'Email sent (pretend)', email_not_sent: 'The email was refused. Nothing was sent',
    email_unknown: `Can't tell if the email went out${why}. It won't be resent by itself`, rejected: 'Rejected by a person',
    marked_sent: 'A person says it was sent', marked_not_sent: 'A person says it was not sent', restarted: 'Server restarted',
  };
  return text[type] ?? words(type);
}

const disk = blank(), faults = new Map<string, Fault>();
let db!: Db, open: string | null = null, waiting = false, life = 0;
const pause = () => new Promise<void>((r) => setTimeout(r, 900));
function changed() {
  if (waiting) return;
  waiting = true;
  queueMicrotask(() => { waiting = false; draw(); });
}
/** Starts the app over the same saved data, the way a restarted server would. */
function boot() {
  const mine = ++life;
  const store = openStore(disk, clock, changed);
  db = store;
  let current = '';
  const claim = store.claimJob;
  store.claimJob = (now) => { const job = claim(now); current = job?.enquiry_id ?? ''; changed(); return job; };
  const queue = createQueue(store, demoServices(() => faults.get(current) ?? 'none', pause));
  (async () => {
    while (mine === life) {
      try { if (!(await queue.step(clock()))) await new Promise((r) => setTimeout(r, 250)); }
      catch { if (mine === life) await new Promise((r) => setTimeout(r, 250)); }
    }
  })();
}
$('restart').addEventListener('click', () => {
  const busy = disk.jobs.some((j) => j.status === 'running');
  db.close();
  boot();
  $('say').textContent = busy ? 'Restarted in the middle of a job. Sorting starts again by itself. An email that was being sent waits for a person.' : 'Restarted. Everything was still saved, and nothing was in the middle of a job.';
  changed();
});

const pick = $<HTMLSelectElement>('pick'), name = $<HTMLInputElement>('name'), message = $<HTMLTextAreaElement>('message'), fault = $<HTMLSelectElement>('fault');
pick.append(...SAMPLES.map((s, i) => el('option', { value: String(i) }, s.message)), el('option', { value: '' }, 'My own words'));
fault.append(...Object.entries(FAULTS).map(([k, v]) => el('option', { value: k }, v)));
const fill = () => { const s = SAMPLES[Number(pick.value)]; const own = pick.value === '' || !s; name.value = own ? '' : s.name; message.value = own ? '' : s.message; if (own) name.focus(); };
pick.addEventListener('change', fill);
fill();

let key = crypto.randomUUID();
for (const e of [name, message, pick, fault]) e.addEventListener('input', () => { key = crypto.randomUUID(); });
$('post').addEventListener('submit', (e) => {
  e.preventDefault();
  const parsed = newEnquiry.safeParse({ name: name.value, email: 'visitor@example.com', message: message.value });
  if (!parsed.success) { $('say').textContent = 'Add a name and a message of at least five letters.'; return; }
  const made = db.createEnquiry(key, parsed.data);
  if (made.outcome === 'created') faults.set(made.id, fault.value as Fault);
  $('say').textContent = made.outcome === 'created' ? 'Posted.' : 'Already posted, so it was not saved twice. Change something to post a new one.';
  show(made.id);
});

function show(id: string) { open = id; drawn = ''; draw(); }
let drawn = '';
function draw() {
  const all = db.list(), focused = (document.activeElement as HTMLElement | null)?.dataset.id;
  $('list').replaceChildren(...all.map((e) => {
    const b = el('button', { className: `envelope ${e.status}`, onclick: () => { show(e.id); if (innerWidth < 900) $('letter').focus(); } },
      el('strong', {}, e.name), el('span', { className: 'stamp' }, STATUS[e.status]!), el('span', { className: 'about' }, e.summary ?? e.message),
      el('span', { className: 'flags' }, ...(JSON.parse(e.flags) as string[]).map((f) => el('span', {}, flag(f)))));
    b.dataset.id = e.id;
    b.setAttribute('aria-pressed', String(e.id === open));
    return b;
  }));
  if (focused) $('list').querySelector<HTMLElement>(`[data-id="${focused}"]`)?.focus();
  const e = open ? db.get(open) : undefined;
  if (!e) { $('letter').replaceChildren(el('p', { className: 'empty' }, 'Post an enquiry to see what happens to it.')); return; }
  const history = db.events(e.id), look = JSON.stringify([e, history.length]);
  if (look === drawn) return;
  // While a person is editing, only the history is refreshed.
  const editing = drawn && e.status === 'awaiting_review' && $('letter').querySelector<HTMLTextAreaElement>('textarea')?.dataset.id === e.id;
  drawn = look;
  if (editing) $('letter').querySelector('ol')!.replaceChildren(...lines(history)); else letter(e, history);
}
const lines = (h: ReturnType<Db['events']>) => h.map((v) => el('li', {}, el('time', {}, new Date(v.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit' })), el('span', {}, event(v.type, v.detail))));

function letter(e: Enquiry, history: ReturnType<Db['events']>) {
  const flags = JSON.parse(e.flags) as string[], kids: Node[] = [
    el('div', { className: 'head' }, el('h2', {}, e.name), el('span', { className: `stamp big ${e.status}` }, STATUS[e.status]!)),
    el('p', { className: 'message' }, e.message),
  ];
  if (e.status === 'received') kids.push(el('p', { className: 'wait' }, 'Saved. Waiting for the AI to read it.'));
  if (flags.length) kids.push(el('p', { className: 'flags big' }, ...flags.map((f) => el('span', {}, flag(f)))));
  if (e.category) kids.push(el('p', { className: 'fine' }, `Sorted as ${words(e.category)}, ${e.urgency} urgency. Confidence ${Math.round((e.confidence ?? 0) * 100)}%, which is only a hint. From: ${e.ai_source}.`));
  const act = (label: string, cls: string, go: () => boolean) => el('button', { className: cls, onclick: () => { drawn = ''; $('say').textContent = go() ? '' : 'That was already done.'; draw(); } }, label);
  if (e.status === 'awaiting_review') {
    const reply = el('textarea', { rows: 8, value: e.final_reply ?? e.draft ?? '', maxLength: 5000 });
    reply.dataset.id = e.id;
    kids.push(el('label', {}, e.draft ? 'Draft reply, yours to change' : 'The AI gave no usable draft. Write the reply', reply),
      el('div', { className: 'acts' }, act('Approve and send', '', () => {
        const ok = replyBody.safeParse({ reply: reply.value });
        if (!ok.success) { reply.focus(); return true; }
        return db.approve(e.id, ok.data.reply);
      }), act('Reject', 'line', () => db.transition(e.id, 'awaiting_review', 'rejected', 'rejected'))));
  } else if (e.final_reply) kids.push(el('h3', {}, 'Reply'), el('p', { className: 'message reply' }, e.final_reply));
  if (e.status === 'send_unknown') kids.push(el('p', { className: 'wait' }, "It may or may not have been sent. In the real app you'd check the mailbox first."),
    el('div', { className: 'acts' }, act('It was sent', '', () => db.transition(e.id, 'send_unknown', 'sent', 'marked_sent')), act('It was not sent', 'line', () => db.transition(e.id, 'send_unknown', 'awaiting_review', 'marked_not_sent'))));
  kids.push(el('h3', {}, 'What happened'), el('ol', {}, ...lines(history)));
  $('letter').replaceChildren(...kids);
}

boot();
for (const n of [1, 3]) { const s = SAMPLES[n]!; show(db.createEnquiry(crypto.randomUUID(), { name: s.name, email: 'visitor@example.com', message: s.message }).id); }