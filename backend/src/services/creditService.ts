import {
  buildCreditCostsSummary,
  CostBudgetConfig,
  CREDIT_ACTION_LABELS,
  CreditAction,
  estimateActionCostUsd,
  getCreditCost,
  getDefaultMonthlyCredits,
  getDefaultPeriodCostCapUsd,
  loadCostBudgetConfig,
  roundUsd,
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
    public readonly code:
      | 'INSUFFICIENT_CREDITS'
      | 'COST_CAP_EXCEEDED'
      | 'INVALID_INPUT',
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
  estimatedCostUsd: number;
  isUnlimited: boolean;
  snapshot: CreditSnapshot;
  ledgerEntry?: CreditLedgerEntry;
}

export class CreditService {
  private readonly costBudget: CostBudgetConfig;

  constructor(
    private readonly storage: StorageRepository,
    private readonly quotaService: QuotaService,
    private readonly nowFn: () => Date = () => new Date(),
    costBudget?: CostBudgetConfig
  ) {
    this.costBudget = costBudget ?? loadCostBudgetConfig();
  }

  getCostBudgetConfig(): CostBudgetConfig {
    return { ...this.costBudget };
  }

  resolveEffectivePlan(user: Pick<UserAccount, 'email' | 'plan'>): PlanTier {
    return this.quotaService.resolveEffectivePlan(user);
  }

  isExemptFromCredits(user: Pick<UserAccount, 'email' | 'plan'>): boolean {
    return this.resolveEffectivePlan(user) === 'unlimited';
  }

  private computeUsagePercent(
    spendUsd: number,
    capUsd: number | null
  ): number | null {
    if (capUsd === null) return null;
    if (capUsd <= 0) return spendUsd > 0 ? 100 : 100;
    return Math.round((spendUsd / capUsd) * 1000) / 10;
  }

