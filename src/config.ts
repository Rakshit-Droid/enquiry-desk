import { randomBytes } from 'node:crypto';
import { z } from 'zod';

// A blank line in .env counts as "not set".
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const schema = z
  .object({
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3400),
    DASHBOARD_PASSWORD: optional(z.string().min(12)),
    WEBHOOK_SECRET: optional(z.string().min(16)),
    GEMINI_API_KEY: optional(z.string()),
    GEMINI_MODEL: z.string().default('gemini-3.8-flash'),
    GEMINI_MIN_INTERVAL_MS: z.coerce.number().int().min(0).default(6000),
    DISCORD_WEBHOOK_URL: optional(z.url({ protocol: /^https$/ })),
    SMTP_URL: optional(z.string().regex(/^smtps?:\/\//)),
    MAIL_FROM: optional(z.string()),
  })
  .refine((c) => !c.SMTP_URL || c.MAIL_FROM, 'MAIL_FROM is required when SMTP_URL is set');

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const c = schema.parse(env);
  return {
    ...c,
    generatedPassword: !c.DASHBOARD_PASSWORD,
    DASHBOARD_PASSWORD: c.DASHBOARD_PASSWORD ?? randomBytes(12).toString('base64url'),
  };
}
