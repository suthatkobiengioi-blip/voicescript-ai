import {
  isAdminTestEmail,
  PLAN_POLICIES,
  RATE_LIMIT_WINDOW_MS,
  UNLIMITED_QUOTA_LIMIT
} from '../config/env';
import { StorageRepository } from '../storage/storageRepository';
import {
  ApiErrorCode,
  PlanTier,
  QuotaSnapshot,
  UserAccount
} from '../types/domain';

export class QuotaError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ApiErrorCode,
    public readonly messageVi: string,
    public readonly messageEn: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(messageVi);
    this.name = 'QuotaError';
  }
}

export function getMonthKey(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export class QuotaService {
  constructor(
    private readonly storage: StorageRepository,
    private readonly nowFn: () => Date = () => new Date(),
    private readonly adminTestEmails: readonly string[] = []
  ) {}

  isAdminUnlimited(user: Pick<UserAccount, 'email'>): boolean {
    return isAdminTestEmail(user.email, this.adminTestEmails);
  }

  resolveEffectivePlan(user: Pick<UserAccount, 'email' | 'plan'>): PlanTier {
    return this.isAdminUnlimited(user) ? 'unlimited' : user.plan;
  }

  async getQuotaSnapshot(user: UserAccount): Promise<QuotaSnapshot> {
    const effectivePlan = this.resolveEffectivePlan(user);
    const policy = PLAN_POLICIES[effectivePlan];
    const monthKey = getMonthKey(this.nowFn());
    const record = await this.storage.getMonthlyQuota(user.uid, monthKey);

    if (effectivePlan === 'unlimited') {
      return {
        plan: 'unlimited',
        isUnlimited: true,
        monthKey,
        used: record.usedCount,
        limit: UNLIMITED_QUOTA_LIMIT,
        remaining: UNLIMITED_QUOTA_LIMIT,
        maxDurationSeconds: policy.maxDurationSeconds,
        rateLimitWindowSeconds: 0,
        isExhausted: false,
        fairUsePolicyNote: policy.fairUsePolicyNote
      };
    }

    const remaining = Math.max(0, policy.monthlyLimit - record.usedCount);

    return {
      plan: effectivePlan,
      isUnlimited: false,
      monthKey,
      used: record.usedCount,
      limit: policy.monthlyLimit,
      remaining,
      maxDurationSeconds: policy.maxDurationSeconds,
      rateLimitWindowSeconds: Math.ceil(RATE_LIMIT_WINDOW_MS / 1000),
      isExhausted: remaining === 0,
      fairUsePolicyNote: policy.fairUsePolicyNote
    };
  }

  validateDuration(plan: PlanTier, durationSeconds: number): void {
    const policy = PLAN_POLICIES[plan];
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw new QuotaError(
        400,
        'INVALID_INPUT',
        'Thời lượng ghi âm không hợp lệ. Vui lòng ghi âm ít nhất 1 giây.',
        'Invalid recording duration. Please record at least 1 second.'
      );
    }

    if (durationSeconds > policy.maxDurationSeconds) {
      const maxMinutes = Math.round(policy.maxDurationSeconds / 60);
      throw new QuotaError(
        400,
        'DURATION_EXCEEDED',
        plan === 'free'
          ? `Gói Miễn phí giới hạn tối đa ${maxMinutes} phút mỗi bản ghi. Nâng cấp Pro để ghi âm 3–5 phút.`
          : `Theo Chính sách Sử dụng Hợp lý (Fair Use Policy), gói hiện tại giới hạn tối đa ${maxMinutes} phút mỗi bản ghi.`,
        plan === 'free'
          ? `Free plan allows up to ${maxMinutes} minutes per recording. Upgrade to Pro for 3–5 minute recordings.`
          : `Under our Fair Use Policy, your current plan allows up to ${maxMinutes} minutes per recording.`,
        {
          plan,
          durationSeconds,
          maxDurationSeconds: policy.maxDurationSeconds,
          upgradeRequired: plan === 'free'
        }
      );
    }
  }

  private async reserveMonthlySlot(
    user: UserAccount
  ): Promise<{ monthKey: string; snapshot: QuotaSnapshot }> {
    const effectivePlan = this.resolveEffectivePlan(user);
    const policy = PLAN_POLICIES[effectivePlan];
    const monthKey = getMonthKey(this.nowFn());
    const reservationLimit =
      effectivePlan === 'unlimited'
        ? Number.MAX_SAFE_INTEGER
        : policy.monthlyLimit;

    const result = await this.storage.reserveMonthlyQuota(
      user.uid,
      monthKey,
      reservationLimit,
      effectivePlan
    );

    if (!result.allowed) {
      throw new QuotaError(
        403,
        'QUOTA_EXCEEDED',
        effectivePlan === 'free'
          ? `Bạn đã dùng hết ${policy.monthlyLimit}/${policy.monthlyLimit} bản miễn phí trong tháng này. Hãy nâng cấp gói Pro để mở khóa 100 bản/tháng!`
          : `Bạn đã đạt giới hạn ${policy.monthlyLimit}/${policy.monthlyLimit} bản trong tháng này theo Chính sách Sử dụng Hợp lý (Fair Use Policy). Hạn mức sẽ tự làm mới vào đầu tháng sau.`,
        effectivePlan === 'free'
          ? `You have used all ${policy.monthlyLimit}/${policy.monthlyLimit} free recordings this month. Upgrade to Pro for 100 recordings/month!`
          : `You have reached your monthly Fair Use limit of ${policy.monthlyLimit}/${policy.monthlyLimit} Pro recordings. Your quota resets next month.`,
        {
          plan: effectivePlan,
          monthKey,
          used: result.usedAfter,
          limit: result.limit,
          upgradeRequired: effectivePlan === 'free'
        }
      );
    }

    if (effectivePlan === 'unlimited') {
      return {
        monthKey,
        snapshot: {
          plan: 'unlimited',
          isUnlimited: true,
          monthKey,
          used: result.usedAfter,
          limit: UNLIMITED_QUOTA_LIMIT,
          remaining: UNLIMITED_QUOTA_LIMIT,
          maxDurationSeconds: policy.maxDurationSeconds,
          rateLimitWindowSeconds: 0,
          isExhausted: false,
          fairUsePolicyNote: policy.fairUsePolicyNote
        }
      };
    }

    const remaining = Math.max(0, result.limit - result.usedAfter);
    return {
      monthKey,
      snapshot: {
        plan: effectivePlan,
        isUnlimited: false,
        monthKey,
        used: result.usedAfter,
        limit: result.limit,
        remaining,
        maxDurationSeconds: policy.maxDurationSeconds,
        rateLimitWindowSeconds: Math.ceil(RATE_LIMIT_WINDOW_MS / 1000),
        isExhausted: remaining === 0,
        fairUsePolicyNote: policy.fairUsePolicyNote
      }
    };
  }

  async reserveQuota(
    user: UserAccount,
    durationSeconds: number
  ): Promise<{ monthKey: string; snapshot: QuotaSnapshot }> {
    const effectivePlan = this.resolveEffectivePlan(user);
    this.validateDuration(effectivePlan, durationSeconds);
    return this.reserveMonthlySlot(user);
  }

  async reserveContentQuota(
    user: UserAccount
  ): Promise<{ monthKey: string; snapshot: QuotaSnapshot }> {
    return this.reserveMonthlySlot(user);
  }

  async releaseQuota(uid: string, monthKey: string): Promise<void> {
    await this.storage.releaseMonthlyQuota(uid, monthKey);
  }
}