  private buildSnapshot(
    plan: PlanTier,
    monthKey: string,
    balance: number,
    planCredits: number,
    bonusCredits: number,
    periodSpendUsd: number,
    periodCostCapUsd: number | null
  ): CreditSnapshot {
    const isUnlimited = plan === 'unlimited';
    const monthlyAllowance = getDefaultMonthlyCredits(plan);
    const safeSpend = roundUsd(periodSpendUsd);
    const safeCap =
      isUnlimited || periodCostCapUsd === null
        ? null
        : roundUsd(periodCostCapUsd);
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
      periodSpendUsd: safeSpend,
      periodCostCapUsd: safeCap,
      periodCostUsagePercent: this.computeUsagePercent(safeSpend, safeCap),
      costs: buildCreditCostsSummary()
    };
  }

  async getCreditSnapshot(user: UserAccount): Promise<CreditSnapshot> {
    const plan = this.resolveEffectivePlan(user);
    const monthKey = getMonthKey(this.nowFn());
    if (plan === 'unlimited') {
      const fresh = (await this.storage.getUser(user.uid)) ?? user;
      const spend =
        fresh.creditMonthKey === monthKey &&
        typeof fresh.periodSpendUsd === 'number' &&
        Number.isFinite(fresh.periodSpendUsd)
          ? roundUsd(fresh.periodSpendUsd)
          : 0;
      return this.buildSnapshot(
        'unlimited',
        monthKey,
        UNLIMITED_CREDIT_SENTINEL,
        UNLIMITED_CREDIT_SENTINEL,
        0,
        spend,
        null
      );
    }

    const allowance = getDefaultMonthlyCredits(plan);
    const defaultCapUsd = getDefaultPeriodCostCapUsd(plan, this.costBudget);
    const ensured = await this.storage.ensureCreditBalance(
      user.uid,
      monthKey,
      allowance,
      this.nowFn().toISOString(),
      defaultCapUsd
    );
    return this.buildSnapshot(
      plan,
      monthKey,
      ensured.balance,
      ensured.planCredits,
      ensured.bonusCredits,
      ensured.periodSpendUsd,
      ensured.periodCostCapUsd
    );
  }

  /**
   * Dual-gate atomic check inside a Firestore Transaction:
   * - Gate 1: creditBalance >= cost (else HTTP 402 INSUFFICIENT_CREDITS)
   * - Gate 2 (PRO plan): periodSpendUsd + estimatedCostUsd <= periodCostCapUsd
   *   (else HTTP 402 COST_CAP_EXCEEDED — blocks AI/TTS/ffmpeg before incurring spend)
   * - UNLIMITED / ADMIN_TEST_EMAILS: exempt from blocking (delta = 0), still accumulates
   *   `periodSpendUsd` and writes cost-telemetry to `credit_ledger` for billing reconciliation.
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
      const telemetry = await this.storage.recordCreditTelemetry({
        uid: user.uid,
        reason: action,
        balanceAfter: UNLIMITED_CREDIT_SENTINEL,
        monthKey,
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
        estimatedCostUsd,
        isUnlimited: true,
        snapshot: this.buildSnapshot(
          'unlimited',
          monthKey,
          UNLIMITED_CREDIT_SENTINEL,
          UNLIMITED_CREDIT_SENTINEL,
          0,
          telemetry.periodSpendUsdAfter,
          null
        ),
        ledgerEntry: telemetry.ledgerEntry
      };
    }

    const allowance = getDefaultMonthlyCredits(plan);
    const defaultCapUsd = getDefaultPeriodCostCapUsd(plan, this.costBudget);

    if (cost <= 0) {
      const snap = await this.getCreditSnapshot(user);
      return {
        charged: false,
        amount: 0,
        estimatedCostUsd: 0,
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
      enforceCostCap: plan === 'pro',
      defaultPeriodCostCapUsd: defaultCapUsd,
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
      if (result.blockReason === 'COST_CAP_EXCEEDED') {
        const spent = result.periodSpendUsdBefore.toFixed(2);
        const cap = (result.periodCostCapUsd ?? 0).toFixed(2);
        throw new CreditError(
          402,
          'COST_CAP_EXCEEDED',
          `Tài khoản Pro của bạn đã đạt trần chi phí an toàn của chu kỳ tháng này ($${spent} / $${cap} USD) cho tác vụ "${actionLabel.vi}". Ngân sách chu kỳ sẽ tự động đặt lại vào đầu tháng sau hoặc liên hệ hỗ trợ để mở rộng.`,
          `Your Pro account has reached the monthly safety cost cap ($${spent} / $${cap} USD) for "${actionLabel.en}". Your cycle budget resets automatically next month, or contact support to expand your limit.`,
          {
            action,
            periodSpendUsd: result.periodSpendUsdBefore,
            periodCostCapUsd: result.periodCostCapUsd,
            estimatedTaskCostUsd: estimatedCostUsd,
            periodCostUsagePercent: this.computeUsagePercent(
              result.periodSpendUsdBefore,
              result.periodCostCapUsd
            ),
            monthKey,
            plan
          }
        );
      }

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
      estimatedCostUsd,
      isUnlimited: false,
      snapshot: this.buildSnapshot(
        plan,
        monthKey,
        result.balanceAfter,
        result.planCreditsAfter,
        result.bonusCreditsAfter,
        result.periodSpendUsdAfter,
        result.periodCostCapUsd
      ),
      ledgerEntry: result.ledgerEntry
    };
  }

  /**
   * Atomically refunds BOTH charged credits AND accumulated `periodSpendUsd` inside
   * a Firestore Transaction whenever Vertex AI / TTS / ffmpeg fails mid-request.
   */
  async refundCredits(
    user: UserAccount,
    amount: number,
    action: CreditAction,
    metadata?: Record<string, unknown>,
    refundCostUsd?: number
  ): Promise<CreditSnapshot | null> {
    const safeAmount = Math.max(0, Math.floor(amount));
    if (safeAmount <= 0 || this.isExemptFromCredits(user)) {
      return null;
    }

    const plan = this.resolveEffectivePlan(user);
    const monthKey = getMonthKey(this.nowFn());
    const allowance = getDefaultMonthlyCredits(plan);
    const defaultCapUsd = getDefaultPeriodCostCapUsd(plan, this.costBudget);
    const estimatedCostUsd =
      refundCostUsd !== undefined
        ? roundUsd(refundCostUsd)
        : estimateActionCostUsd(action, safeAmount);

    const res = await this.storage.refundCreditsTx({
      uid: user.uid,
      amount: safeAmount,
      reason: 'refund_ai_error',
      monthKey,
      defaultAllowance: allowance,
      defaultPeriodCostCapUsd: defaultCapUsd,
      estimatedCostUsd,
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
      res.bonusCreditsAfter,
      res.periodSpendUsdAfter,
      res.periodCostCapUsd
    );
  }

  /**
   * Top up monthly plan credits when a user upgrades plan (e.g., FREE -> PRO grants 250 plan credits)
   * while keeping any separate bonus/top-up credits intact and applying PRO default Hard Cost Cap.
   */
  async grantOnPlanUpgrade(
    user: UserAccount,
    nextPlan: PlanTier
  ): Promise<CreditSnapshot> {
    const monthKey = getMonthKey(this.nowFn());
    if (nextPlan === 'unlimited' || this.isExemptFromCredits(user)) {
      const fresh = (await this.storage.getUser(user.uid)) ?? user;
      const spend =
        fresh.creditMonthKey === monthKey &&
        typeof fresh.periodSpendUsd === 'number'
          ? roundUsd(fresh.periodSpendUsd)
          : 0;
      return this.buildSnapshot(
        'unlimited',
        monthKey,
        UNLIMITED_CREDIT_SENTINEL,
        UNLIMITED_CREDIT_SENTINEL,
        0,
        spend,
        null
      );
    }

    const allowance = getDefaultMonthlyCredits(nextPlan);
    const nextCapUsd = getDefaultPeriodCostCapUsd(nextPlan, this.costBudget);
    const current = await this.storage.ensureCreditBalance(
      user.uid,
      monthKey,
      getDefaultMonthlyCredits(user.plan),
      this.nowFn().toISOString(),
      nextCapUsd
    );

    const targetTotal = Math.max(
      current.balance,
      allowance + current.bonusCredits
    );
    if (targetTotal > current.balance) {
      const res = await this.storage.adjustCreditsTx({
        uid: user.uid,
        mode: 'set',
        amount: targetTotal,
        reason: 'monthly_reset',
        monthKey,
        defaultAllowance: allowance,
        defaultPeriodCostCapUsd: nextCapUsd,
        metadata: {
          fromPlan: user.plan,
          toPlan: nextPlan,
          trigger: 'plan_upgrade'
        },
        nowIso: this.nowFn().toISOString()
      });
      return this.buildSnapshot(
        nextPlan,
        monthKey,
        res.balanceAfter,
        res.planCreditsAfter,
        res.bonusCreditsAfter,
        res.periodSpendUsd,
        res.periodCostCapUsd
      );
    }

    return this.buildSnapshot(
      nextPlan,
      monthKey,
      current.balance,
      current.planCredits,
      current.bonusCredits,
      current.periodSpendUsd,
      current.periodCostCapUsd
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
    const defaultCapUsd = getDefaultPeriodCostCapUsd(plan, this.costBudget);

    const result = await this.storage.adjustCreditsTx({
      uid: params.targetUser.uid,
      mode: params.mode,
      amount: params.amount,
      reason: 'admin_adjust',
      monthKey,
      defaultAllowance,
      defaultPeriodCostCapUsd: defaultCapUsd,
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
        result.bonusCreditsAfter,
        result.periodSpendUsd,
        result.periodCostCapUsd
      )
    };
  }

  async listLedger(uid: string, limit = 50): Promise<CreditLedgerEntry[]> {
    return this.storage.listCreditLedger(uid, limit);
  }
}
