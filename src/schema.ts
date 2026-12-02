import { z } from 'zod';

export const newEnquiry = z.strictObject({
  name: z.string().trim().min(1).max(100),
  email: z.email().max(200),
  message: z.string().trim().min(5).max(4000),
});
export type NewEnquiry = z.infer<typeof newEnquiry>;

export const categories = ['admission', 'courses', 'fees', 'refund', 'complaint', 'medical_legal', 'other'] as const;

// The exact shape the AI must return. Anything else is refused.
export const analysis = z.strictObject({
  category: z.enum(categories),
  urgency: z.enum(['low', 'normal', 'high']),
  summary: z.string().min(1).max(300),
  reply: z.string().min(1).max(3000),
  confidence: z.number().min(0).max(1),
});
export type Analysis = z.infer<typeof analysis>;

export const replyBody = z.strictObject({ reply: z.string().trim().min(1).max(5000) });
