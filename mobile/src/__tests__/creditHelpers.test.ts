import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CREDIT_COSTS,
  formatCompactPlanCreditBadge,
  formatCreditCostTag,
  formatCreditLedgerReason,
  formatCreditSummaryLabel,
  getCreditRemainingRatio,
  getInputModeCreditCost,
  hasEnoughCreditsForMode,
  isCreditExhaustedError,
  resolveCreditSnapshot
} from '../services/creditHelpers';
import { CreditSnapshot, QuotaSnapshot } from '../types/models';

const baseFreeQuota: QuotaSnapshot = {
  plan: 'free',
  monthKey: '2026-12',
  used: 1,
  limit: 2,
  remaining: 1,
  creditBalance: 10,
  creditMonthlyAllowance: 15,
  maxDurationSeconds: 120,
  rateLimitWindowSeconds: 60,
  isExhausted: false,
  fairUsePolicyNote: {
    vi: 'Gói Miễn phí 15 credits/tháng',
    en: 'Free plan 15 credits/month'
  }
};

const baseProQuota: QuotaSnapshot = {
  plan: 'pro',
  monthKey: '2026-12',
  used: 5,
  limit: 100,
  remaining: 95,
  creditBalance: 220,
  creditMonthlyAllowance: 250,
  maxDurationSeconds: 300,
  rateLimitWindowSeconds: 60,
  isExhausted: false,
  fairUsePolicyNote: {
    vi: 'Gói Pro 250 credits/tháng',
    en: 'Pro plan 250 credits/month'
  }
};

const baseUnlimitedQuota: QuotaSnapshot = {
  plan: 'unlimited',
  isUnlimited: true,
  monthKey: '2026-12',
  used: 20,
  limit: 999999,
  remaining: 999999,
  maxDurationSeconds: 600,
  rateLimitWindowSeconds: 0,
  isExhausted: false,
  fairUsePolicyNote: {
    vi: 'Tài khoản Admin/Test — không giới hạn',
    en: 'Admin/Test account — unlimited'
  }
};

describe('Mobile Credit Wallet helpers', () => {
  it('resolves live CreditSnapshot and synthesizes backward-compatible fallback from QuotaSnapshot', () => {
    const synthesized = resolveCreditSnapshot(null, baseFreeQuota);
    expect(synthesized.balance).toBe(10);
    expect(synthesized.monthlyAllowance).toBe(15);
    expect(synthesized.isUnlimited).toBe(false);
    expect(synthesized.costs.video_script).toBe(5);

    const live: CreditSnapshot = {
      balance: 265,
      planCredits: 250,
      bonusCredits: 15,
      monthlyAllowance: 250,
      monthKey: '2026-12',
      isUnlimited: false,
      periodSpendUsd: 0.45,
      periodCostCapUsd: 2.27,
      periodCostUsagePercent: 20,
      costs: { ...DEFAULT_CREDIT_COSTS }
    };
    const resolved = resolveCreditSnapshot(live, baseProQuota);
    expect(resolved.balance).toBe(265);
    expect(resolved.bonusCredits).toBe(15);
    expect(resolved.periodCostUsagePercent).toBe(20);
  });

  it('calculates per-mode costs and enforces mode-specific credit sufficiency', () => {
    const lowWallet = resolveCreditSnapshot(
      {
        balance: 3,
        planCredits: 3,
        bonusCredits: 0,
        monthlyAllowance: 15,
        monthKey: '2026-12',
        isUnlimited: false,
        costs: { ...DEFAULT_CREDIT_COSTS }
      },
      baseFreeQuota
    );

    expect(getInputModeCreditCost('text', lowWallet)).toBe(1);
    expect(getInputModeCreditCost('image', lowWallet)).toBe(2);
    expect(getInputModeCreditCost('audio', lowWallet)).toBe(2);
    expect(getInputModeCreditCost('video', lowWallet)).toBe(5);

    expect(hasEnoughCreditsForMode('text', lowWallet)).toBe(true);
    expect(hasEnoughCreditsForMode('image', lowWallet)).toBe(true);
    expect(hasEnoughCreditsForMode('audio', lowWallet)).toBe(true);
    expect(hasEnoughCreditsForMode('video', lowWallet)).toBe(false);

    const unlimitedWallet = resolveCreditSnapshot(null, baseUnlimitedQuota);
    expect(hasEnoughCreditsForMode('video', unlimitedWallet)).toBe(true);
  });

  it('formats compact TopBar badges, bilingual summaries, cost tags, and ledger reasons', () => {
    const freeWallet = resolveCreditSnapshot(null, baseFreeQuota);
    expect(formatCompactPlanCreditBadge('FREE', freeWallet)).toBe('FREE • 10 cr');
    expect(formatCompactPlanCreditBadge('UNLIMITED', freeWallet)).toBe('UNLIMITED');
    expect(formatCreditSummaryLabel(freeWallet, 'vi')).toBe(
      'Còn 10/15 credits'
    );
    expect(formatCreditSummaryLabel(freeWallet, 'en')).toBe(
      '10/15 credits left'
    );

    const bonusWallet: CreditSnapshot = {
      ...freeWallet,
      balance: 15,
      planCredits: 10,
      bonusCredits: 5
    };
    expect(formatCreditSummaryLabel(bonusWallet, 'vi')).toBe(
      'Còn 15/15 credits (+5 thưởng)'
    );
    expect(formatCreditSummaryLabel(bonusWallet, 'en')).toBe(
      '15/15 credits left (+5 bonus)'
    );

    const unlimitedWallet = resolveCreditSnapshot(null, baseUnlimitedQuota);
    expect(formatCompactPlanCreditBadge('PRO', unlimitedWallet)).toBe('UNLIMITED');
    expect(formatCreditSummaryLabel(unlimitedWallet, 'vi')).toContain(
      'Không giới hạn'
    );
    expect(formatCreditCostTag(5, false, 'vi')).toBe('5 credits');
    expect(formatCreditCostTag(5, true, 'en')).toBe('Free (Unlimited)');

    expect(formatCreditLedgerReason('video_script', 'vi')).toBe(
      'Video → Kịch bản'
    );
    expect(formatCreditLedgerReason('refund_ai_error', 'en')).toBe(
      'Refund (AI error)'
    );
  });

  it('computes wallet meter ratio and identifies credit exhaustion error codes', () => {
    const freeWallet = resolveCreditSnapshot(null, baseFreeQuota);
    expect(getCreditRemainingRatio(freeWallet)).toBeCloseTo(10 / 15, 5);
    expect(isCreditExhaustedError('INSUFFICIENT_CREDITS')).toBe(true);
    expect(isCreditExhaustedError('PRO_COST_CAP_REACHED')).toBe(true);
    expect(isCreditExhaustedError('QUOTA_EXCEEDED')).toBe(true);
    expect(isCreditExhaustedError('RATE_LIMITED')).toBe(false);
  });
});
