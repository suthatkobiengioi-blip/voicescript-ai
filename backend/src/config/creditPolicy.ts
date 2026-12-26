import { PlanTier } from '../types/domain';

export const CREDIT_ACTIONS = [
  'text',
  'image',
  'audio',
  'video_script',
  'video_voiceover',
  'tts_pro'
] as const;

export type CreditAction = (typeof CREDIT_ACTIONS)[number];

/**
 * Centralized Credit Wallet pricing table (CapCut-style):
 * - Text script: 1 credit
 * - Image OCR script: 2 credits
 * - Audio voice-to-script: 2 credits
 * - Video duration-matched script: 5 credits
 * - Dubbed MP4 video voiceover render: 3 credits
 * - Pro AI TTS new synthesis (cache MISS): 1 credit (cache HIT is 0 / free)
 */
export const CREDIT_COSTS: Readonly<Record<CreditAction, number>> = {
  text: 1,
  image: 2,
  audio: 2,
  video_script: 5,
  video_voiceover: 3,
  tts_pro: 1
};

export const UNLIMITED_CREDIT_SENTINEL = 999_999;

/**
 * Default monthly credit grants per plan tier.
 * UNLIMITED / ADMIN_TEST_EMAILS accounts are exempt from credit deduction.
 */
export const MONTHLY_CREDIT_ALLOWANCE: Readonly<Record<PlanTier, number>> = {
  free: 10,
  pro: 150,
  unlimited: UNLIMITED_CREDIT_SENTINEL
};

export const CREDIT_ACTION_LABELS: Readonly<
  Record<CreditAction, { vi: string; en: string }>
> = {
  text: { vi: 'Tạo kịch bản từ Văn bản', en: 'Text Script Generation' },
  image: { vi: 'Tạo kịch bản từ Hình ảnh', en: 'Image OCR Script Generation' },
  audio: { vi: 'Tạo kịch bản từ Ghi âm', en: 'Audio Script Generation' },
  video_script: { vi: 'Tạo kịch bản từ Video', en: 'Video Script Generation' },
  video_voiceover: {
    vi: 'Tạo Video lồng tiếng AI',
    en: 'AI Voiceover Video Render'
  },
  tts_pro: { vi: 'Giọng đọc AI Pro (tạo mới)', en: 'Pro AI Voice Synthesis' }
};

export function getCreditCost(action: CreditAction): number {
  return CREDIT_COSTS[action];
}

export function getDefaultMonthlyCredits(plan: PlanTier): number {
  return MONTHLY_CREDIT_ALLOWANCE[plan] ?? MONTHLY_CREDIT_ALLOWANCE.free;
}
