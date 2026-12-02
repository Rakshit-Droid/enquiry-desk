import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Db, Status } from './db.ts';
import { newEnquiry, replyBody } from './schema.ts';

const WEB = join(import.meta.dirname, '..', 'src', 'web');
const SESSION_MS = 8 * 60 * 60 * 1000;
const WEBHOOK_WINDOW_MS = 5 * 60 * 1000;

const digest = (s: string) => createHash('sha256').update(s).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export const signWebhook = (secret: string, timestamp: string, key: string, body: string) =>
  createHmac('sha256', secret).update(`${timestamp}.${key}.${body}`).digest('hex');

/** Counts requests per address in fixed windows. Held in memory, so it suits one server. */
function limiter(max: number, windowMs: number) {
  const seen = new Map<string, { count: number; until: number }>();
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const now = Date.now();
    if (seen.size > 10_000) for (const [k, v] of seen) if (v.until < now) seen.delete(k);
    let entry = seen.get(req.ip);
    if (!entry || entry.until < now) seen.set(req.ip, (entry = { count: 0, until: now + windowMs }));
    if (++entry.count > max) return reply.code(429).send({ error: 'Too many requests. Please wait a moment.' });
  };
}

export interface AppOptions { password: string; webhookSecret?: string; modes: Record<string, string> }

export function buildApp(db: Db, opts: AppOptions) {
  const app = Fastify({ bodyLimit: 32 * 1024 });
  const sessions = new Map<string, number>();

  // Keep the raw text as well, because a webhook signature covers the exact bytes.
  app.decorateRequest('rawText', '');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as FastifyRequest & { rawText: string }).rawText = body as string;
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(Object.assign(new Error('Invalid JSON'), { statusCode: 400 }));
    }
  });

  app.addHook('onSend', async (_req, reply) => {
    reply.headers({
      'content-security-policy': "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    });
  });

  // A browser always sends Origin on these requests, so another site can't use your login.
  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    if (req.method !== 'POST' || !origin) return;
    if (!URL.canParse(origin) || new URL(origin).host !== req.headers.host) {
      return reply.code(403).send({ error: 'Wrong origin.' });
    }
  });

  app.setErrorHandler((err, _req, reply) => {
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) console.error('request failed');
    reply.code(status).send({ error: status < 500 ? (err as Error).message : 'Something went wrong.' });
  });

  for (const [url, file, type] of [
    ['/', 'form.html', 'text/html'], ['/desk', 'desk.html', 'text/html'], ['/style.css', 'style.css', 'text/css'],
    ['/form.js', 'form.js', 'text/javascript'], ['/desk.js', 'desk.js', 'text/javascript'],
  ] as const) {
    const body = readFileSync(join(WEB, file), 'utf8');
    app.get(url, (_req, reply) => reply.type(`${type}; charset=utf-8`).send(body));
  }

  function intake(key: unknown, body: unknown, reply: FastifyReply) {
    const k = z.string().min(8).max(100).safeParse(key);
    if (!k.success) return reply.code(400).send({ error: 'An Idempotency-Key header is required.' });
    const e = newEnquiry.safeParse(body);
    if (!e.success) return reply.code(400).send({ error: 'Please check your name, email and message.' });
    const result = db.createEnquiry(k.data, e.data);
    if (result.outcome === 'conflict') return reply.code(409).send({ error: 'That key was used for a different enquiry.' });
    return reply.code(result.outcome === 'created' ? 201 : 200).send({ id: result.id });
  }

  app.post('/api/enquiries', { onRequest: limiter(10, 60_000) }, (req, reply) =>
    intake(req.headers['idempotency-key'], req.body, reply));

  app.post('/api/webhook', { onRequest: limiter(60, 60_000) }, (req, reply) => {
    if (!opts.webhookSecret) return reply.code(503).send({ error: 'Webhook is off.' });
    const header = (name: string) => String(req.headers[name] ?? '');
    const [timestamp, key] = [header('x-timestamp'), header('idempotency-key')];
    const expected = signWebhook(opts.webhookSecret, timestamp, key, (req as FastifyRequest & { rawText: string }).rawText);
    const fresh = /^\d+$/.test(timestamp) && Math.abs(Date.now() - Number(timestamp)) < WEBHOOK_WINDOW_MS;
    if (!fresh || !same(header('x-signature'), expected)) return reply.code(401).send({ error: 'Bad signature.' });
    return intake(key, req.body, reply);
  });

  app.post('/api/login', { onRequest: limiter(5, 60_000) }, (req, reply) => {
    const body = z.object({ password: z.string().max(200) }).safeParse(req.body);
    if (!body.success || !same(body.data.password, opts.password)) return reply.code(401).send({ error: 'Wrong password.' });
    const now = Date.now();
    for (const [t, until] of sessions) if (until < now) sessions.delete(t);
    const token = randomBytes(32).toString('base64url');
    sessions.set(token, now + SESSION_MS);
    const secure = req.protocol === 'https' ? '; Secure' : '';
    reply.header('set-cookie', `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure}`);
    return { ok: true };
  });

  const token = (req: FastifyRequest) => /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';

  app.register(async (desk) => {
    desk.addHook('onRequest', async (req, reply) => {
      if ((sessions.get(token(req)) ?? 0) < Date.now()) return reply.code(401).send({ error: 'Please sign in.' });
    });

    desk.post('/logout', async (req) => {
      sessions.delete(token(req));
      return { ok: true };
    });

    desk.get('/enquiries', async () => ({
      modes: opts.modes,
      enquiries: db.list().map(({ id, name, status, category, urgency, summary, flags, created_at }) =>
        ({ id, name, status, category, urgency, summary, flags: JSON.parse(flags), created_at })),
    }));

    desk.get<{ Params: { id: string } }>('/enquiries/:id', async (req, reply) => {
      const e = db.get(req.params.id);
      if (!e) return reply.code(404).send({ error: 'Not found.' });
      const { id, name, email, message, status, category, urgency, summary, draft, confidence, ai_source, final_reply, created_at } = e;
      return { id, name, email, message, status, category, urgency, summary, draft, confidence, ai_source, final_reply, created_at,
        flags: JSON.parse(e.flags), events: db.events(e.id) };
    });

    const changed = (ok: boolean, reply: FastifyReply) =>
      ok ? { ok: true } : reply.code(409).send({ error: 'This enquiry has already changed. Reload to see it.' });

    desk.post<{ Params: { id: string } }>('/enquiries/:id/approve', async (req, reply) => {
      const body = replyBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: 'Write a reply first.' });
      return changed(db.approve(req.params.id, body.data.reply), reply);
    });

    const moves: [string, Status, Status, string][] = [
      ['reject', 'awaiting_review', 'rejected', 'rejected'],
      ['mark-sent', 'send_unknown', 'sent', 'marked_sent'],
      ['mark-unsent', 'send_unknown', 'awaiting_review', 'marked_not_sent'],
    ];
    for (const [path, from, to, event] of moves) {
      desk.post<{ Params: { id: string } }>(`/enquiries/:id/${path}`, async (req, reply) =>
        changed(db.transition(req.params.id, from, to, event), reply));
    }
  }, { prefix: '/api/desk' });

  return app;
}
