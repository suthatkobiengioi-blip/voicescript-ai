import { PlanTier } from '../types/domain';

export const CREDIT_ACTIONS = [
  'text_script',
  'image_script',
  'audio_script',
  'video_script',
  'tts_studio',
  'dubbed_video'
] as const;

export type CreditAction = (typeof CREDIT_ACTIONS)[number];

export type CreditLedgerReason =
  | 'text_script'
  | 'image_script'
  | 'audio_script'
  | 'video_script'
  | 'tts_studio'
  | 'dubbed_video'
  | 'admin_adjust'
  | 'monthly_reset'
  | 'refund_ai_error';

export const AUDIO_STANDARD_MAX_DURATION_SECONDS = 120;
export const AUDIO_STANDARD_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Centralized Credit Wallet pricing table calibrated to real API & infra cost
 * (1 credit ≈ 1 standard API/compute unit):
 * - Text -> Script (/api/content/process): 1 credit
 * - Image -> Script (/api/content/process): 2 credits
 * - Audio -> Script (/api/voice/process): 2 credits (<= 2m & <= 5 MB) or 3 credits (> 2m or > 5 MB, <= 10 MB)
 * - Video -> Script (/api/video/process): 5 credits
 * - New Studio AI TTS (cache MISS): 1 credit (cache HIT = 0 credit)
 * - Dubbed Voiceover MP4 (/api/video/render-with-voiceover): 5 credits (ffmpeg encode + TTS)
 */
export const CREDIT_COSTS: Readonly<Record<CreditAction, number>> = {
  text_script: 1,
  image_script: 2,
  audio_script: 2,
  video_script: 5,
  tts_studio: 1,
  dubbed_video: 5
};

export const AUDIO_EXTENDED_CREDIT_COST = 3;

export const DEFAULT_PRO_SUBSCRIPTION_PRICE_AUD = 9.99;
export const DEFAULT_PRO_HARD_COST_CAP_RATIO = 0.35;
export const DEFAULT_AUD_TO_USD_RATE = 0.65;

export interface CostBudgetConfig {
  proSubscriptionPriceAud: number;
  proHardCostCapRatio: number;
  audToUsdRate: number;
  proHardCostCapAud: number;
  proHardCostCapUsd: number;
}

export function roundUsd(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 10000) / 10000;
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Loads PRO cycle Hard Cost Cap budget parameters (all overridable via env):
 * - PRO_SUBSCRIPTION_PRICE_AUD (default 9.99)
 * - PRO_HARD_COST_CAP_RATIO (default 0.35 -> ~$3.50 AUD/month)
 * - AUD_TO_USD_RATE (default 0.65 -> ~$2.27 USD/month)
 * - Optional direct override: PRO_HARD_COST_CAP_USD
 */
export function loadCostBudgetConfig(
  env: NodeJS.ProcessEnv = process.env
): CostBudgetConfig {
  const proSubscriptionPriceAud = parsePositiveNumber(
    env.PRO_SUBSCRIPTION_PRICE_AUD,
    DEFAULT_PRO_SUBSCRIPTION_PRICE_AUD
  );
  const proHardCostCapRatio = parsePositiveNumber(
    env.PRO_HARD_COST_CAP_RATIO,
    DEFAULT_PRO_HARD_COST_CAP_RATIO
  );
  const audToUsdRate = parsePositiveNumber(
    env.AUD_TO_USD_RATE,
    DEFAULT_AUD_TO_USD_RATE
  );

  const proHardCostCapAud =
    Math.round(proSubscriptionPriceAud * proHardCostCapRatio * 100) / 100;

  const explicitUsdCap =
    env.PRO_HARD_COST_CAP_USD !== undefined &&
    env.PRO_HARD_COST_CAP_USD.trim() !== ''
      ? Number(env.PRO_HARD_COST_CAP_USD)
      : NaN;

  const computedUsdCap =
    Math.round(
      proSubscriptionPriceAud * proHardCostCapRatio * audToUsdRate * 100
    ) / 100;

  const proHardCostCapUsd =
    Number.isFinite(explicitUsdCap) && explicitUsdCap > 0
      ? roundUsd(explicitUsdCap)
      : computedUsdCap;

  return {
    proSubscriptionPriceAud,
    proHardCostCapRatio,
    audToUsdRate,
    proHardCostCapAud,
    proHardCostCapUsd
  };
}

