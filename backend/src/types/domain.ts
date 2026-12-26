export type PlanTier = 'free' | 'pro' | 'unlimited';

export type OutputLanguage = 'vi' | 'en';
export type ContentInputType = 'audio' | 'text' | 'image' | 'video';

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
  disabled?: boolean;
  creditBalance?: number;
  monthlyCreditAllowance?: number;
  planCreditBalance?: number;
  bonusCreditBalance?: number;
  creditMonthKey?: string;
  periodCostCapUsd?: number | null;
  periodSpendUsd?: number;
  emailVerified?: boolean;
  authProvider?: 'email' | 'google' | 'apple' | 'local';
  passwordSalt?: string | null;
  passwordHash?: string | null;
  subscriptionProvider?: 'apple' | 'google' | 'revenuecat' | 'sandbox';
  subscriptionExpiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreditLedgerEntry {
  id: string;
  uid: string;
  delta: number;
  reason: string;
  balanceAfter: number;
  estimatedCostUsd?: number;
  durationMs?: number;
  inputBytes?: number;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface CreditSnapshot {
  balance: number;
  planCredits: number;
  bonusCredits: number;
  monthlyAllowance: number;
  monthlyCreditAllowance: number;
  monthKey: string;
  isUnlimited: boolean;
  periodSpendUsd: number;
  periodCostCapUsd: number | null;
  periodCostUsagePercent: number | null;
  costs: {
    text: number;
    image: number;
    audio: number;
    audioExtended: number;
    video_script: number;
    video_voiceover: number;
    tts_pro: number;
    text_script: number;
    image_script: number;
    audio_script: number;
    tts_studio: number;
    dubbed_video: number;
  };
}

export interface AdminAuditLogRecord {
  id: string;
  adminUid: string;
  adminEmail: string;
  targetUid: string;
  targetEmail: string;
  changes: Record<string, unknown>;
  source?: 'admin_ui' | 'admin_ai_assistant';
  actionId?: string;
  promptSummary?: string;
  createdAt: string;
}

export interface EmailVerificationRecord {
  uid: string;
  email: string;
  codeSalt: string;
  codeHash: string;
  expiresAt: string;
  attempts: number;
  resendAvailableAt: string;
  sendCountWindowStart: string;
  sendCountInWindow: number;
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

export interface AiGenerationResult {
  transcript: string;
  videoScript60s: string;
  socialPost: string;
  modelUsed: string;
  wordCount?: number;
}

export type TwoFactorStatus = 'disabled' | 'pending' | 'enabled';

export interface RecoveryCodeRecord {
  id: string;
  salt: string;
  hash: string;
  usedAt: string | null;
}

export interface UserTwoFactorRecord {
  uid: string;
  email: string;
  status: TwoFactorStatus;
  method: 'totp';
  encryptedSecret: string | null;
  pendingEncryptedSecret?: string | null;
  recoveryCodes: RecoveryCodeRecord[];
  lastUsedTotpStep?: number | null;
  enrolledAt?: string | null;
  updatedAt: string;
}

export interface TwoFactorPublicStatus {
  enabled: boolean;
  status: TwoFactorStatus;
  method: 'totp';
  recoveryCodesRemaining: number;
  enrolledAt: string | null;
  updatedAt: string | null;
  authMode: 'local' | 'firebase';
  appleSignInReady: boolean;
}

export interface VideoUploadLimits {
  plan: PlanTier;
  directUploadEnabled: boolean;
  maxFileBytes: number;
  maxFileMb: number;
  maxDurationSeconds: number;
  legacyMultipartMaxBytes: number;
  allowedMimeTypes: string[];
}

export type VideoJobType = 'script' | 'voiceover';
export type VideoJobStatus = 'queued' | 'processing' | 'completed' | 'failed';
export type VideoJobStage =
  | 'queued'
  | 'validating'
  | 'probing'
  | 'analyzing'
  | 'synthesizing_tts'
  | 'merging_video'
  | 'uploading_output'
  | 'completed'
  | 'failed';

export interface VideoJobRecord {
  id: string;
  uid: string;
  email: string;
  jobType: VideoJobType;
  status: VideoJobStatus;
  stage: VideoJobStage;
  progressPercent: number;
  objectPath: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  durationSeconds?: number;
  outputLanguage: OutputLanguage;
  writingStyle?: WritingStyle;
  scriptId?: string | null;
  voiceText?: string;
  voiceGender?: 'female' | 'male';
  voiceTier?: 'standard' | 'pro';
  voiceRegion?: 'north' | 'south';
  chargedCredits: number;
  chargedCostUsd: number;
  reservedMonthKey?: string | null;
  creditRefunded?: boolean;
  resultScript?: GeneratedScriptItem | null;
  wordCount?: number;
  outputObjectPath?: string | null;
  outputSizeBytes?: number | null;
  encodeMode?: 'stream_copy' | 'reencode' | null;
  ttsVoiceName?: string | null;
  ttsCacheStatus?: 'HIT' | 'MISS' | null;
  errorCode?: string | null;
  errorMessageVi?: string | null;
  errorMessageEn?: string | null;
  createdAt: string;
  startedAt?: string | null;
  updatedAt: string;
  completedAt?: string | null;
}

export type ApiErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'ACCOUNT_DISABLED'
  | 'ACCOUNT_DELETED'
  | 'INVALID_INPUT'
  | 'INVALID_CREDENTIALS'
  | 'EMAIL_ALREADY_EXISTS'
  | 'EMAIL_NOT_VERIFIED'
  | 'EMAIL_OTP_INVALID'
  | 'EMAIL_OTP_EXPIRED'
  | 'EMAIL_OTP_LOCKED'
  | 'EMAIL_OTP_RATE_LIMITED'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'DURATION_EXCEEDED'
  | 'QUOTA_EXCEEDED'
  | 'INSUFFICIENT_CREDITS'
  | 'COST_CAP_EXCEEDED'
  | 'RATE_LIMITED'
  | 'AI_PROCESSING_FAILED'
  | 'JOB_NOT_READY'
  | 'JOB_TIMEOUT'
  | 'STORAGE_UNAVAILABLE'
  | 'TWO_FACTOR_REQUIRED'
  | 'TWO_FACTOR_INVALID_CODE'
  | 'TWO_FACTOR_NOT_ENABLED'
  | 'TWO_FACTOR_ALREADY_ENABLED'
  | 'TWO_FACTOR_SETUP_REQUIRED'
  | 'TWO_FACTOR_RATE_LIMITED'
  | 'APPLE_SIGN_IN_NOT_CONFIGURED'
  | 'GOOGLE_SIGN_IN_NOT_CONFIGURED'
  | 'NOT_FOUND'
  | 'INTERNAL_ERROR';
