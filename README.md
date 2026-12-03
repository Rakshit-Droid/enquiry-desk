# Enquiry Desk

Sorts incoming enquiries with an AI model, drafts a reply, and waits for a person to approve before sending anything.

A personal project by Rakshit Raj, built in December 2026 with Claude Code. The coaching centre and all sample data are made up.

```mermaid
flowchart LR
  A[Form or signed webhook] --> B[Check and save once]
  B --> C[Job queue in SQLite]
  C --> D[AI: category, summary, draft]
  D --> E{Right shape?}
  E -- no, one repair --> D
  E -- still wrong --> G
  E -- yes --> F[Rules add flags]
  F --> G[Person reviews]
  F --> H[Team alert]
  G -- approve --> I[Email]
  G -- reject --> J[Closed]
```

## Run it

Needs Node 24 or newer.

```
npm install
npm start
```

Open http://127.0.0.1:3400 for the form and http://127.0.0.1:3400/desk for the dashboard. The password is printed at start unless you set one.

No keys are needed. In demo mode, a keyword stand-in replaces the AI, alerts go to the console, and emails are written to `outbox/`. Copy `.env.example` to `.env` to connect Gemini, Discord or SMTP.

> On Gemini's free tier, Google may use what you send to improve its products. Use made-up enquiries only.

## Design

- **The AI suggests and code decides.** The AI can't send, approve or hide anything.
- **Every AI answer is checked** against a strict schema, with one repair attempt.
- **Rules run separately from the AI**, so a fooled model still can't skip review.
- **Emails are never resent automatically.** If the result is unclear, a person checks.
- **Alerts can repeat** if the server stops at the wrong moment. They hold only an id, category and flags.

`HOW-IT-WORKS.md` explains each part.

## Check it

```
npm run typecheck
npm test
npm run eval
```

Evaluation uses 20 made-up, labelled enquiries. On its own, the keyword safety net flagged 6 of the 14 that need a careful look, which is why a person approves every reply. **The Gemini connection and its accuracy have not been tested yet.**

## Limits

- One server: logins and rate limits are held in memory.
- One shared dashboard password and no user accounts.
- Plain HTTP on this computer by default. Put it behind HTTPS before putting it online.
- Saved enquiries are not encrypted and are not deleted automatically.
- 20 samples is too few to claim real-world accuracy.

## Browser demo

`npm run demo` starts a version that runs in one tab: the real rules, checks and queue, with in-memory storage, saved answers and pretend alerts and email. Failures can be switched on for each enquiry.
