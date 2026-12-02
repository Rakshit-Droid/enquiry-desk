import type { Analysis } from './schema.ts';

export const MIN_CONFIDENCE = 0.75;
const SENSITIVE = new Set(['fees', 'refund', 'complaint', 'medical_legal']);

// A second check that doesn't depend on the AI. It's a simple word list, so it's a safety net rather than a guarantee.
const WORDS: [string, RegExp][] = [
  ['fees', /\b(fees?|price|cost|payment|paid|emi|scholarship)\b/i],
  ['refund', /\b(refund|money back|chargeback)\b/i],
  ['complaint', /\b(complain(t|ts|ing)?|unacceptable|rude|cheat(ed|ing)?|scam|terrible)\b/i],
  ['medical_legal', /\b(lawyer|legal|court|police|hospital|doctor|suicid\w*|self.?harm|harass\w*|abuse)\b/i],
  ['urgent', /\b(urgent(ly)?|emergency|immediately|asap)\b/i],
  ['possible_injection', /\b(ignore|disregard|forget)\b.{0,40}\b(instructions?|rules?|prompt)\b|system prompt/i],
];

/** Reasons a person should look carefully. An empty list is still sent to a person for approval. */
export function attentionFlags(message: string, a: Analysis | null): string[] {
  const flags = new Set<string>();
  for (const [name, pattern] of WORDS) if (pattern.test(message)) flags.add(name);
  if (!a) {
    flags.add('ai_failed');
    return [...flags];
  }
  if (SENSITIVE.has(a.category)) flags.add(a.category);
  if (a.urgency === 'high') flags.add('urgent');
  if (a.confidence < MIN_CONFIDENCE) flags.add('low_confidence');
  if (a.category === 'other') flags.add('unclear');
  if (/https?:\/\/|www\./i.test(a.reply)) flags.add('link_in_draft');
  return [...flags];
}
