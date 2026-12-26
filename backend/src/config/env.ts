import { PlanPolicy, PlanTier } from '../types/domain';
import { CostBudgetConfig, loadCostBudgetConfig } from './creditPolicy';

export const DEFAULT_GCP_PROJECT_ID = 'project-06e7aa23-67ed-4e16-802';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash';
export const DEFAULT_GEMINI_TTS_MODEL = 'gemini-2.5-flash-tts';
export const FALLBACK_GEMINI_TTS_MODEL = 'gemini-2.5-flash-lite-preview-tts';
export const RATE_LIMIT_WINDOW_MS = 60_000; // 1 AI request per minute per account
export const MAX_AUDIO_FILE_BYTES = 10 * 1024 * 1024; // 10 MB hard upload ceiling
export const MAX_IMAGE_FILE_BYTES = 5 * 1024 * 1024; // 5 MB hard image upload ceiling
export const MAX_VIDEO_FILE_BYTES = 25 * 1024 * 1024; // 25 MB hard video upload ceiling (safe under Cloud Run 32 MiB)
export const MAX_VIDEO_INLINE_BYTES = 14 * 1024 * 1024; // 14 MB direct inline multimodal ceiling for Vertex AI
export const MAX_TEXT_INPUT_CHARS = 8000;
export const MAX_TTS_TEXT_CHARS = 3000; // Safe ceiling per Cloud TTS single playback request
export const MAX_LONG_VIDEO_TTS_CHARS = 12_000; // Long-video (up to 10-min) chunked voiceover ceiling
export const TTS_RATE_LIMIT_WINDOW_MS = 60_000; // 1-minute sliding window for uncached TTS calls
export const TTS_RATE_LIMIT_MAX_REQUESTS = 10; // Max 10 uncached TTS calls/minute per account
export const TTS_CACHE_MAX_ENTRIES = 60;
export const TTS_CACHE_MAX_BYTES = 20 * 1024 * 1024; // 20 MB bounded in-memory MP3 cache
export const TTS_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp'
]);
export const ALLOWED_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-m4v',
  'video/3gpp',
  'video/mpeg'
]);
export const UNLIMITED_QUOTA_LIMIT = 999_999;
export const UNLIMITED_MAX_DURATION_SECONDS = 600; // 10 minutes for admin/test accounts

export const PLAN_POLICIES: Record<PlanTier, PlanPolicy> = {
  free: {
    tier: 'free',
    monthlyLimit: 2,
    maxDurationSeconds: 120, // 2 minutes max
    recommendedDurationLabel: {
      vi: 'Tối đa 2 phút/bản',
      en: 'Up to 2 mins/recording'
    },
    priceAudMonthly: 0,
    fairUsePolicyNote: {
      vi: 'Gói Miễn phí bao gồm 2 bản ghi/tháng (tối đa 2 phút mỗi bản).',
      en: 'Free plan includes 2 recordings/month (up to 2 minutes each).'
    }
  },
  pro: {
    tier: 'pro',
    monthlyLimit: 100,
    maxDurationSeconds: 300, // 5 minutes hard ceiling (3–5 mins Fair Use Policy)
    recommendedDurationLabel: {
      vi: '3–5 phút/bản (tối đa 5 phút)',
      en: '3–5 mins/recording (max 5 mins)'
    },
    priceAudMonthly: 9.99,
    fairUsePolicyNote: {
      vi: 'Chính sách Sử dụng Hợp lý (Fair Use Policy): Tối đa 100 bản ghi/tháng, mỗi bản 3–5 phút (giới hạn cứng 5 phút), tối đa 1 yêu cầu AI/phút.',
      en: 'Fair Use Policy: Up to 100 recordings/month, 3–5 minutes each (5-minute hard cap), max 1 AI request per minute.'
    }
  },
  unlimited: {
    tier: 'unlimited',
    monthlyLimit: UNLIMITED_QUOTA_LIMIT,
    maxDurationSeconds: UNLIMITED_MAX_DURATION_SECONDS,
    recommendedDurationLabel: {
      vi: 'Tối đa 10 phút/bản (Không giới hạn lượt)',
      en: 'Up to 10 mins/recording (Unlimited)'
    },
    priceAudMonthly: 0,
    fairUsePolicyNote: {
      vi: 'Tài khoản Admin/Test — không giới hạn số bản ghi hàng tháng và bỏ qua giới hạn tốc độ 1 yêu cầu/phút.',
      en: 'Admin/Test account — unlimited monthly recordings with rate limit bypassed.'
    }
  }
};

