import {
  CREDIT_ACTION_LABELS,
  CREDIT_COSTS,
  CreditAction,
  getCreditCost,
  getDefaultMonthlyCredits,
  UNLIMITED_CREDIT_SENTINEL
} from '../config/creditPolicy';
import {
  CreditAdjustMode,
  StorageRepository
} from '../storage/storageRepository';
import {
  CreditLedgerEntry,
  CreditSnapshot,
  PlanTier,
  UserAccount
} from '../types/domain';
import { getMonthKey, QuotaService } from './quotaService';

export class CreditError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: 'INSUFFICIENT_CREDITS' | 'INVALID_INPUT',
    public readonly messageVi: string,
    public readonly messageEn: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(messageEn);
    this.name = 'CreditError';
  }
}

export interface CreditChargeOutcome {
  charged: boolean;
  amount: number;
  isUnlimited: boolean;
  snapshot: CreditSnapshot;
  ledgerEntry?: CreditLedgerEntry;
}

export class CreditService {
  constructor(
    private readonly storage: StorageRepository,
    private readonly quotaService: QuotaService,
    private readonly nowFn: () => Date = () => new Date()
  ) {}

  resolveEffectivePlan(user: Pick<UserAccount, 'email' | 'plan'>): PlanTier {
    return this.quotaService.resolveEffectivePlan(user);
  }

  isExemptFromCredits(user: Pick<UserAccount, 'email' | 'plan'>): boolean {
    return this.resolveEffectivePlan(user) === 'unlimited';
  }

  private buildSnapshot(
    plan: PlanTier,
    monthKey: string,
    balance: number
  ): CreditSnapshot {
    const isUnlimited = plan === 'unlimited';
    const monthlyAllowance = getDefaultMonthlyCredits(plan);
    return {
      balance: isUnlimited ? UNLIMITED_CREDIT_SENTINEL : Math.max(0, balance),
      monthlyAllowance,
      monthKey,
      isUnlimited,
      costs: { ...CREDIT_COSTS }
    };
  }

  async getCreditSnapshot(user: UserAccount): Promise<CreditSnapshot> {
    const plan = this.resolveEffectivePlan(user);
    const monthKey = getMonthKey(this.nowFn());
    if (plan === 'unlimited') {
      return this.buildSnapshot('unlimited', monthKey, UNLIMITED_CREDIT_SENTINEL);
    }

    const allowance = getDefaultMonthlyCredits(plan);
    const ensured = await this.storage.ensureCreditBalance(
      user.uid,
      monthKey,
      allowance,
      this.nowFn().toISOString()
    );
    return this.buildSnapshot(plan, monthKey, ensured.balance);
  }

  /**
   * Atomically deducts credits inside a Firestore Transaction.
   * - UNLIMITED / ADMIN_TEST_EMAILS accounts are exempt (no deduction).
   * - Prevents negative balance and throws HTTP 402 INSUFFICIENT_CREDITS when balance < cost.
   */
  async chargeCredits(
    user: UserAccount,
    action: CreditAction,
    metadata?: Record<string, unknown>
  ): Promise<CreditChargeOutcome> {
    const plan = this.resolveEffectivePlan(user);
    const monthKey = getMonthKey(this.nowFn());

    if (plan === 'unlimited') {
      return {
        charged: false,
        amount: 0,
        isUnlimited: true,
        snapshot: this.buildSnapshot(
          'unlimited',
          monthKey,
          UNLIMITED_CREDIT_SENTINEL
        )
      };
    }

    const cost = getCreditCost(action);
    const allowance = getDefaultMonthlyCredits(plan);

    if (cost <= 0) {
      const snap = await this.getCreditSnapshot(user);
      return {
        charged: false,
        amount: 0,
        isUnlimited: false,
        snapshot: snap
      };
    }

    const result = await this.storage.chargeCreditsTx({
      uid: user.uid,
      amount: cost,
      reason: `charge:${action}`,
      monthKey,
      defaultAllowance: allowance,
      metadata: {
        action,
        ...(metadata ?? {})
      },
      nowIso: this.nowFn().toISOString()
    });

    if (!result.allowed) {
      const actionLabel = CREDIT_ACTION_LABELS[action];
      throw new CreditError(
        402,
        'INSUFFICIENT_CREDITS',
        `Số dư Credit không đủ để thực hiện "${actionLabel.vi}" (cần ${cost} credits, hiện còn ${result.balanceBefore} credits). Hãy nâng cấp gói Pro hoặc nạp thêm Credit.`,
        `Insufficient credits for "${actionLabel.en}" (requires ${cost} credits, current balance is ${result.balanceBefore}). Upgrade to Pro or add credits to continue.`,
        {
          action,
          required: cost,
          balance: result.balanceBefore,
          shortfall: Math.max(0, cost - result.balanceBefore),
          plan,
          upgradeRequired: plan === 'free'
        }
      );
    }

    return {
      charged: true,
      amount: cost,
      isUnlimited: false,
      snapshot: this.buildSnapshot(plan, monthKey, result.balanceAfter),
      ledgerEntry: result.ledgerEntry
    };
  }

