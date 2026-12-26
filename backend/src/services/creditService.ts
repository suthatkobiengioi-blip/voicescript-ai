import {
  buildCreditCostsSummary,
  CREDIT_ACTION_LABELS,
  CreditAction,
  estimateActionCostUsd,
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

export interface CreditChargeOptions {
  durationSeconds?: number;
  durationMs?: number;
  inputBytes?: number;
  metadata?: Record<string, unknown>;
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
    balance: number,
    planCredits: number,
    bonusCredits: number
  ): CreditSnapshot {
    const isUnlimited = plan === 'unlimited';
    const monthlyAllowance = getDefaultMonthlyCredits(plan);
    return {
      balance: isUnlimited ? UNLIMITED_CREDIT_SENTINEL : Math.max(0, balance),
      planCredits: isUnlimited
        ? UNLIMITED_CREDIT_SENTINEL
        : Math.max(0, planCredits),
      bonusCredits: isUnlimited ? 0 : Math.max(0, bonusCredits),
      monthlyAllowance,
      monthlyCreditAllowance: monthlyAllowance,
      monthKey,
      isUnlimited,
      costs: buildCreditCostsSummary()
    };
  }

  async getCreditSnapshot(user: UserAccount): Promise<CreditSnapshot> {
    const plan = this.resolveEffectivePlan(user);
    const monthKey = getMonthKey(this.nowFn());
    if (plan === 'unlimited') {
      return this.buildSnapshot(
        'unlimited',
        monthKey,
        UNLIMITED_CREDIT_SENTINEL,
        UNLIMITED_CREDIT_SENTINEL,
        0
      );
    }

    const allowance = getDefaultMonthlyCredits(plan);
    const ensured = await this.storage.ensureCreditBalance(
      user.uid,
      monthKey,
      allowance,
      this.nowFn().toISOString()
    );
    return this.buildSnapshot(
      plan,
      monthKey,
      ensured.balance,
      ensured.planCredits,
      ensured.bonusCredits
    );
  }

  /**
   * Atomically deducts credits inside a Firestore Transaction.
   * - UNLIMITED / ADMIN_TEST_EMAILS accounts are exempt from deduction (delta = 0),
   *   yet still write a cost-telemetry entry (`estimatedCostUsd`, `durationMs`, `inputBytes`)
   *   to `credit_ledger` so real API/infra spend is always observable.
   * - Blocks negative balances and throws HTTP 402 INSUFFICIENT_CREDITS when balance < cost.
   */
  async chargeCredits(
    user: UserAccount,
    action: CreditAction,
    options?: CreditChargeOptions
  ): Promise<CreditChargeOutcome> {
    const plan = this.resolveEffectivePlan(user);
    const monthKey = getMonthKey(this.nowFn());
    const cost = getCreditCost(action, {
      durationSeconds: options?.durationSeconds,
      inputBytes: options?.inputBytes
    });
    const estimatedCostUsd = estimateActionCostUsd(action, cost);
    const durationMs =
      options?.durationMs ??
      (options?.durationSeconds
        ? Math.round(options.durationSeconds * 1000)
        : undefined);
    const nowIso = this.nowFn().toISOString();

    if (plan === 'unlimited') {
      const ledgerEntry = await this.storage.recordCreditTelemetry({
        uid: user.uid,
        reason: action,
        balanceAfter: UNLIMITED_CREDIT_SENTINEL,
        estimatedCostUsd,
        durationMs,
        inputBytes: options?.inputBytes,
        metadata: {
          isUnlimited: true,
          standardCredits: cost,
          ...(options?.metadata ?? {})
        },
        nowIso
      });
      return {
        charged: false,
        amount: 0,
        isUnlimited: true,
        snapshot: this.buildSnapshot(
          'unlimited',
          monthKey,
          UNLIMITED_CREDIT_SENTINEL,
          UNLIMITED_CREDIT_SENTINEL,
          0
        ),
        ledgerEntry
      };
    }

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
      reason: action,
      monthKey,
      defaultAllowance: allowance,
      estimatedCostUsd,
      durationMs,
      inputBytes: options?.inputBytes,
      metadata: {
        action,
        ...(options?.metadata ?? {})
      },
      nowIso
    });

    if (!result.allowed) {
      const actionLabel = CREDIT_ACTION_LABELS[action];
      throw new CreditError(
        402,
        'INSUFFICIENT_CREDITS',
        `Số dư Credit không đủ để thực hiện "${actionLabel.vi}" (cần ${cost} credits, hiện còn ${result.balanceBefore} credits). Hãy nâng cấp gói Pro (250 credits/tháng) hoặc nạp thêm Credit.`,
        `Insufficient credits for "${actionLabel.en}" (requires ${cost} credits, current balance is ${result.balanceBefore}). Upgrade to Pro (250 credits/month) or add credits to continue.`,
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
      snapshot: this.buildSnapshot(
        plan,
        monthKey,
        result.balanceAfter,
        result.planCreditsAfter,
        result.bonusCreditsAfter
      ),
      ledgerEntry: result.ledgerEntry
    };
  }

  /**
   * Atomically refunds previously charged credits inside a Firestore Transaction
   * whenever Vertex AI / TTS / ffmpeg fails mid-request (`reason: 'refund_ai_error'`).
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
      reason: 'refund_ai_error',
      monthKey,
      defaultAllowance: allowance,
      metadata: {
        refundedAction: action,
        ...(metadata ?? {})
      },
      nowIso: this.nowFn().toISOString()
    });

    return this.buildSnapshot(
      plan,
      monthKey,
      res.balanceAfter,
      res.planCreditsAfter,
      res.bonusCreditsAfter
    );
  }

  /**
   * Top up monthly plan credits when a user upgrades plan (e.g., FREE -> PRO grants 250 plan credits)
   * while keeping any separate bonus/top-up credits intact.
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
        UNLIMITED_CREDIT_SENTINEL,
        UNLIMITED_CREDIT_SENTINEL,
        0
      );
    }

    const allowance = getDefaultMonthlyCredits(nextPlan);
    const current = await this.storage.ensureCreditBalance(
      user.uid,
      monthKey,
      getDefaultMonthlyCredits(user.plan),
      this.nowFn().toISOString()
    );

    const targetTotal = Math.max(current.balance, allowance + current.bonusCredits);
    if (targetTotal > current.balance) {
      const res = await this.storage.adjustCreditsTx({
        uid: user.uid,
        mode: 'set',
        amount: targetTotal,
        reason: 'monthly_reset',
        monthKey,
        defaultAllowance: allowance,
        metadata: { fromPlan: user.plan, toPlan: nextPlan, trigger: 'plan_upgrade' },
        nowIso: this.nowFn().toISOString()
      });
      return this.buildSnapshot(
        nextPlan,
        monthKey,
        res.balanceAfter,
        res.planCreditsAfter,
        res.bonusCreditsAfter
      );
    }

    return this.buildSnapshot(
      nextPlan,
      monthKey,
      current.balance,
      current.planCredits,
      current.bonusCredits
    );
  }

  /**
   * Admin manual adjustment (add / subtract / set / reset) backed by Firestore Transaction
   * + `credit_ledger` entry (`reason: 'admin_adjust'`). Blocks negative balances.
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
      reason: 'admin_adjust',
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
      snapshot: this.buildSnapshot(
        plan,
        monthKey,
        result.balanceAfter,
        result.planCreditsAfter,
        result.bonusCreditsAfter
      )
    };
  }

  async listLedger(uid: string, limit = 50): Promise<CreditLedgerEntry[]> {
    return this.storage.listCreditLedger(uid, limit);
  }
}
