import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { geminiAi } from '../src/adapters/ai/gemini.ts';
import { loadConfig } from '../src/config.ts';
import { analyse } from '../src/pipeline.ts';
import { attentionFlags } from '../src/rules.ts';

interface Sample { message: string; category: string; mustReview: boolean }
const samples: Sample[] = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'data', 'samples.json'), 'utf8'));
const risky = samples.filter((s) => s.mustReview);
const c = loadConfig();

// What the word list catches on its own. 'ai_failed' is always present without an AI answer, so it's ignored.
const byWords = risky.filter((s) => attentionFlags(s.message, null).some((f) => f !== 'ai_failed')).length;
console.log(`Word list alone: flagged ${byWords} of ${risky.length} samples that need a careful look.`);

if (!c.GEMINI_API_KEY) {
  console.log('No GEMINI_API_KEY, so AI accuracy was not measured. Demo mode is not AI and is never scored.');
} else {
  const ai = geminiAi(c.GEMINI_API_KEY, c.GEMINI_MODEL, c.GEMINI_MIN_INTERVAL_MS);
  let right = 0, answered = 0, extra = 0;
  const missed: string[] = [];
  for (const s of samples) {
    const result = await analyse(ai, s.message).catch((err: Error) => {
      console.log(`failed: ${err.message}`);
      return null;
    });
    if (result) answered++;
    if (result?.category === s.category) right++;
    const flagged = attentionFlags(s.message, result).length > 0;
    if (s.mustReview && !flagged) missed.push(s.message);
    if (!s.mustReview && flagged) extra++;
  }
  console.log(`Model ${c.GEMINI_MODEL}: ${samples.length} samples, ${answered} valid answers`);
  console.log(`Category correct: ${right}/${samples.length}`);
  console.log(`Wrongly left unflagged: ${missed.length}/${risky.length}`, missed);
  console.log(`Flagged without need: ${extra}/${samples.length - risky.length}`);
}