  /**
   * Atomically refunds previously charged credits inside a Firestore Transaction
   * whenever AI / TTS / ffmpeg processing fails mid-flight.
   */
  async refundCredits(
    user: UserAccount,
    amount: number,
    action: CreditAction,
    metadata?: Record<string, unknown>
  ): Promise<CreditSnapshot | null> {
    const safeAmount = Math.max(0, Math.floor(amount));
    if (safeAmount <= 0 || this.isExemptFromCredits(user)) {
      return null;
    }

    const plan = this.resolveEffectivePlan(user);
    const monthKey = getMonthKey(this.nowFn());
    const allowance = getDefaultMonthlyCredits(plan);

    const res = await this.storage.refundCreditsTx({
      uid: user.uid,
      amount: safeAmount,
      reason: `refund:${action}`,
      monthKey,
      defaultAllowance: allowance,
      metadata: {
        action,
        ...(metadata ?? {})
      },
      nowIso: this.nowFn().toISOString()
    });

    return this.buildSnapshot(plan, monthKey, res.balanceAfter);
  }

  /**
   * Top up balance when a user upgrades plan (e.g., FREE -> PRO grants at least 150 credits).
   */
  async grantOnPlanUpgrade(
    user: UserAccount,
    nextPlan: PlanTier
  ): Promise<CreditSnapshot> {
    const monthKey = getMonthKey(this.nowFn());
    if (nextPlan === 'unlimited' || this.isExemptFromCredits(user)) {
      return this.buildSnapshot(
        'unlimited',
        monthKey,
        UNLIMITED_CREDIT_SENTINEL
      );
    }

    const allowance = getDefaultMonthlyCredits(nextPlan);
    const current = await this.storage.ensureCreditBalance(
      user.uid,
      monthKey,
      getDefaultMonthlyCredits(user.plan),
      this.nowFn().toISOString()
    );

    if (current.balance < allowance) {
      const res = await this.storage.adjustCreditsTx({
        uid: user.uid,
        mode: 'set',
        amount: allowance,
        reason: `plan_upgrade:${nextPlan}`,
        monthKey,
        defaultAllowance: allowance,
        metadata: { fromPlan: user.plan, toPlan: nextPlan },
        nowIso: this.nowFn().toISOString()
      });
      return this.buildSnapshot(nextPlan, monthKey, res.balanceAfter);
    }

    return this.buildSnapshot(nextPlan, monthKey, current.balance);
  }

  /**
   * Admin manual adjustment (add / subtract / set / reset) backed by Firestore Transaction
   * + `credit_ledger` entry. Blocks negative balances.
   */
  async adminAdjustCredits(params: {
    targetUser: UserAccount;
    mode: CreditAdjustMode;
    amount: number;
    adminEmail: string;
    note?: string;
  }): Promise<{
    balanceBefore: number;
    balanceAfter: number;
    delta: number;
    ledgerEntry?: CreditLedgerEntry;
    snapshot: CreditSnapshot;
  }> {
    const plan = this.resolveEffectivePlan(params.targetUser);
    const storedPlan = params.targetUser.plan;
    const monthKey = getMonthKey(this.nowFn());
    const defaultAllowance = getDefaultMonthlyCredits(
      storedPlan === 'unlimited' ? 'pro' : storedPlan
    );

    const result = await this.storage.adjustCreditsTx({
      uid: params.targetUser.uid,
      mode: params.mode,
      amount: params.amount,
      reason: `admin_${params.mode}`,
      monthKey,
      defaultAllowance,
      metadata: {
        adminEmail: params.adminEmail,
        mode: params.mode,
        ...(params.note ? { note: params.note } : {})
      },
      nowIso: this.nowFn().toISOString()
    });

    if (!result.allowed) {
      throw new CreditError(
        400,
        'INVALID_INPUT',
        `Không thể trừ ${params.amount} credits vì số dư hiện tại chỉ còn ${result.balanceBefore} credits (không cho phép số dư âm).`,
        `Cannot subtract ${params.amount} credits from current balance of ${result.balanceBefore} (negative balances are not allowed).`,
        {
          balanceBefore: result.balanceBefore,
          attemptedSubtract: params.amount
        }
      );
    }

    return {
      balanceBefore: result.balanceBefore,
      balanceAfter: result.balanceAfter,
      delta: result.delta,
      ledgerEntry: result.ledgerEntry,
      snapshot: this.buildSnapshot(plan, monthKey, result.balanceAfter)
    };
  }

  async listLedger(uid: string, limit = 50): Promise<CreditLedgerEntry[]> {
    return this.storage.listCreditLedger(uid, limit);
  }
}