export function getDefaultPeriodCostCapUsd(
  plan: PlanTier,
  budget?: CostBudgetConfig
): number | null {
  if (plan === 'pro') {
    return (budget ?? loadCostBudgetConfig()).proHardCostCapUsd;
  }
  return null;
}

/**
 * Conservative per-task infrastructure & AI cost estimates (USD) used for
 * real-time PRO Hard Cost Cap enforcement and billing telemetry.
 * Note: Studio TTS cache HIT = $0.00 (never calls chargeCredits).
 */
export const ESTIMATED_COST_USD: Readonly<Record<CreditAction, number>> = {
  text_script: 0.001,
  image_script: 0.002,
  audio_script: 0.004,
  video_script: 0.015,
  tts_studio: 0.004,
  dubbed_video: 0.015
};

export const AUDIO_EXTENDED_ESTIMATED_COST_USD = 0.006;

export const UNLIMITED_CREDIT_SENTINEL = 999_999;

/**
 * Default monthly credit allowances per plan tier:
 * - FREE: 15 credits/month
 * - PRO: 250 credits/month (separate from top-up / bonus credits)
 * - UNLIMITED / ADMIN_TEST_EMAILS: exempt from deduction (∞), still logs cost-telemetry
 */
export const MONTHLY_CREDIT_ALLOWANCE: Readonly<Record<PlanTier, number>> = {
  free: 15,
  pro: 250,
  unlimited: UNLIMITED_CREDIT_SENTINEL
};

export const CREDIT_ACTION_LABELS: Readonly<
  Record<CreditAction, { vi: string; en: string }>
> = {
  text_script: { vi: 'Văn bản → Kịch bản', en: 'Text → Script' },
  image_script: { vi: 'Hình ảnh → Kịch bản', en: 'Image → Script' },
  audio_script: { vi: 'Ghi âm → Kịch bản', en: 'Audio → Script' },
  video_script: { vi: 'Video → Kịch bản', en: 'Video → Script' },
  tts_studio: { vi: 'Giọng đọc AI Studio (mới)', en: 'New Studio AI Voice' },
  dubbed_video: { vi: 'Tạo Video lồng tiếng AI', en: 'Dubbed AI Voiceover Video' }
};

export function calculateAudioCreditCost(params?: {
  durationSeconds?: number;
  inputBytes?: number;
}): number {
  const duration = Number(params?.durationSeconds ?? 0);
  const bytes = Number(params?.inputBytes ?? 0);
  if (
    duration > AUDIO_STANDARD_MAX_DURATION_SECONDS ||
    bytes > AUDIO_STANDARD_MAX_BYTES
  ) {
    return AUDIO_EXTENDED_CREDIT_COST;
  }
  return CREDIT_COSTS.audio_script;
}

export function getCreditCost(
  action: CreditAction,
  params?: { durationSeconds?: number; inputBytes?: number }
): number {
  if (action === 'audio_script') {
    return calculateAudioCreditCost(params);
  }
  return CREDIT_COSTS[action];
}

export function estimateActionCostUsd(
  action: CreditAction,
  creditsCharged?: number
): number {
  if (action === 'audio_script' && creditsCharged === AUDIO_EXTENDED_CREDIT_COST) {
    return AUDIO_EXTENDED_ESTIMATED_COST_USD;
  }
  return ESTIMATED_COST_USD[action];
}

export function getDefaultMonthlyCredits(plan: PlanTier): number {
  return MONTHLY_CREDIT_ALLOWANCE[plan] ?? MONTHLY_CREDIT_ALLOWANCE.free;
}

/**
 * UI-friendly cost map including both standardized keys and legacy aliases for clients.
 */
export function buildCreditCostsSummary() {
  return {
    text: CREDIT_COSTS.text_script,
    image: CREDIT_COSTS.image_script,
    audio: CREDIT_COSTS.audio_script,
    audioExtended: AUDIO_EXTENDED_CREDIT_COST,
    video_script: CREDIT_COSTS.video_script,
    video_voiceover: CREDIT_COSTS.dubbed_video,
    tts_pro: CREDIT_COSTS.tts_studio,
    text_script: CREDIT_COSTS.text_script,
    image_script: CREDIT_COSTS.image_script,
    audio_script: CREDIT_COSTS.audio_script,
    tts_studio: CREDIT_COSTS.tts_studio,
    dubbed_video: CREDIT_COSTS.dubbed_video
  };
}