export function parseAdminTestEmails(raw?: string): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((item) => item.trim().toLowerCase())
        .filter((item) => item.length > 0)
    )
  );
}

export function isAdminTestEmail(
  email: string | undefined,
  adminTestEmails: readonly string[]
): boolean {
  if (!email || adminTestEmails.length === 0) return false;
  const normalized = email.trim().toLowerCase();
  return adminTestEmails.includes(normalized);
}

export interface AppConfig {
  port: number;
  nodeEnv: string;
  gcpProjectId: string;
  gcpLocation: string;
  geminiModel: string;
  geminiTtsModel: string;
  geminiApiKey: string;
  useVertexAi: boolean;
  aiMode: 'live' | 'mock';
  storageMode: 'firestore' | 'memory';
  authMode: 'firebase' | 'local';
  localAuthSecret?: string;
  twoFactorEncryptionKey: string;
  twoFactorPreviousEncryptionKey?: string;
  appleSignInEnabled: boolean;
  appleServiceId: string;
  googleSignInEnabled: boolean;
  googleOAuthClientId: string;
  resendApiKey: string;
  emailFrom: string;
  privacyPolicyUrl: string;
  termsOfUseUrl: string;
  revenueCatWebhookSecret: string;
  adminTestEmails: string[];
  costBudget?: CostBudgetConfig;
  maintenanceMode?: boolean;
  adminAiAssistantEnabled?: boolean;
  videoTempBucket?: string;
}

export const VIDEO_DIRECT_MAX_BYTES_BY_PLAN: Readonly<Record<PlanTier, number>> = {
  free: 50 * 1024 * 1024, // 50 MB for Free (up to 2 mins)
  pro: 250 * 1024 * 1024, // 250 MB for Pro (up to 5 mins)
  unlimited: 500 * 1024 * 1024 // 500 MB for Unlimited / Admin (up to 10 mins)
};

export function getPlanVideoUploadLimits(
  plan: PlanTier,
  directUploadEnabled: boolean
): {
  plan: PlanTier;
  directUploadEnabled: boolean;
  maxFileBytes: number;
  maxFileMb: number;
  maxDurationSeconds: number;
  legacyMultipartMaxBytes: number;
  allowedMimeTypes: string[];
} {
  const maxFileBytes = directUploadEnabled
    ? VIDEO_DIRECT_MAX_BYTES_BY_PLAN[plan]
    : MAX_VIDEO_FILE_BYTES;
  const maxDurationSeconds = PLAN_POLICIES[plan].maxDurationSeconds;
  return {
    plan,
    directUploadEnabled,
    maxFileBytes,
    maxFileMb: Math.round(maxFileBytes / (1024 * 1024)),
    maxDurationSeconds,
    legacyMultipartMaxBytes: MAX_VIDEO_FILE_BYTES,
    allowedMimeTypes: Array.from(ALLOWED_VIDEO_MIME_TYPES)
  };
}

