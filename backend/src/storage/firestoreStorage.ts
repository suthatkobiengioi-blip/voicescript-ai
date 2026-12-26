import crypto from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { roundUsd } from '../config/creditPolicy';
import {
  AdminAuditLogRecord,
  CreditLedgerEntry,
  EmailVerificationRecord,
  GeneratedScriptItem,
  MonthlyQuotaRecord,
  PlanTier,
  UserAccount,
  UserTwoFactorRecord,
  VideoJobRecord
} from '../types/domain';
import {
  CreditAdjustInput,
  CreditAdjustResult,
  CreditChargeInput,
  CreditChargeResult,
  CreditRefundInput,
  CreditTelemetryRecordInput,
  QuotaReservationResult,
  StorageRepository
} from './storageRepository';

/**
 * Production Google Cloud Firestore repository for project-06e7aa23-67ed-4e16-802.
 * Uses Firestore transactions for atomic quota enforcement to prevent race-condition overuse.
 */
export class FirestoreStorageRepository implements StorageRepository {
  private readonly db: Firestore;

  constructor(projectId: string) {
    this.db = new Firestore({ projectId });
  }

  private userDoc(uid: string) {
    return this.db.collection('users').doc(uid);
  }

  private quotaDoc(uid: string, monthKey: string) {
    return this.userDoc(uid).collection('quotas').doc(monthKey);
  }

  private scriptsCol(uid: string) {
    return this.userDoc(uid).collection('scripts');
  }

  private twoFactorDoc(uid: string) {
    return this.userDoc(uid).collection('security').doc('two_factor');
  }

  private emailVerificationDoc(uid: string) {
    return this.userDoc(uid).collection('security').doc('email_verification');
  }

  private videoJobsCol() {
    return this.db.collection('video_jobs');
  }

  async getUser(uid: string): Promise<UserAccount | null> {
    const snap = await this.userDoc(uid).get();
    if (!snap.exists) return null;
    return snap.data() as UserAccount;
  }

  async getUserByEmail(email: string): Promise<UserAccount | null> {
    const normalized = email.trim().toLowerCase();
    const query = await this.db
      .collection('users')
      .where('email', '==', normalized)
      .limit(1)
      .get();
    if (query.empty) return null;
    return query.docs[0].data() as UserAccount;
  }

