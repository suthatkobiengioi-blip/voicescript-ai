import {
  ContentInputType,
  CreditCostTable,
  CreditSnapshot,
  QuotaSnapshot,
  UiLanguage,
  UserAccount
} from '../types/models';

export const DEFAULT_CREDIT_COSTS: Readonly<CreditCostTable> = {
  text: 1,
  image: 2,
  audio: 2,
  audioExtended: 3,
  video_script: 5,
  video_voiceover: 5,
  tts_pro: 1,
  text_script: 1,
  image_script: 2,
  audio_script: 2,
  tts_studio: 1,
  dubbed_video: 5
};

const DEFAULT_MONTHLY_ALLOWANCE = {
  free: 15,
  pro: 250,
  unlimited: 999_999
} as const;

/**
 * Resolves a complete CreditSnapshot from backend `credits` when available,
 * or synthesizes a backward-compatible snapshot from `quota` / `user` fields.
 */
export function resolveCreditSnapshot(
  credits: CreditSnapshot | null | undefined,
  quota: QuotaSnapshot,
  user?: Pick<
    UserAccount,
    | 'creditBalance'
    | 'monthlyCreditAllowance'
    | 'planCreditBalance'
    | 'bonusCreditBalance'
    | 'periodCostCapUsd'
    | 'periodSpendUsd'
  > | null
): CreditSnapshot {
  const isUnlimited = Boolean(
    credits?.isUnlimited || quota.plan === 'unlimited' || quota.isUnlimited
  );

  if (credits) {
    return {
      ...credits,
      isUnlimited,
      costs: {
        ...DEFAULT_CREDIT_COSTS,
        ...credits.costs
      }
    };
  }

  const allowance =
    quota.creditMonthlyAllowance ??
    user?.monthlyCreditAllowance ??
    DEFAULT_MONTHLY_ALLOWANCE[quota.plan];

  const balance = isUnlimited
    ? DEFAULT_MONTHLY_ALLOWANCE.unlimited
    : Math.max(
        0,
        quota.creditBalance ?? user?.creditBalance ?? allowance
      );

  const bonusCredits = Math.max(0, user?.bonusCreditBalance ?? 0);
  const planCredits =
    user?.planCreditBalance !== undefined
      ? Math.max(0, user.planCreditBalance)
      : Math.max(0, balance - bonusCredits);

  return {
    balance,
    planCredits,
    bonusCredits,
    monthlyAllowance: allowance,
    monthlyCreditAllowance: allowance,
    monthKey: quota.monthKey,
    isUnlimited,
    periodSpendUsd: user?.periodSpendUsd ?? 0,
    periodCostCapUsd: user?.periodCostCapUsd ?? null,
    periodCostUsagePercent:
      user?.periodCostCapUsd && user.periodCostCapUsd > 0
        ? Math.round(((user.periodSpendUsd ?? 0) / user.periodCostCapUsd) * 100)
        : null,
    costs: { ...DEFAULT_CREDIT_COSTS }
  };
}

export function getInputModeCreditCost(
  mode: ContentInputType,
  credits?: CreditSnapshot | null
): number {
  const costs = credits?.costs ?? DEFAULT_CREDIT_COSTS;
  switch (mode) {
    case 'text':
      return costs.text_script ?? costs.text ?? 1;
    case 'image':
      return costs.image_script ?? costs.image ?? 2;
    case 'audio':
      return costs.audio_script ?? costs.audio ?? 2;
    case 'video':
      return costs.video_script ?? 5;
  }
}

export function hasEnoughCreditsForMode(
  mode: ContentInputType,
  credits?: CreditSnapshot | null
): boolean {
  if (!credits || credits.isUnlimited) return true;
  return credits.balance >= getInputModeCreditCost(mode, credits);
}

/**
 * Computes remaining ratio (0..1) for visual wallet meters.
 */
export function getCreditRemainingRatio(
  credits?: CreditSnapshot | null
): number {
  if (!credits) return 1;
  if (credits.isUnlimited) return 1;
  const denom = Math.max(1, credits.monthlyAllowance, credits.balance);
  return Math.min(1, Math.max(0, credits.balance / denom));
}

export function isCreditExhaustedError(code?: string | null): boolean {
  return (
    code === 'INSUFFICIENT_CREDITS' ||
    code === 'QUOTA_EXCEEDED' ||
    code === 'PRO_COST_CAP_REACHED'
  );
}

/**
 * Compact badge text for AppTopBar (keeps 1-line header clean on small iPhones).
 */
export function formatCompactPlanCreditBadge(
  planBadge: 'UNLIMITED' | 'PRO' | 'FREE',
  credits?: CreditSnapshot | null
): string {
  if (planBadge === 'UNLIMITED' || credits?.isUnlimited) {
    return 'UNLIMITED';
  }
  if (!credits) {
    return planBadge;
  }
  return `${planBadge} • ${credits.balance} cr`;
}

/**
 * User-friendly bilingual Credit Wallet summary line for QuotaBanner and Settings.
 */
export function formatCreditSummaryLabel(
  credits: CreditSnapshot,
  lang: UiLanguage
): string {
  if (credits.isUnlimited) {
    return lang === 'vi'
      ? 'Không giới hạn credit (Admin/Test)'
      : 'Unlimited credits (Admin/Test)';
  }

  const bonusSuffix =
    credits.bonusCredits > 0
      ? lang === 'vi'
        ? ` (+${credits.bonusCredits} thưởng)`
        : ` (+${credits.bonusCredits} bonus)`
      : '';

  return lang === 'vi'
    ? `Còn ${credits.balance}/${credits.monthlyAllowance} credits${bonusSuffix}`
    : `${credits.balance}/${credits.monthlyAllowance} credits left${bonusSuffix}`;
}

export function formatCreditCostTag(
  cost: number,
  isUnlimited: boolean,
  lang: UiLanguage
): string {
  if (isUnlimited) {
    return lang === 'vi' ? 'Miễn phí (Unlimited)' : 'Free (Unlimited)';
  }
  return lang === 'vi'
    ? `${cost} credit${cost > 1 ? 's' : ''}`
    : `${cost} credit${cost > 1 ? 's' : ''}`;
}

export function formatCreditLedgerReason(
  reason: string,
  lang: UiLanguage
): string {
  const map: Record<string, { vi: string; en: string }> = {
    text_script: { vi: 'Văn bản → Kịch bản', en: 'Text → Script' },
    image_script: { vi: 'Hình ảnh → Kịch bản', en: 'Image → Script' },
    audio_script: { vi: 'Ghi âm → Kịch bản', en: 'Audio → Script' },
    video_script: { vi: 'Video → Kịch bản', en: 'Video → Script' },
    tts_studio: { vi: 'Giọng đọc AI Studio', en: 'Studio AI Voice' },
    dubbed_video: { vi: 'Tạo Video lồng tiếng', en: 'Dubbed AI Video' },
    admin_adjust: { vi: 'Điều chỉnh từ quản trị', en: 'Admin adjustment' },
    monthly_reset: { vi: 'Cấp lại credit chu kỳ mới', en: 'Monthly credit refill' },
    refund_ai_error: { vi: 'Hoàn credit (lỗi xử lý AI)', en: 'Refund (AI error)' }
  };
  const found = map[reason];
  if (found) return found[lang];
  return reason.replace(/_/g, ' ');
}
