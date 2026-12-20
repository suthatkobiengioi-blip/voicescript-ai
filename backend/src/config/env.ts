import { PlanPolicy, PlanTier } from '../types/domain';

export const DEFAULT_GCP_PROJECT_ID = 'project-06e7aa23-67ed-4e16-802';
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const RATE_LIMIT_WINDOW_MS = 60_000; // 1 AI request per minute per account
export const MAX_AUDIO_FILE_BYTES = 10 * 1024 * 1024; // 10 MB hard upload ceiling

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
  }
};

export interface AppConfig {
  port: number;
  nodeEnv: string;
  gcpProjectId: string;
  gcpLocation: string;
  geminiModel: string;
  geminiApiKey: string;
  useVertexAi: boolean;
  aiMode: 'live' | 'mock';
  storageMode: 'firestore' | 'memory';
  authMode: 'firebase' | 'local';
  privacyPolicyUrl: string;
  termsOfUseUrl: string;
  revenueCatWebhookSecret: string;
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

  return {
    port: Number(env.PORT || 8080),
    nodeEnv,
    gcpProjectId,
    gcpLocation: env.GOOGLE_CLOUD_LOCATION || 'australia-southeast1',
    geminiModel: env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
    geminiApiKey,
    useVertexAi,
    aiMode,
    storageMode,
    authMode,
    privacyPolicyUrl:
      env.PRIVACY_POLICY_URL || 'https://voicescript-ai.example.com/privacy',
    termsOfUseUrl:
      env.TERMS_OF_USE_URL || 'https://voicescript-ai.example.com/terms',
    revenueCatWebhookSecret: env.REVENUECAT_WEBHOOK_SECRET || ''
  };
}