  async listAllUsers(limit = 500): Promise<UserAccount[]> {
    const snap = await this.db.collection('users').limit(limit).get();
    return snap.docs
      .map((doc) => doc.data() as UserAccount)
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  async upsertUser(user: UserAccount): Promise<UserAccount> {
    const normalized: UserAccount = {
      ...user,
      email: user.email.trim().toLowerCase()
    };
    await this.userDoc(user.uid).set(normalized, { merge: true });
    return normalized;
  }

  async updateUserPlan(
    uid: string,
    plan: PlanTier,
    provider?: UserAccount['subscriptionProvider'],
    expiresAt?: string | null
  ): Promise<UserAccount | null> {
    const ref = this.userDoc(uid);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const current = snap.data() as UserAccount;
    const updated: UserAccount = {
      ...current,
      plan,
      subscriptionProvider: provider ?? current.subscriptionProvider,
      subscriptionExpiresAt:
        expiresAt !== undefined ? expiresAt : current.subscriptionExpiresAt,
      updatedAt: new Date().toISOString()
    };
    await ref.set(updated, { merge: true });
    return updated;
  }

  async updateUserDisabled(
    uid: string,
    disabled: boolean
  ): Promise<UserAccount | null> {
    const ref = this.userDoc(uid);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const current = snap.data() as UserAccount;
    const updated: UserAccount = {
      ...current,
      disabled,
      updatedAt: new Date().toISOString()
    };
    await ref.set(
      { disabled, updatedAt: updated.updatedAt },
      { merge: true }
    );
    return updated;
  }

  async updateUserCostBudget(
    uid: string,
    params: {
      monthKey: string;
      periodCostCapUsd?: number | null;
      resetPeriodSpend?: boolean;
      nowIso: string;
    }
  ): Promise<UserAccount | null> {
    const ref = this.userDoc(uid);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const current = snap.data() as UserAccount;
    const patch: Record<string, unknown> = {
      creditMonthKey: current.creditMonthKey || params.monthKey,
      updatedAt: params.nowIso
    };
    if (params.periodCostCapUsd !== undefined) {
      patch.periodCostCapUsd =
        params.periodCostCapUsd === null
          ? null
          : roundUsd(params.periodCostCapUsd);
    }
    if (params.resetPeriodSpend) {
      patch.periodSpendUsd = 0;
    }
    await ref.set(patch, { merge: true });
    return {
      ...current,
      ...(patch as Partial<UserAccount>)
    };
  }

  async isUserDeleted(uid: string): Promise<boolean> {
    const snap = await this.db.collection('deleted_users').doc(uid).get();
    return snap.exists;
  }

  async getMonthlyQuota(
    uid: string,
    monthKey: string
  ): Promise<MonthlyQuotaRecord> {
    const snap = await this.quotaDoc(uid, monthKey).get();
    if (snap.exists) {
      return snap.data() as MonthlyQuotaRecord;
    }
    return {
      uid,
      monthKey,
      usedCount: 0,
      updatedAt: new Date().toISOString()
    };
  }

  async setMonthlyQuota(
    uid: string,
    monthKey: string,
    usedCount: number
  ): Promise<MonthlyQuotaRecord> {
    const record: MonthlyQuotaRecord = {
      uid,
      monthKey,
      usedCount: Math.max(0, Math.floor(usedCount)),
      updatedAt: new Date().toISOString()
    };
    await this.quotaDoc(uid, monthKey).set(record, { merge: true });
    return record;
  }

  async reserveMonthlyQuota(
    uid: string,
    monthKey: string,
    limit: number,
    plan: PlanTier
  ): Promise<QuotaReservationResult> {
    const ref = this.quotaDoc(uid, monthKey);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const current = snap.exists
        ? ((snap.data() as MonthlyQuotaRecord).usedCount ?? 0)
        : 0;

      if (current >= limit) {
        return {
          allowed: false,
          usedAfter: current,
          limit,
          plan,
          monthKey
        };
      }

      const nextCount = current + 1;
      tx.set(
        ref,
        {
          uid,
          monthKey,
          usedCount: nextCount,
          updatedAt: new Date().toISOString()
        } satisfies MonthlyQuotaRecord,
        { merge: true }
      );

      return {
        allowed: true,
        usedAfter: nextCount,
        limit,
        plan,
        monthKey
      };
    });
  }

  async releaseMonthlyQuota(uid: string, monthKey: string): Promise<void> {
    const ref = this.quotaDoc(uid, monthKey);
    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return;
      const current = (snap.data() as MonthlyQuotaRecord).usedCount ?? 0;
      if (current <= 0) return;
      tx.set(
        ref,
        {
          usedCount: current - 1,
          updatedAt: new Date().toISOString()
        },
        { merge: true }
      );
    });
  }

  async saveScript(item: GeneratedScriptItem): Promise<GeneratedScriptItem> {
    await this.scriptsCol(item.uid).doc(item.id).set(item);
    return item;
  }

  async listScripts(uid: string, limit = 50): Promise<GeneratedScriptItem[]> {
    const snap = await this.scriptsCol(uid)
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get();
    return snap.docs.map((doc) => doc.data() as GeneratedScriptItem);
  }

  async getScript(
    uid: string,
    scriptId: string
  ): Promise<GeneratedScriptItem | null> {
    const snap = await this.scriptsCol(uid).doc(scriptId).get();
    return snap.exists ? (snap.data() as GeneratedScriptItem) : null;
  }

  async deleteScript(uid: string, scriptId: string): Promise<boolean> {
    const ref = this.scriptsCol(uid).doc(scriptId);
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }

  async getTwoFactorRecord(uid: string): Promise<UserTwoFactorRecord | null> {
    const snap = await this.twoFactorDoc(uid).get();
    if (!snap.exists) return null;
    return snap.data() as UserTwoFactorRecord;
  }

  async saveTwoFactorRecord(
    record: UserTwoFactorRecord
  ): Promise<UserTwoFactorRecord> {
    const normalized: UserTwoFactorRecord = {
      ...record,
      email: record.email.trim().toLowerCase()
    };
    await this.twoFactorDoc(record.uid).set(normalized);
    return normalized;
  }

  async deleteTwoFactorRecord(uid: string): Promise<void> {
    await this.twoFactorDoc(uid).delete();
  }

  async getEmailVerificationRecord(
    uid: string
  ): Promise<EmailVerificationRecord | null> {
    const snap = await this.emailVerificationDoc(uid).get();
    if (!snap.exists) return null;
    return snap.data() as EmailVerificationRecord;
  }

  async saveEmailVerificationRecord(
    record: EmailVerificationRecord
  ): Promise<EmailVerificationRecord> {
    const normalized: EmailVerificationRecord = {
      ...record,
      email: record.email.trim().toLowerCase()
    };
    await this.emailVerificationDoc(record.uid).set(normalized);
    return normalized;
  }

  async deleteEmailVerificationRecord(uid: string): Promise<void> {
    await this.emailVerificationDoc(uid).delete();
  }

  async listAllScriptsForStats(
    limit = 5000
  ): Promise<Array<Pick<GeneratedScriptItem, 'uid' | 'inputType'>>> {
    try {
      const snap = await this.db
        .collectionGroup('scripts')
        .select('uid', 'inputType')
        .limit(limit)
        .get();
      return snap.docs.map((doc) => {
        const data = doc.data() as Partial<GeneratedScriptItem>;
        return {
          uid: data.uid ?? '',
          inputType: data.inputType
        };
      });
    } catch {
      const users = await this.listAllUsers(200);
      const out: Array<Pick<GeneratedScriptItem, 'uid' | 'inputType'>> = [];
      for (const user of users) {
        const snap = await this.scriptsCol(user.uid)
          .select('uid', 'inputType')
          .limit(200)
          .get();
        for (const doc of snap.docs) {
          const data = doc.data() as Partial<GeneratedScriptItem>;
          out.push({ uid: data.uid ?? user.uid, inputType: data.inputType });
          if (out.length >= limit) return out;
        }
      }
      return out;
    }
  }

  async addAdminAuditLog(
    entry: AdminAuditLogRecord
  ): Promise<AdminAuditLogRecord> {
    await this.db.collection('admin_audit_logs').doc(entry.id).set(entry);
    return entry;
  }

  async listAdminAuditLogs(limit = 50): Promise<AdminAuditLogRecord[]> {
    const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)));
    const snap = await this.db
      .collection('admin_audit_logs')
      .orderBy('createdAt', 'desc')
      .limit(safeLimit)
      .get();
    return snap.docs.map((doc) => doc.data() as AdminAuditLogRecord);
  }

  private creditLedgerCol() {
    return this.db.collection('credit_ledger');
  }

  private resolveEffectiveCostCap(
    user: UserAccount | undefined,
    defaultPeriodCostCapUsd?: number | null
  ): number | null {
    if (
      defaultPeriodCostCapUsd === null ||
      defaultPeriodCostCapUsd === undefined
    ) {
      return null;
    }
    if (
      typeof user?.periodCostCapUsd === 'number' &&
      Number.isFinite(user.periodCostCapUsd) &&
      user.periodCostCapUsd >= 0
    ) {
      return roundUsd(user.periodCostCapUsd);
    }
    return roundUsd(defaultPeriodCostCapUsd);
  }

  private resolveCreditState(
    user: UserAccount | undefined,
    monthKey: string,
    defaultAllowance: number,
    defaultPeriodCostCapUsd?: number | null
  ): {
    balance: number;
    planCredits: number;
    bonusCredits: number;
    periodSpendUsd: number;
    periodCostCapUsd: number | null;
    needsPersist: boolean;
    resetDelta: number;
  } {
    const periodCostCapUsd = this.resolveEffectiveCostCap(
      user,
      defaultPeriodCostCapUsd
    );

    if (
      !user ||
      typeof user.creditBalance !== 'number' ||
      !Number.isFinite(user.creditBalance)
    ) {
      const sameMonthSpend =
        user?.creditMonthKey === monthKey &&
        typeof user.periodSpendUsd === 'number' &&
        Number.isFinite(user.periodSpendUsd)
          ? roundUsd(user.periodSpendUsd)
          : 0;
      return {
        balance: defaultAllowance,
        planCredits: defaultAllowance,
        bonusCredits: 0,
        periodSpendUsd: sameMonthSpend,
        periodCostCapUsd,
        needsPersist: true,
        resetDelta: defaultAllowance
      };
    }

    const currentTotal = Math.max(0, Math.floor(user.creditBalance));
    const currentBonus =
      typeof user.bonusCreditBalance === 'number' &&
      Number.isFinite(user.bonusCreditBalance)
        ? Math.max(0, Math.floor(user.bonusCreditBalance))
        : Math.max(
            0,
            currentTotal - (user.monthlyCreditAllowance ?? defaultAllowance)
          );
    const currentPlan =
      typeof user.planCreditBalance === 'number' &&
      Number.isFinite(user.planCreditBalance)
        ? Math.max(0, Math.floor(user.planCreditBalance))
        : Math.max(0, currentTotal - currentBonus);

    if (user.creditMonthKey !== monthKey) {
      const nextPlan = defaultAllowance;
      const nextTotal = nextPlan + currentBonus;
      return {
        balance: nextTotal,
        planCredits: nextPlan,
        bonusCredits: currentBonus,
        periodSpendUsd: 0,
        periodCostCapUsd,
        needsPersist: true,
        resetDelta: nextTotal - currentTotal
      };
    }

    const currentSpendUsd =
      typeof user.periodSpendUsd === 'number' &&
      Number.isFinite(user.periodSpendUsd)
        ? roundUsd(user.periodSpendUsd)
        : 0;

    const needsMigration =
      typeof user.monthlyCreditAllowance !== 'number' ||
      user.monthlyCreditAllowance !== defaultAllowance ||
      typeof user.periodSpendUsd !== 'number' ||
      (periodCostCapUsd !== null &&
        (user.periodCostCapUsd === undefined || user.periodCostCapUsd === null));

    return {
      balance: currentPlan + currentBonus,
      planCredits: currentPlan,
      bonusCredits: currentBonus,
      periodSpendUsd: currentSpendUsd,
      periodCostCapUsd,
      needsPersist: needsMigration,
      resetDelta: 0
    };
  }

  async ensureCreditBalance(
    uid: string,
    monthKey: string,
    defaultAllowance: number,
    nowIso: string,
    defaultPeriodCostCapUsd?: number | null
  ): Promise<{
    balance: number;
    planCredits: number;
    bonusCredits: number;
    monthlyCreditAllowance: number;
    periodSpendUsd: number;
    periodCostCapUsd: number | null;
    monthKey: string;
  }> {
    const ref = this.userDoc(uid);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const user = snap.exists ? (snap.data() as UserAccount) : undefined;
      const resolved = this.resolveCreditState(
        user,
        monthKey,
        defaultAllowance,
        defaultPeriodCostCapUsd
      );

      if (snap.exists && resolved.needsPersist) {
        tx.set(
          ref,
          {
            creditBalance: resolved.balance,
            monthlyCreditAllowance: defaultAllowance,
            planCreditBalance: resolved.planCredits,
            bonusCreditBalance: resolved.bonusCredits,
            periodSpendUsd: resolved.periodSpendUsd,
            periodCostCapUsd: resolved.periodCostCapUsd,
            creditMonthKey: monthKey,
            updatedAt: nowIso
          },
          { merge: true }
        );
        if (resolved.resetDelta !== 0) {
          const entry: CreditLedgerEntry = {
            id: `crd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
            uid,
            delta: resolved.resetDelta,
            reason: 'monthly_reset',
            balanceAfter: resolved.balance,
            metadata: { monthKey, monthlyCreditAllowance: defaultAllowance },
            createdAt: nowIso
          };
          tx.set(this.creditLedgerCol().doc(entry.id), entry);
        }
      }

      return {
        balance: resolved.balance,
        planCredits: resolved.planCredits,
        bonusCredits: resolved.bonusCredits,
        monthlyCreditAllowance: defaultAllowance,
        periodSpendUsd: resolved.periodSpendUsd,
        periodCostCapUsd: resolved.periodCostCapUsd,
        monthKey
      };
    });
  }

  async chargeCreditsTx(input: CreditChargeInput): Promise<CreditChargeResult> {
    const amount = Math.max(0, Math.floor(input.amount));
    const taskCostUsd = roundUsd(input.estimatedCostUsd ?? 0);
    const userRef = this.userDoc(input.uid);

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      const user = snap.exists ? (snap.data() as UserAccount) : undefined;
      const resolved = this.resolveCreditState(
        user,
        input.monthKey,
        input.defaultAllowance,
        input.defaultPeriodCostCapUsd
      );

      if (snap.exists && resolved.needsPersist && resolved.resetDelta !== 0) {
        const grantEntry: CreditLedgerEntry = {
          id: `crd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          uid: input.uid,
          delta: resolved.resetDelta,
          reason: 'monthly_reset',
          balanceAfter: resolved.balance,
          metadata: {
            monthKey: input.monthKey,
            monthlyCreditAllowance: input.defaultAllowance
          },
          createdAt: input.nowIso
        };
        tx.set(this.creditLedgerCol().doc(grantEntry.id), grantEntry);
      }

      // Gate 1: Credit Wallet balance check
      if (resolved.balance < amount) {
        if (snap.exists && resolved.needsPersist) {
          tx.set(
            userRef,
            {
              creditBalance: resolved.balance,
              monthlyCreditAllowance: input.defaultAllowance,
              planCreditBalance: resolved.planCredits,
              bonusCreditBalance: resolved.bonusCredits,
              periodSpendUsd: resolved.periodSpendUsd,
              periodCostCapUsd: resolved.periodCostCapUsd,
              creditMonthKey: input.monthKey,
              updatedAt: input.nowIso
            },
            { merge: true }
          );
        }
        return {
          allowed: false,
          blockReason: 'INSUFFICIENT_CREDITS',
          balanceBefore: resolved.balance,
          balanceAfter: resolved.balance,
          planCreditsAfter: resolved.planCredits,
          bonusCreditsAfter: resolved.bonusCredits,
          periodSpendUsdBefore: resolved.periodSpendUsd,
          periodSpendUsdAfter: resolved.periodSpendUsd,
          periodCostCapUsd: resolved.periodCostCapUsd,
          required: amount
        };
      }

      // Gate 2: PRO cycle Hard Cost Cap check (periodSpendUsd + taskCostUsd <= periodCostCapUsd)
      if (
        input.enforceCostCap &&
        resolved.periodCostCapUsd !== null &&
        roundUsd(resolved.periodSpendUsd + taskCostUsd) >
          resolved.periodCostCapUsd + 1e-9
      ) {
        if (snap.exists && resolved.needsPersist) {
          tx.set(
            userRef,
            {
              creditBalance: resolved.balance,
              monthlyCreditAllowance: input.defaultAllowance,
              planCreditBalance: resolved.planCredits,
              bonusCreditBalance: resolved.bonusCredits,
              periodSpendUsd: resolved.periodSpendUsd,
              periodCostCapUsd: resolved.periodCostCapUsd,
              creditMonthKey: input.monthKey,
              updatedAt: input.nowIso
            },
            { merge: true }
          );
        }
        return {
          allowed: false,
          blockReason: 'COST_CAP_EXCEEDED',
          balanceBefore: resolved.balance,
          balanceAfter: resolved.balance,
          planCreditsAfter: resolved.planCredits,
          bonusCreditsAfter: resolved.bonusCredits,
          periodSpendUsdBefore: resolved.periodSpendUsd,
          periodSpendUsdAfter: resolved.periodSpendUsd,
          periodCostCapUsd: resolved.periodCostCapUsd,
          required: amount
        };
      }

      const spendFromPlan = Math.min(resolved.planCredits, amount);
      const spendFromBonus = amount - spendFromPlan;
      const nextPlan = resolved.planCredits - spendFromPlan;
      const nextBonus = resolved.bonusCredits - spendFromBonus;
      const nextBalance = nextPlan + nextBonus;
      const nextPeriodSpendUsd = roundUsd(resolved.periodSpendUsd + taskCostUsd);

      tx.set(
        userRef,
        {
          creditBalance: nextBalance,
          monthlyCreditAllowance: input.defaultAllowance,
          planCreditBalance: nextPlan,
          bonusCreditBalance: nextBonus,
          periodSpendUsd: nextPeriodSpendUsd,
          periodCostCapUsd: resolved.periodCostCapUsd,
          creditMonthKey: input.monthKey,
          updatedAt: input.nowIso
        },
        { merge: true }
      );

      const ledgerEntry: CreditLedgerEntry = {
        id: `crd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        uid: input.uid,
        delta: -amount,
        reason: input.reason,
        balanceAfter: nextBalance,
        ...(input.estimatedCostUsd !== undefined
          ? { estimatedCostUsd: taskCostUsd }
          : {}),
        ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
        ...(input.inputBytes !== undefined ? { inputBytes: input.inputBytes } : {}),
        ...(input.metadata ? { metadata: input.metadata } : {}),
        createdAt: input.nowIso
      };
      tx.set(this.creditLedgerCol().doc(ledgerEntry.id), ledgerEntry);

      return {
        allowed: true,
        balanceBefore: resolved.balance,
        balanceAfter: nextBalance,
        planCreditsAfter: nextPlan,
        bonusCreditsAfter: nextBonus,
        periodSpendUsdBefore: resolved.periodSpendUsd,
        periodSpendUsdAfter: nextPeriodSpendUsd,
        periodCostCapUsd: resolved.periodCostCapUsd,
        required: amount,
        ledgerEntry
      };
    });
  }

  async refundCreditsTx(input: CreditRefundInput): Promise<{
    balanceAfter: number;
    planCreditsAfter: number;
    bonusCreditsAfter: number;
    periodSpendUsdAfter: number;
    periodCostCapUsd: number | null;
    ledgerEntry: CreditLedgerEntry;
  }> {
    const amount = Math.max(0, Math.floor(input.amount));
    const refundCostUsd = roundUsd(input.estimatedCostUsd ?? 0);
    const userRef = this.userDoc(input.uid);

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      const user = snap.exists ? (snap.data() as UserAccount) : undefined;
      const resolved = this.resolveCreditState(
        user,
        input.monthKey,
        input.defaultAllowance,
        input.defaultPeriodCostCapUsd
      );

      const planRoom = Math.max(0, input.defaultAllowance - resolved.planCredits);
      const restorePlan = Math.min(planRoom, amount);
      const restoreBonus = amount - restorePlan;
      const nextPlan = resolved.planCredits + restorePlan;
      const nextBonus = resolved.bonusCredits + restoreBonus;
      const nextBalance = nextPlan + nextBonus;
      const nextPeriodSpendUsd = roundUsd(
        Math.max(0, resolved.periodSpendUsd - refundCostUsd)
      );

      tx.set(
        userRef,
        {
          creditBalance: nextBalance,
          monthlyCreditAllowance: input.defaultAllowance,
          planCreditBalance: nextPlan,
          bonusCreditBalance: nextBonus,
          periodSpendUsd: nextPeriodSpendUsd,
          periodCostCapUsd: resolved.periodCostCapUsd,
          creditMonthKey: input.monthKey,
          updatedAt: input.nowIso
        },
        { merge: true }
      );

      const ledgerEntry: CreditLedgerEntry = {
        id: `crd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        uid: input.uid,
        delta: amount,
        reason: input.reason,
        balanceAfter: nextBalance,
        ...(refundCostUsd > 0 ? { estimatedCostUsd: -refundCostUsd } : {}),
        ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
        ...(input.inputBytes !== undefined ? { inputBytes: input.inputBytes } : {}),
        ...(input.metadata ? { metadata: input.metadata } : {}),
        createdAt: input.nowIso
      };
      tx.set(this.creditLedgerCol().doc(ledgerEntry.id), ledgerEntry);

      return {
        balanceAfter: nextBalance,
        planCreditsAfter: nextPlan,
        bonusCreditsAfter: nextBonus,
        periodSpendUsdAfter: nextPeriodSpendUsd,
        periodCostCapUsd: resolved.periodCostCapUsd,
        ledgerEntry
      };
    });
  }

  async adjustCreditsTx(input: CreditAdjustInput): Promise<CreditAdjustResult> {
    const amount = Math.max(0, Math.floor(input.amount));
    const userRef = this.userDoc(input.uid);

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      const user = snap.exists ? (snap.data() as UserAccount) : undefined;
      const resolved = this.resolveCreditState(
        user,
        input.monthKey,
        input.defaultAllowance,
        input.defaultPeriodCostCapUsd
      );

      let nextPlan = resolved.planCredits;
      let nextBonus = resolved.bonusCredits;

      if (input.mode === 'add') {
        nextBonus = resolved.bonusCredits + amount;
      } else if (input.mode === 'subtract') {
        if (amount > resolved.balance) {
          return {
            allowed: false,
            balanceBefore: resolved.balance,
            balanceAfter: resolved.balance,
            planCreditsAfter: resolved.planCredits,
            bonusCreditsAfter: resolved.bonusCredits,
            periodSpendUsd: resolved.periodSpendUsd,
            periodCostCapUsd: resolved.periodCostCapUsd,
            delta: 0
          };
        }
        const fromBonus = Math.min(resolved.bonusCredits, amount);
        const fromPlan = amount - fromBonus;
        nextBonus = resolved.bonusCredits - fromBonus;
        nextPlan = resolved.planCredits - fromPlan;
      } else if (input.mode === 'set') {
        nextPlan = Math.min(amount, input.defaultAllowance);
        nextBonus = Math.max(0, amount - nextPlan);
      } else if (input.mode === 'reset') {
        nextPlan = input.defaultAllowance;
        nextBonus = 0;
      }

      const nextBalance = nextPlan + nextBonus;
      const delta = nextBalance - resolved.balance;

      tx.set(
        userRef,
        {
          creditBalance: nextBalance,
          monthlyCreditAllowance: input.defaultAllowance,
          planCreditBalance: nextPlan,
          bonusCreditBalance: nextBonus,
          periodSpendUsd: resolved.periodSpendUsd,
          periodCostCapUsd: resolved.periodCostCapUsd,
          creditMonthKey: input.monthKey,
          updatedAt: input.nowIso
        },
        { merge: true }
      );

      const ledgerEntry: CreditLedgerEntry = {
        id: `crd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        uid: input.uid,
        delta,
        reason: input.reason,
        balanceAfter: nextBalance,
        ...(input.metadata ? { metadata: input.metadata } : {}),
        createdAt: input.nowIso
      };
      tx.set(this.creditLedgerCol().doc(ledgerEntry.id), ledgerEntry);

      return {
        allowed: true,
        balanceBefore: resolved.balance,
        balanceAfter: nextBalance,
        planCreditsAfter: nextPlan,
        bonusCreditsAfter: nextBonus,
        periodSpendUsd: resolved.periodSpendUsd,
        periodCostCapUsd: resolved.periodCostCapUsd,
        delta,
        ledgerEntry
      };
    });
  }

  async recordCreditTelemetry(
    input: CreditTelemetryRecordInput
  ): Promise<{
    ledgerEntry: CreditLedgerEntry;
    periodSpendUsdAfter: number;
  }> {
    const taskCostUsd = roundUsd(input.estimatedCostUsd ?? 0);
    const userRef = this.userDoc(input.uid);

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      const user = snap.exists ? (snap.data() as UserAccount) : undefined;
      const prevSpend =
        user &&
        user.creditMonthKey === input.monthKey &&
        typeof user.periodSpendUsd === 'number' &&
        Number.isFinite(user.periodSpendUsd)
          ? roundUsd(user.periodSpendUsd)
          : 0;
      const nextPeriodSpendUsd = roundUsd(prevSpend + taskCostUsd);

      if (snap.exists) {
        tx.set(
          userRef,
          {
            creditMonthKey: input.monthKey,
            periodSpendUsd: nextPeriodSpendUsd,
            updatedAt: input.nowIso
          },
          { merge: true }
        );
      }

      const entry: CreditLedgerEntry = {
        id: `crd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        uid: input.uid,
        delta: 0,
        reason: input.reason,
        balanceAfter: input.balanceAfter,
        ...(input.estimatedCostUsd !== undefined
          ? { estimatedCostUsd: taskCostUsd }
          : {}),
        ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
        ...(input.inputBytes !== undefined ? { inputBytes: input.inputBytes } : {}),
        metadata: {
          ...(input.metadata ?? {}),
          periodSpendUsdAfter: nextPeriodSpendUsd
        },
        createdAt: input.nowIso
      };
      tx.set(this.creditLedgerCol().doc(entry.id), entry);

      return {
        ledgerEntry: entry,
        periodSpendUsdAfter: nextPeriodSpendUsd
      };
    });
  }

  async listCreditLedger(uid: string, limit = 50): Promise<CreditLedgerEntry[]> {
    const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)));
    // Query by single-field `uid` index (no composite index required) and sort newest-first in JS
    const snap = await this.creditLedgerCol()
      .where('uid', '==', uid)
      .limit(Math.max(safeLimit * 4, 200))
      .get();
    return snap.docs
      .map((doc) => doc.data() as CreditLedgerEntry)
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .slice(0, safeLimit);
  }

  async listRecentCreditLedger(
    sinceIso: string,
    limit = 500
  ): Promise<CreditLedgerEntry[]> {
    const safeLimit = Math.min(1000, Math.max(1, Math.floor(limit)));
    // Single-field inequality + orderBy on `createdAt` requires no composite index
    const snap = await this.creditLedgerCol()
      .where('createdAt', '>=', sinceIso)
      .orderBy('createdAt', 'desc')
      .limit(safeLimit)
      .get();
    return snap.docs.map((doc) => doc.data() as CreditLedgerEntry);
  }

  async saveVideoJob(job: VideoJobRecord): Promise<VideoJobRecord> {
    await this.videoJobsCol().doc(job.id).set(job);
    return job;
  }

  async getVideoJob(jobId: string): Promise<VideoJobRecord | null> {
    const snap = await this.videoJobsCol().doc(jobId).get();
    if (!snap.exists) return null;
    return snap.data() as VideoJobRecord;
  }

  async claimVideoJobForProcessing(
    jobId: string,
    uid: string,
    nowIso: string
  ): Promise<VideoJobRecord | null> {
    const ref = this.videoJobsCol().doc(jobId);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const existing = snap.data() as VideoJobRecord;
      if (existing.uid !== uid || existing.status !== 'queued') {
        return null;
      }
      const updated: VideoJobRecord = {
        ...existing,
        status: 'processing',
        stage: 'probing',
        progressPercent: Math.max(existing.progressPercent, 15),
        startedAt: existing.startedAt ?? nowIso,
        updatedAt: nowIso
      };
      tx.set(ref, updated, { merge: true });
      return updated;
    });
  }

  async updateVideoJob(
    jobId: string,
    patch: Partial<VideoJobRecord>
  ): Promise<VideoJobRecord | null> {
    const ref = this.videoJobsCol().doc(jobId);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const existing = snap.data() as VideoJobRecord;
    const cleanedPatch: Record<string, unknown> = {
      updatedAt: patch.updatedAt ?? new Date().toISOString()
    };
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'id' || key === 'uid' || value === undefined) continue;
      cleanedPatch[key] = value;
    }
    await ref.set(cleanedPatch, { merge: true });
    return {
      ...existing,
      ...(cleanedPatch as Partial<VideoJobRecord>)
    };
  }

  async failVideoJobIfNotTerminal(
    jobId: string,
    uid: string,
    patch: Partial<VideoJobRecord>
  ): Promise<{ transitioned: boolean; job: VideoJobRecord | null }> {
    const ref = this.videoJobsCol().doc(jobId);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        return { transitioned: false, job: null };
      }
      const existing = snap.data() as VideoJobRecord;
      if (existing.uid !== uid) {
        return { transitioned: false, job: null };
      }
      if (existing.status === 'completed' || existing.status === 'failed') {
        return { transitioned: false, job: existing };
      }
      const cleanedPatch: Record<string, unknown> = {
        status: 'failed',
        stage: 'failed',
        updatedAt: patch.updatedAt ?? new Date().toISOString()
      };
      for (const [key, value] of Object.entries(patch)) {
        if (key === 'id' || key === 'uid' || value === undefined) continue;
        cleanedPatch[key] = value;
      }
      tx.set(ref, cleanedPatch, { merge: true });
      return {
        transitioned: true,
        job: {
          ...existing,
          ...(cleanedPatch as Partial<VideoJobRecord>),
          status: 'failed',
          stage: 'failed'
        }
      };
    });
  }

  async listVideoJobsByUser(
    uid: string,
    limit = 30
  ): Promise<VideoJobRecord[]> {
    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));
    // Single-field `uid` index only (no composite index required), sorted newest-first in JS
    const snap = await this.videoJobsCol()
      .where('uid', '==', uid)
      .limit(Math.max(safeLimit * 3, 100))
      .get();
    return snap.docs
      .map((doc) => doc.data() as VideoJobRecord)
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .slice(0, safeLimit);
  }

  async deleteAllUserData(uid: string): Promise<void> {
    const [scriptsSnap, quotasSnap, securitySnap, ledgerSnap, videoJobsSnap] =
      await Promise.all([
        this.scriptsCol(uid).get(),
        this.userDoc(uid).collection('quotas').get(),
        this.userDoc(uid).collection('security').get(),
        this.creditLedgerCol().where('uid', '==', uid).limit(250).get(),
        this.videoJobsCol().where('uid', '==', uid).limit(250).get()
      ]);

    const refsToDelete = [
      ...scriptsSnap.docs.map((doc) => doc.ref),
      ...quotasSnap.docs.map((doc) => doc.ref),
      ...securitySnap.docs.map((doc) => doc.ref),
      ...ledgerSnap.docs.map((doc) => doc.ref),
      ...videoJobsSnap.docs.map((doc) => doc.ref),
      this.userDoc(uid)
    ];

    const BATCH_LIMIT = 400;
    for (let i = 0; i < refsToDelete.length; i += BATCH_LIMIT) {
      const chunk = refsToDelete.slice(i, i + BATCH_LIMIT);
      const batch = this.db.batch();
      chunk.forEach((ref) => batch.delete(ref));
      if (i + BATCH_LIMIT >= refsToDelete.length) {
        batch.set(this.db.collection('deleted_users').doc(uid), {
          deletedAt: new Date().toISOString()
        });
      }
      await batch.commit();
    }
  }
}
