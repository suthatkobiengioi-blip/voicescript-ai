export type PlanTier = 'free' | 'pro' | 'unlimited';

export type OutputLanguage = 'vi' | 'en';
export type ContentInputType = 'audio' | 'text' | 'image';

export const WRITING_STYLES = [
  'natural',
  'professional',
  'humorous',
  'inspiring',
  'storytelling',
  'soft_sell'
] as const;

export type WritingStyle = (typeof WRITING_STYLES)[number];
export const DEFAULT_WRITING_STYLE: WritingStyle = 'natural';

export interface PlanPolicy {
  tier: PlanTier;
  monthlyLimit: number;
  maxDurationSeconds: number;
  recommendedDurationLabel: {
    vi: string;
    en: string;
  };
  priceAudMonthly: number;
  fairUsePolicyNote: {
    vi: string;
    en: string;
  };
}

export interface UserAccount {
  uid: string;
  email: string;
  displayName: string;
  plan: PlanTier;
  subscriptionProvider?: 'apple' | 'google' | 'revenuecat' | 'sandbox';
  subscriptionExpiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MonthlyQuotaRecord {
  uid: string;
  monthKey: string; // YYYY-MM
  usedCount: number;
  updatedAt: string;
}

export interface QuotaSnapshot {
  plan: PlanTier;
  isUnlimited?: boolean;
  monthKey: string;
  used: number;
  limit: number;
  remaining: number;
  maxDurationSeconds: number;
  rateLimitWindowSeconds: number;
  isExhausted: boolean;
  fairUsePolicyNote: {
    vi: string;
    en: string;
  };
}

export interface GeneratedScriptItem {
  id: string;
  uid: string;
  inputType?: ContentInputType;
  outputLanguage: OutputLanguage;
  writingStyle?: WritingStyle;
  durationSeconds: number;
  transcript: string;
  videoScript60s: string;
  socialPost: string;
  modelUsed: string;
  createdAt: string;
}

export interface AiGenerationResult {
  transcript: string;
  videoScript60s: string;
  socialPost: string;
  modelUsed: string;
}

export type ApiErrorCode =
  | 'UNAUTHORIZED'
  | 'ACCOUNT_DELETED'
  | 'INVALID_INPUT'
  | 'FILE_TOO_LARGE'
  | 'DURATION_EXCEEDED'
  | 'QUOTA_EXCEEDED'
  | 'RATE_LIMITED'
  | 'AI_PROCESSING_FAILED'
  | 'NOT_FOUND'
  | 'INTERNAL_ERROR';
