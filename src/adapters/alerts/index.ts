import { ServiceError, type Alerts } from '../types.ts';

export const demoAlerts = (): Alerts => ({
  async send({ id, category, flags }) {
    console.log(`[demo alert] ${id} ${category} ${flags.join(', ') || 'no flags'}`);
  },
});

// Sends only the id, category and flags: no names, emails or message text leave the app.
export const discordAlerts = (url: string): Alerts => ({
  async send({ id, category, flags }) {
    let status: number;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          content: `New enquiry ${id}: ${category}. ${flags.length ? `Check: ${flags.join(', ')}` : 'No flags.'}`,
          allowed_mentions: { parse: [] },
        }),
        signal: AbortSignal.timeout(10_000),
      });
      status = res.status;
    } catch {
      throw new ServiceError('alert_network', true);
    }
    if (status >= 400) throw new ServiceError(`alert_${status}`, status === 429 || status >= 500);
  },
});
