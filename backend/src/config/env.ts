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
export const MAX_TTS_TEXT_CHARS = 3000; // Safe ceiling per Cloud TTS synthesis request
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
  twoFactorEncryptionKey: string;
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
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const gcpProjectId = env.GOOGLE_CLOUD_PROJECT || DEFAULT_GCP_PROJECT_ID;
  const geminiApiKey = env.GEMINI_API_KEY || '';
  const useVertexAi = env.GOOGLE_GENAI_USE_VERTEXAI === 'true';
  const nodeEnv = env.NODE_ENV || 'development';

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

  const twoFactorEncryptionKey =
    env.TWO_FACTOR_ENCRYPTION_KEY ||
    env.LOCAL_AUTH_SECRET ||
    `toorex-2fa-dev-${gcpProjectId}`;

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
    twoFactorEncryptionKey,
    appleSignInEnabled: env.APPLE_SIGN_IN_ENABLED === 'true',
    appleServiceId: env.APPLE_SERVICE_ID || '',
    googleSignInEnabled: env.GOOGLE_SIGN_IN_ENABLED === 'true',
    googleOAuthClientId: env.GOOGLE_OAUTH_CLIENT_ID || '',
    resendApiKey: env.RESEND_API_KEY || '',
    emailFrom: env.EMAIL_FROM || 'Toorex <no-reply@toorex.app>',
    privacyPolicyUrl:
      env.PRIVACY_POLICY_URL || 'https://voicescript-ai.example.com/privacy',
    termsOfUseUrl:
      env.TERMS_OF_USE_URL || 'https://voicescript-ai.example.com/terms',
    revenueCatWebhookSecret: env.REVENUECAT_WEBHOOK_SECRET || '',
    adminTestEmails: parseAdminTestEmails(env.ADMIN_TEST_EMAILS),
    costBudget: loadCostBudgetConfig(env),
    maintenanceMode: env.MAINTENANCE_MODE === 'true',
    adminAiAssistantEnabled: env.ADMIN_AI_ASSISTANT_ENABLED !== 'false'
  };
}