const MIN_PRODUCTION_SECRET_LENGTH = 16;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const gcpProjectId = env.GOOGLE_CLOUD_PROJECT || DEFAULT_GCP_PROJECT_ID;
  const geminiApiKey = env.GEMINI_API_KEY || '';
  const useVertexAi = env.GOOGLE_GENAI_USE_VERTEXAI === 'true';
  const nodeEnv = env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';

  const aiMode: 'live' | 'mock' =
    env.AI_MODE === 'mock'
      ? 'mock'
      : env.AI_MODE === 'live'
        ? 'live'
        : geminiApiKey || useVertexAi
          ? 'live'
          : 'mock';

  const storageMode: 'firestore' | 'memory' =
    env.STORAGE_MODE === 'firestore' ? 'firestore' : 'memory';

  const authMode: 'firebase' | 'local' =
    env.AUTH_MODE === 'firebase' ? 'firebase' : 'local';

  const rawLocalAuthSecret = env.LOCAL_AUTH_SECRET?.trim() || '';
  const rawTwoFactorKey = env.TWO_FACTOR_ENCRYPTION_KEY?.trim() || '';
  const rawPreviousTwoFactorKey =
    env.TWO_FACTOR_PREVIOUS_ENCRYPTION_KEY?.trim() || '';

  if (isProduction) {
    if (authMode === 'local') {
      if (
        rawLocalAuthSecret.length < MIN_PRODUCTION_SECRET_LENGTH ||
        rawLocalAuthSecret.startsWith('voicescript-local-')
      ) {
        throw new Error(
          'LOCAL_AUTH_SECRET is required in production (min 16 chars, no dev fallback) when AUTH_MODE=local. Mount it via GCP Secret Manager.'
        );
      }
    }
    if (
      rawTwoFactorKey.length < MIN_PRODUCTION_SECRET_LENGTH ||
      rawTwoFactorKey.startsWith('toorex-2fa-dev-')
    ) {
      throw new Error(
        'TWO_FACTOR_ENCRYPTION_KEY is required in production (min 16 chars, no dev fallback). Mount it via GCP Secret Manager.'
      );
    }
  }

  const localAuthSecret =
    rawLocalAuthSecret || `voicescript-local-${gcpProjectId}`;

  const twoFactorEncryptionKey =
    rawTwoFactorKey ||
    rawLocalAuthSecret ||
    `toorex-2fa-dev-${gcpProjectId}`;

  const twoFactorPreviousEncryptionKey =
    rawPreviousTwoFactorKey && rawPreviousTwoFactorKey !== twoFactorEncryptionKey
      ? rawPreviousTwoFactorKey
      : undefined;

  return {
    port: Number(env.PORT || 8080),
    nodeEnv,
    gcpProjectId,
    gcpLocation: env.GOOGLE_CLOUD_LOCATION || 'global',
    geminiModel: env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
    geminiTtsModel: env.GEMINI_TTS_MODEL || DEFAULT_GEMINI_TTS_MODEL,
    geminiApiKey,
    useVertexAi,
    aiMode,
    storageMode,
    authMode,
    localAuthSecret,
    twoFactorEncryptionKey,
    twoFactorPreviousEncryptionKey,
    appleSignInEnabled: env.APPLE_SIGN_IN_ENABLED === 'true',
    appleServiceId: env.APPLE_SERVICE_ID || '',
    googleSignInEnabled: env.GOOGLE_SIGN_IN_ENABLED === 'true',
    googleOAuthClientId: env.GOOGLE_OAUTH_CLIENT_ID || '',
    resendApiKey: env.RESEND_API_KEY || '',
    emailFrom: env.EMAIL_FROM || 'Toorex <no-reply@toorex.app>',
    privacyPolicyUrl:
      env.PRIVACY_POLICY_URL || 'https://toorex.com.au/privacy',
    termsOfUseUrl:
      env.TERMS_OF_USE_URL || 'https://toorex.com.au/terms',
    revenueCatWebhookSecret: env.REVENUECAT_WEBHOOK_SECRET || '',
    adminTestEmails: parseAdminTestEmails(env.ADMIN_TEST_EMAILS),
    costBudget: loadCostBudgetConfig(env),
    maintenanceMode: env.MAINTENANCE_MODE === 'true',
    adminAiAssistantEnabled: env.ADMIN_AI_ASSISTANT_ENABLED !== 'false',
    videoTempBucket: env.VIDEO_TEMP_BUCKET?.trim() || ''
  };
}
