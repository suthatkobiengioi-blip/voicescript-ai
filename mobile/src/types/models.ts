export type PlanTier = 'free' | 'pro' | 'unlimited';
export type OutputLanguage = 'vi' | 'en';
export type UiLanguage = 'vi' | 'en';
export type ContentInputType = 'audio' | 'text' | 'image';
export type WritingStyle =
  | 'natural'
  | 'professional'
  | 'humorous'
  | 'inspiring'
  | 'storytelling'
  | 'soft_sell';
export type VoiceTier = 'standard' | 'pro';
export type VoiceGender = 'female' | 'male';
export type VoiceRegion = 'north' | 'south';

export interface VoicePreference {
  tier: VoiceTier;
  gender: VoiceGender;
  region: VoiceRegion;
}

export type LanguagePreferenceMode = 'system' | UiLanguage;

export type TwoFactorMethod = 'totp' | 'passkey' | 'sms';

export interface TwoFactorSettings {
  enabled: boolean;
  method: TwoFactorMethod;
  updatedAt?: string;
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

export interface LegalLinks {
  privacyPolicyUrl: string;
  termsOfUseUrl: string;
}

export interface SessionResponse {
  token: string;
  user: UserAccount;
  quota: QuotaSnapshot;
  legal: LegalLinks;
}

export interface ApiErrorInfo {
  code: string;
  message: string;
  messageEn?: string;
  retryAfterSeconds?: number;
  details?: Record<string, unknown>;
}
