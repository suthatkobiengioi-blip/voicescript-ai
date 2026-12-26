export type PlanTier = 'free' | 'pro' | 'unlimited';
export type OutputLanguage = 'vi' | 'en';
export type UiLanguage = 'vi' | 'en';
export type ContentInputType = 'audio' | 'text' | 'image' | 'video';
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

export type TwoFactorStatusState = 'disabled' | 'pending' | 'enabled';

export interface TwoFactorSettings {
  enabled: boolean;
  method: TwoFactorMethod;
  updatedAt?: string;
}

export interface TwoFactorAccountStatus {
  enabled: boolean;
  status: TwoFactorStatusState;
  method: 'totp';
  recoveryCodesRemaining: number;
  enrolledAt: string | null;
  updatedAt: string | null;
  authMode: 'local' | 'firebase';
  appleSignInReady: boolean;
}

export interface TotpSetupResponse {
  otpauthUri: string;
  manualKey: string;
  formattedManualKey: string;
  issuer: string;
  accountName: string;
  status: TwoFactorAccountStatus;
}

export interface TotpVerifyEnrollResponse {
  enabled: boolean;
  recoveryCodes: string[];
  status: TwoFactorAccountStatus;
}

export interface TwoFactorChallengeResponse {
  verified: boolean;
  methodUsed: 'totp' | 'recovery_code';
  recoveryCodesRemaining: number;
  verifiedAt: string;
  status: TwoFactorAccountStatus;
}

export interface TwoFactorDisableResponse {
  disabled: boolean;
  status: TwoFactorAccountStatus;
}

export interface CreditCostTable {
  text: number;
  image: number;
  audio: number;
  audioExtended: number;
  video_script: number;
  video_voiceover: number;
  tts_pro: number;
  text_script?: number;
  image_script?: number;
  audio_script?: number;
  tts_studio?: number;
  dubbed_video?: number;
}

export interface CreditSnapshot {
  balance: number;
  planCredits: number;
  bonusCredits: number;
  monthlyAllowance: number;
  monthlyCreditAllowance?: number;
  monthKey: string;
  isUnlimited: boolean;
  periodSpendUsd?: number;
  periodCostCapUsd?: number | null;
  periodCostUsagePercent?: number | null;
  costs: CreditCostTable;
}

export interface CreditLedgerEntry {
  id: string;
  uid: string;
  delta: number;
  reason: string;
  balanceAfter: number;
  estimatedCostUsd?: number;
  createdAt: string;
}

export interface CreditLedgerResponse {
  credits: CreditSnapshot;
  items: CreditLedgerEntry[];
  count: number;
}

export interface UserAccount {
  uid: string;
  email: string;
  displayName: string;
  plan: PlanTier;
  creditBalance?: number;
  monthlyCreditAllowance?: number;
  planCreditBalance?: number;
  bonusCreditBalance?: number;
  periodCostCapUsd?: number | null;
  periodSpendUsd?: number;
  emailVerified?: boolean;
  authProvider?: 'email' | 'google' | 'apple' | 'local';
  subscriptionProvider?: 'apple' | 'google' | 'revenuecat' | 'sandbox';
  subscriptionExpiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EmailVerificationChallenge {
  email: string;
  maskedEmail: string;
  resendAfterSeconds: number;
  ttlSeconds: number;
  deliveryMode: 'email' | 'sandbox';
  sandboxOtpCode?: string;
}

export type EmailRegisterResponse = {
  verificationRequired: true;
} & EmailVerificationChallenge;

export type EmailLoginResponse =
  | ({ verificationRequired: true } & EmailVerificationChallenge)
  | ({ verificationRequired: false } & SessionResponse);

export type EmailVerifyOtpResponse = {
  verified: boolean;
} & SessionResponse;

export type EmailResendOtpResponse = {
  sent: boolean;
} & EmailVerificationChallenge;

export interface QuotaSnapshot {
  plan: PlanTier;
  isUnlimited?: boolean;
  monthKey: string;
  used: number;
  limit: number;
  remaining: number;
  creditBalance?: number;
  creditMonthlyAllowance?: number;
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
  videoDurationSeconds?: number;
  wordCount?: number;
  transcript: string;
  videoScript60s: string;
  socialPost: string;
  modelUsed: string;
  createdAt: string;
}

export interface LegalLinks {
  privacyPolicyUrl: string;
  termsOfUseUrl: string;
  supportUrl?: string;
}

export interface SessionResponse {
  token: string;
  user: UserAccount;
  quota: QuotaSnapshot;
  credits?: CreditSnapshot;
  twoFactor?: TwoFactorAccountStatus;
  requiresTwoFactor?: boolean;
  legal: LegalLinks;
}

export interface ApiErrorInfo {
  code: string;
  message: string;
  messageEn?: string;
  retryAfterSeconds?: number;
  details?: Record<string, unknown>;
}
