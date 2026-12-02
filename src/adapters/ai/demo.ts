import type { Ai } from '../types.ts';

// Not AI: a keyword stand-in so the project runs without a key. Never use it to claim AI accuracy.
const CANNED: [RegExp, string, string][] = [
  [/refund|money back/i, 'refund', 'Thank you for writing. A team member will check your refund request and reply with the next steps.'],
  [/fee|cost|price|payment/i, 'fees', 'Thank you for asking about fees. A team member will confirm the current details for you.'],
  [/complain|rude|unacceptable/i, 'complaint', 'We are sorry about your experience. A team member will look into this personally.'],
  [/admission|enrol|join|seat/i, 'admission', 'Thank you for your interest in joining. Please tell us which course you want and when you would like to start.'],
  [/course|class|batch|timing|syllabus/i, 'courses', 'Thank you for asking about our classes. Please tell us which subject and batch time suit you.'],
];

export const demoAi = (): Ai => ({
  source: 'demo',
  async analyse(message) {
    const hit = CANNED.find(([pattern]) => pattern.test(message));
    return JSON.stringify({
      category: hit?.[1] ?? 'other',
      urgency: /urgent|immediately|emergency/i.test(message) ? 'high' : 'normal',
      summary: `[Demo] ${message.slice(0, 120)}`,
      reply: hit?.[2] ?? 'Thank you for writing. Could you tell us a little more so we can help?',
      confidence: hit ? 0.9 : 0.3,
    });
  },
});
