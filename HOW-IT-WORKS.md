# How it works

Read this with the code open. The order below follows one enquiry from start to finish.

## 1. It arrives: `src/app.ts`
The form and the webhook both end in `intake()`. Zod checks the input. Each request carries an **idempotency key**, a unique label, so sending it twice saves it once.

The webhook is also **signed**. The sender mixes a shared secret with the time, key and body to make a signature. If anything changes, or it's more than five minutes old, it's refused.

## 2. It's saved with a job: `src/db.ts`
The enquiry and its "sort this" job are saved in one **transaction**: both happen or neither does. Nothing gets lost between them.

## 3. The queue picks it up: `src/queue.ts`
A loop takes one due job at a time. If a service fails in a way that may pass (a timeout, "too many requests"), the job waits 5, 10, then 20 seconds. After four tries it goes to a person.

## 4. The AI reads it: `src/pipeline.ts` and `src/adapters/ai/`
The AI must return five fields in a fixed shape. The code treats the answer as untrusted. If it's wrong, the AI gets one chance to repair it, then a person takes over.

An **adapter** hides each outside service behind the same small interface, so demo and real versions swap without changing anything else.

## 5. Rules add flags: `src/rules.ts`
Code, not the AI, decides what needs attention: money, complaints, health or legal topics, urgency, low confidence, links in drafts. Word checks run on the original message too.

## 6. A person decides: `src/web/desk.js`
The reviewer can edit, approve or reject. Approval changes the status only if it's still `awaiting_review`. The database allows that once, so a double click sends once.

## 7. The email goes out: `src/adapters/email/`
- Definitely not sent (for example, wrong password): back to review
- Sent: done
- Can't tell (for example, the connection dropped midway): `send_unknown`, and a person checks

## Questions to practise

**Why not let the AI reply by itself?** A wrong answer about money or health does real harm. The AI saves typing; a person stays responsible.

**What is prompt injection, and how do you handle it?** Text that tries to give the AI orders. The prompt says to ignore it, but the real protection is that the AI has no power: it can only fill five fields.

**Why store jobs in a database?** Jobs held in memory disappear on restart.

**Why retry alerts but not emails?** A repeated alert is a small annoyance. A repeated email reaches a customer.

**Can you promise an email is sent exactly once?** No. The server could stop after the mail provider accepts it but before we record that. We choose to ask a person instead of risking a duplicate.

**Why SQLite?** One server and low volume. With several servers I'd move to PostgreSQL and shared sessions.

**How accurate is the AI?** Answer only from `npm run eval`, and give the sample size. It hasn't been measured yet.

**What bug came up while building it?** The retry wait was counted from before the AI call, so a 30-second timeout used up the 5-second wait and it retried at once. Failing retry tests led to it being spotted; `a slow failure does not use up its own retry wait` now covers it.

**What did AI write?** Claude Code wrote the code from a plan I reviewed. Be ready to explain any file here, and to say what you changed yourself.

## Try these changes yourself
1. Add a `scholarship` category. Which files need to change?
2. Change `MIN_CONFIDENCE` and see which test breaks.
3. Add a "reopen" button for rejected enquiries, with a test.
