import { join } from 'node:path';
import { discordAlerts, demoAlerts } from './adapters/alerts/index.ts';
import { demoAi } from './adapters/ai/demo.ts';
import { geminiAi } from './adapters/ai/gemini.ts';
import { demoEmail, smtpEmail } from './adapters/email/index.ts';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import { createQueue } from './queue.ts';

const root = join(import.meta.dirname, '..');
const c = loadConfig();
const db = openDb(join(root, 'enquiry-desk.db'));
const queue = createQueue(db, {
  ai: c.GEMINI_API_KEY ? geminiAi(c.GEMINI_API_KEY, c.GEMINI_MODEL, c.GEMINI_MIN_INTERVAL_MS) : demoAi(),
  alerts: c.DISCORD_WEBHOOK_URL ? discordAlerts(c.DISCORD_WEBHOOK_URL) : demoAlerts(),
  email: c.SMTP_URL ? smtpEmail(c.SMTP_URL, c.MAIL_FROM!) : demoEmail(join(root, 'outbox')),
});
const app = buildApp(db, {
  password: c.DASHBOARD_PASSWORD,
  webhookSecret: c.WEBHOOK_SECRET,
  modes: {
    ai: c.GEMINI_API_KEY ? c.GEMINI_MODEL : 'demo',
    alerts: c.DISCORD_WEBHOOK_URL ? 'discord' : 'demo',
    email: c.SMTP_URL ? 'smtp' : 'demo',
  },
});

await app.listen({ host: c.HOST, port: c.PORT });
queue.start();
console.log(`Enquiry form: http://${c.HOST}:${c.PORT}/   Dashboard: http://${c.HOST}:${c.PORT}/desk`);
if (c.generatedPassword) console.log(`Dashboard password for this run: ${c.DASHBOARD_PASSWORD}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    await queue.stop();
    db.close();
    process.exit(0);
  });
}
