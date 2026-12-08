import { z } from 'zod';
import { planIdSchema } from './plans.js';

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const passwordSchema = z.string().min(10).max(128);

export const registerInputSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  /** Consentement explicite aux CGU : doit être exactement `true`. */
  acceptTerms: z.literal(true),
});
export type RegisterInput = z.infer<typeof registerInputSchema>;

export const loginInputSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginInputSchema>;

export const deleteAccountInputSchema = z.object({
  password: z.string().min(1).max(128),
});

export const userPublicSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  plan: planIdSchema,
  credits: z.number().int().nonnegative(),
  createdAt: z.string(),
});
export type UserPublic = z.infer<typeof userPublicSchema>;

export const quotaStatusSchema = z.object({
  plan: planIdSchema,
  pagesPerPeriod: z.number().int(),
  pagesUsed: z.number().int(),
  pagesRemaining: z.number().int(),
  credits: z.number().int(),
  periodStart: z.string(),
  periodEnd: z.string(),
});
export type QuotaStatus = z.infer<typeof quotaStatusSchema>;

export const LANGS = ['ja', 'ko', 'zh', 'en', 'fr'] as const;
export const translateInputSchema = z.object({
  sourceLang: z.enum(LANGS),
  targetLang: z.enum(['fr', 'en']),
});
export type TranslateInput = z.infer<typeof translateInputSchema>;

export const aiCostLogSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  provider: z.string().min(1).max(64),
  model: z.string().min(1).max(128),
  inputUnits: z.number().int().nonnegative(),
  outputUnits: z.number().int().nonnegative(),
  /** Coût en micro-euros (1 EUR = 1 000 000). Entier pour éviter les flottants. */
  costMicroEur: z.number().int().nonnegative(),
  createdAt: z.string(),
});
export type AiCostLog = z.infer<typeof aiCostLogSchema>;
