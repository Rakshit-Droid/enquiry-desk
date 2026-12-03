import assert from 'node:assert/strict';
import test from 'node:test';
import { openDb, type Db } from '../src/db.ts';
import { createQueue } from '../src/queue.ts';
import { analysis } from '../src/schema.ts';
import { answerFor, demoServices, FAULTS, SAMPLES, type Fault } from '../demo/services.ts';
import { blank, openStore } from '../demo/store.ts';

const quick = async () => {};
const who = { name: 'Meera', email: 'visitor@example.com', message: SAMPLES[0]!.message };

async function drain(db: Db, fault: Fault) {
  const q = createQueue(db, demoServices(() => fault, quick, 20));
  for (let now = Date.now(), n = 0; n < 12; n++, now += 60_000) while (await q.step(now));
}
async function story(db: Db, fault: Fault) {
  const { id } = db.createEnquiry('k', who);
  const again = db.createEnquiry('k', who).outcome, other = db.createEnquiry('k', { ...who, name: 'Z' }).outcome;
  await drain(db, fault);
  const first = db.get(id)!;
  const approved = [db.approve(id, 'Hello'), db.approve(id, 'Hello again')];
  await drain(db, fault);
  const e = db.get(id)!;
  return { again, other, approved, first: [first.status, first.category, first.flags, first.draft], last: [e.status, e.final_reply], events: db.events(id).map((v) => `${v.type} ${v.detail}`) };
}

for (const fault of Object.keys(FAULTS) as Fault[]) {
  test(`demo storage behaves like the real database: ${fault}`, async () => {
    const real = openDb(':memory:');
    assert.deepEqual(await story(openStore(blank()), fault), await story(real, fault));
    real.close();
  });
}
test('each failure ends where it should', async () => {
  const last = async (f: Fault) => (await story(openStore(blank()), f)).last[0];
  assert.equal(await last('none'), 'sent');
  assert.equal(await last('refused'), 'awaiting_review');
  assert.equal(await last('lost'), 'send_unknown');
  assert.equal((await story(openStore(blank()), 'broken')).first[3], null);
  const busy = await story(openStore(blank()), 'busy');
  assert.equal(busy.events.filter((e) => e.startsWith('triage_retry')).length, 2);
  assert.equal(busy.first[1], 'courses');
});
test('a restart resumes sorting but never resends an email', async () => {
  const disk = blank(), one = openStore(disk);
  const a = one.createEnquiry('a', who).id;
  one.claimJob(Date.now());
  one.close();
  assert.throws(() => one.log(a, 'x'), /stopped/);
  const two = openStore(disk);
  await drain(two, 'none');
  assert.equal(two.get(a)!.status, 'awaiting_review');
  two.approve(a, 'Hello');
  assert.equal(two.claimJob(Date.now())!.kind, 'email');
  two.close();
  const three = openStore(disk);
  await drain(three, 'none');
  assert.equal(three.get(a)!.status, 'send_unknown');
});
test('every saved answer passes the real check', () => {
  for (const s of SAMPLES) assert.ok(analysis.safeParse(s.answer).success, s.message);
  for (const m of ['What is the fee?', 'zzzzz', 'x'.repeat(4000)]) assert.ok(analysis.safeParse(answerFor(m)).success, m);
});