import crypto from 'node:crypto';
import {
  AdminAuditLogRecord,
  CreditLedgerEntry,
  EmailVerificationRecord,
  GeneratedScriptItem,
  MonthlyQuotaRecord,
  PlanTier,
  UserAccount,
  UserTwoFactorRecord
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
 * In-memory transactional repository used for local development and automated QA tests.
 * Mirrors the exact contract and atomicity semantics of FirestoreStorageRepository.
 */
export class MemoryStorageRepository implements StorageRepository {
  private readonly users = new Map<string, UserAccount>();
  private readonly deletedUsers = new Set<string>();
  private readonly quotas = new Map<string, MonthlyQuotaRecord>();
  private readonly scripts = new Map<string, GeneratedScriptItem[]>();
  private readonly twoFactorRecords = new Map<string, UserTwoFactorRecord>();
  private readonly emailVerificationRecords = new Map<
    string,
    EmailVerificationRecord
  >();
  private readonly adminAuditLogs: AdminAuditLogRecord[] = [];
  private readonly creditLedger: CreditLedgerEntry[] = [];

  private quotaKey(uid: string, monthKey: string): string {
    return `${uid}::${monthKey}`;
  }

  private resolveCreditState(
    user: UserAccount | undefined,
    monthKey: string,
    defaultAllowance: number
  ): {
    balance: number;
    planCredits: number;
    bonusCredits: number;
    needsPersist: boolean;
    resetDelta: number;
  } {
    if (
      !user ||
      typeof user.creditBalance !== 'number' ||
      !Number.isFinite(user.creditBalance)
    ) {
      return {
        balance: defaultAllowance,
        planCredits: defaultAllowance,
        bonusCredits: 0,
        needsPersist: true,
        resetDelta: defaultAllowance
      };
    }

    const currentTotal = Math.max(0, Math.floor(user.creditBalance));
    const currentBonus =
      typeof user.bonusCreditBalance === 'number' &&
      Number.isFinite(user.bonusCreditBalance)
        ? Math.max(0, Math.floor(user.bonusCreditBalance))
        : Math.max(0, currentTotal - (user.monthlyCreditAllowance ?? defaultAllowance));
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
        needsPersist: true,
        resetDelta: nextTotal - currentTotal
      };
    }

    const needsAllowanceMigration =
      typeof user.monthlyCreditAllowance !== 'number' ||
      user.monthlyCreditAllowance !== defaultAllowance;

    return {
      balance: currentPlan + currentBonus,
      planCredits: currentPlan,
      bonusCredits: currentBonus,
      needsPersist: needsAllowanceMigration,
      resetDelta: 0
    };
  }

  async getUser(uid: string): Promise<UserAccount | null> {
    return this.users.get(uid) ?? null;
  }

  async getUserByEmail(email: string): Promise<UserAccount | null> {
    const normalized = email.trim().toLowerCase();
    for (const user of this.users.values()) {
      if (user.email.toLowerCase() === normalized) {
        return user;
      }
    }
    return null;
  }

  async listAllUsers(limit = 500): Promise<UserAccount[]> {
    return Array.from(this.users.values())
      .map((u) => ({ ...u }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .slice(0, limit);
  }

  async upsertUser(user: UserAccount): Promise<UserAccount> {
    this.deletedUsers.delete(user.uid);
    const existing = this.users.get(user.uid);
    const merged: UserAccount = {
      ...existing,
      ...user,
      creditBalance:
        user.creditBalance !== undefined
          ? user.creditBalance
          : existing?.creditBalance,
      monthlyCreditAllowance:
        user.monthlyCreditAllowance !== undefined
          ? user.monthlyCreditAllowance
          : existing?.monthlyCreditAllowance,
      planCreditBalance:
        user.planCreditBalance !== undefined
          ? user.planCreditBalance
          : existing?.planCreditBalance,
      bonusCreditBalance:
        user.bonusCreditBalance !== undefined
          ? user.bonusCreditBalance
          : existing?.bonusCreditBalance,
      creditMonthKey:
        user.creditMonthKey !== undefined
          ? user.creditMonthKey
          : existing?.creditMonthKey
    };
    this.users.set(user.uid, merged);
    return { ...merged };
  }

  async updateUserPlan(
    uid: string,
    plan: PlanTier,
    provider?: UserAccount['subscriptionProvider'],
    expiresAt?: string | null
  ): Promise<UserAccount | null> {
    const existing = this.users.get(uid);
    if (!existing) return null;
    const updated: UserAccount = {
      ...existing,
      plan,
      subscriptionProvider: provider ?? existing.subscriptionProvider,
      subscriptionExpiresAt:
        expiresAt !== undefined ? expiresAt : existing.subscriptionExpiresAt,
      updatedAt: new Date().toISOString()
    };
    this.users.set(uid, updated);
    return { ...updated };
  }

  async updateUserDisabled(
    uid: string,
    disabled: boolean
  ): Promise<UserAccount | null> {
    const existing = this.users.get(uid);
    if (!existing) return null;
    const updated: UserAccount = {
      ...existing,
      disabled,
      updatedAt: new Date().toISOString()
    };
    this.users.set(uid, updated);
    return { ...updated };
  }

  async isUserDeleted(uid: string): Promise<boolean> {
    return this.deletedUsers.has(uid);
  }

  async getMonthlyQuota(
    uid: string,
    monthKey: string
  ): Promise<MonthlyQuotaRecord> {
    const key = this.quotaKey(uid, monthKey);
    const existing = this.quotas.get(key);
    if (existing) return { ...existing };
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
    const key = this.quotaKey(uid, monthKey);
    const record: MonthlyQuotaRecord = {
      uid,
      monthKey,
      usedCount: Math.max(0, Math.floor(usedCount)),
      updatedAt: new Date().toISOString()
    };
    this.quotas.set(key, record);
    return { ...record };
  }

  async reserveMonthlyQuota(
    uid: string,
    monthKey: string,
    limit: number,
    plan: PlanTier
  ): Promise<QuotaReservationResult> {
    const key = this.quotaKey(uid, monthKey);
    const current = this.quotas.get(key)?.usedCount ?? 0;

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
    this.quotas.set(key, {
      uid,
      monthKey,
      usedCount: nextCount,
      updatedAt: new Date().toISOString()
    });

    return {
      allowed: true,
      usedAfter: nextCount,
      limit,
      plan,
      monthKey
    };
  }

  async releaseMonthlyQuota(uid: string, monthKey: string): Promise<void> {
    const key = this.quotaKey(uid, monthKey);
    const current = this.quotas.get(key);
    if (!current || current.usedCount <= 0) return;
    this.quotas.set(key, {
      ...current,
      usedCount: current.usedCount - 1,
      updatedAt: new Date().toISOString()
    });
  }

  async ensureCreditBalance(
    uid: string,
    monthKey: string,
    defaultAllowance: number,
    nowIso: string
  ): Promise<{
    balance: number;
    planCredits: number;
    bonusCredits: number;
    monthlyCreditAllowance: number;
    monthKey: string;
  }> {
    const existing = this.users.get(uid);
    const resolved = this.resolveCreditState(
      existing,
      monthKey,
      defaultAllowance
    );

    if (existing && resolved.needsPersist) {
      this.users.set(uid, {
        ...existing,
        creditBalance: resolved.balance,
        monthlyCreditAllowance: defaultAllowance,
        planCreditBalance: resolved.planCredits,
        bonusCreditBalance: resolved.bonusCredits,
        creditMonthKey: monthKey,
        updatedAt: nowIso
      });
      if (resolved.resetDelta !== 0) {
        this.creditLedger.unshift({
          id: `crd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          uid,
          delta: resolved.resetDelta,
          reason: 'monthly_reset',
          balanceAfter: resolved.balance,
          metadata: { monthKey, monthlyCreditAllowance: defaultAllowance },
          createdAt: nowIso
        });
      }
    }

    return {
      balance: resolved.balance,
      planCredits: resolved.planCredits,
      bonusCredits: resolved.bonusCredits,
      monthlyCreditAllowance: defaultAllowance,
      monthKey
    };
  }

  async chargeCreditsTx(input: CreditChargeInput): Promise<CreditChargeResult> {
    const amount = Math.max(0, Math.floor(input.amount));
    const existing = this.users.get(input.uid);
    const resolved = this.resolveCreditState(
      existing,
      input.monthKey,
      input.defaultAllowance
    );

    if (existing && resolved.needsPersist && resolved.resetDelta !== 0) {
      this.creditLedger.unshift({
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
      });
    }

    if (resolved.balance < amount) {
      if (existing && resolved.needsPersist) {
        this.users.set(input.uid, {
          ...existing,
          creditBalance: resolved.balance,
          monthlyCreditAllowance: input.defaultAllowance,
          planCreditBalance: resolved.planCredits,
          bonusCreditBalance: resolved.bonusCredits,
          creditMonthKey: input.monthKey,
          updatedAt: input.nowIso
        });
      }
      return {
        allowed: false,
        balanceBefore: resolved.balance,
        balanceAfter: resolved.balance,
        planCreditsAfter: resolved.planCredits,
        bonusCreditsAfter: resolved.bonusCredits,
        required: amount
      };
    }

    // Spend monthly plan credits first, then bonus/top-up credits
    const spendFromPlan = Math.min(resolved.planCredits, amount);
    const spendFromBonus = amount - spendFromPlan;
    const nextPlan = resolved.planCredits - spendFromPlan;
    const nextBonus = resolved.bonusCredits - spendFromBonus;
    const nextBalance = nextPlan + nextBonus;

    if (existing) {
      this.users.set(input.uid, {
        ...existing,
        creditBalance: nextBalance,
        monthlyCreditAllowance: input.defaultAllowance,
        planCreditBalance: nextPlan,
        bonusCreditBalance: nextBonus,
        creditMonthKey: input.monthKey,
        updatedAt: input.nowIso
      });
    }

    const ledgerEntry: CreditLedgerEntry = {
      id: `crd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      uid: input.uid,
      delta: -amount,
      reason: input.reason,
      balanceAfter: nextBalance,
      ...(input.estimatedCostUsd !== undefined
        ? { estimatedCostUsd: input.estimatedCostUsd }
        : {}),
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
      ...(input.inputBytes !== undefined ? { inputBytes: input.inputBytes } : {}),
      ...(input.metadata ? { metadata: { ...input.metadata } } : {}),
      createdAt: input.nowIso
    };
    this.creditLedger.unshift(ledgerEntry);

    return {
      allowed: true,
      balanceBefore: resolved.balance,
      balanceAfter: nextBalance,
      planCreditsAfter: nextPlan,
      bonusCreditsAfter: nextBonus,
      required: amount,
      ledgerEntry: { ...ledgerEntry }
    };
  }

  async refundCreditsTx(input: CreditRefundInput): Promise<{
    balanceAfter: number;
    planCreditsAfter: number;
    bonusCreditsAfter: number;
    ledgerEntry: CreditLedgerEntry;
  }> {
    const amount = Math.max(0, Math.floor(input.amount));
    const existing = this.users.get(input.uid);
    const resolved = this.resolveCreditState(
      existing,
      input.monthKey,
      input.defaultAllowance
    );

    const planRoom = Math.max(0, input.defaultAllowance - resolved.planCredits);
    const restorePlan = Math.min(planRoom, amount);
    const restoreBonus = amount - restorePlan;
    const nextPlan = resolved.planCredits + restorePlan;
    const nextBonus = resolved.bonusCredits + restoreBonus;
    const nextBalance = nextPlan + nextBonus;

    if (existing) {
      this.users.set(input.uid, {
        ...existing,
        creditBalance: nextBalance,
        monthlyCreditAllowance: input.defaultAllowance,
        planCreditBalance: nextPlan,
        bonusCreditBalance: nextBonus,
        creditMonthKey: input.monthKey,
        updatedAt: input.nowIso
      });
    }

    const ledgerEntry: CreditLedgerEntry = {
      id: `crd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      uid: input.uid,
      delta: amount,
      reason: input.reason,
      balanceAfter: nextBalance,
      ...(input.estimatedCostUsd !== undefined
        ? { estimatedCostUsd: input.estimatedCostUsd }
        : {}),
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
      ...(input.inputBytes !== undefined ? { inputBytes: input.inputBytes } : {}),
      ...(input.metadata ? { metadata: { ...input.metadata } } : {}),
      createdAt: input.nowIso
    };
    this.creditLedger.unshift(ledgerEntry);

    return {
      balanceAfter: nextBalance,
      planCreditsAfter: nextPlan,
      bonusCreditsAfter: nextBonus,
      ledgerEntry: { ...ledgerEntry }
    };
  }

  async adjustCreditsTx(input: CreditAdjustInput): Promise<CreditAdjustResult> {
    const amount = Math.max(0, Math.floor(input.amount));
    const existing = this.users.get(input.uid);
    const resolved = this.resolveCreditState(
      existing,
      input.monthKey,
      input.defaultAllowance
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

    if (existing) {
      this.users.set(input.uid, {
        ...existing,
        creditBalance: nextBalance,
        monthlyCreditAllowance: input.defaultAllowance,
        planCreditBalance: nextPlan,
        bonusCreditBalance: nextBonus,
        creditMonthKey: input.monthKey,
        updatedAt: input.nowIso
      });
    }

    const ledgerEntry: CreditLedgerEntry = {
      id: `crd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      uid: input.uid,
      delta,
      reason: input.reason,
      balanceAfter: nextBalance,
      ...(input.metadata ? { metadata: { ...input.metadata } } : {}),
      createdAt: input.nowIso
    };
    this.creditLedger.unshift(ledgerEntry);

    return {
      allowed: true,
      balanceBefore: resolved.balance,
      balanceAfter: nextBalance,
      planCreditsAfter: nextPlan,
      bonusCreditsAfter: nextBonus,
      delta,
      ledgerEntry: { ...ledgerEntry }
    };
  }

  async recordCreditTelemetry(
    input: CreditTelemetryRecordInput
  ): Promise<CreditLedgerEntry> {
    const entry: CreditLedgerEntry = {
      id: `crd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      uid: input.uid,
      delta: 0,
      reason: input.reason,
      balanceAfter: input.balanceAfter,
      ...(input.estimatedCostUsd !== undefined
        ? { estimatedCostUsd: input.estimatedCostUsd }
        : {}),
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
      ...(input.inputBytes !== undefined ? { inputBytes: input.inputBytes } : {}),
      ...(input.metadata ? { metadata: { ...input.metadata } } : {}),
      createdAt: input.nowIso
    };
    this.creditLedger.unshift(entry);
    return { ...entry };
  }

  async listCreditLedger(uid: string, limit = 50): Promise<CreditLedgerEntry[]> {
    const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)));
    return this.creditLedger
      .filter((entry) => entry.uid === uid)
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, safeLimit)
      .map((entry) => ({
        ...entry,
        ...(entry.metadata ? { metadata: { ...entry.metadata } } : {})
      }));
  }

  async saveScript(item: GeneratedScriptItem): Promise<GeneratedScriptItem> {
    const list = this.scripts.get(item.uid) ?? [];
    const copy = { ...item };
    list.unshift(copy);
    this.scripts.set(item.uid, list);
    return copy;
  }

  async listScripts(uid: string, limit = 50): Promise<GeneratedScriptItem[]> {
    const list = this.scripts.get(uid) ?? [];
    return list.slice(0, limit).map((item) => ({ ...item }));
  }

  async listAllScriptsForStats(
    limit = 5000
  ): Promise<Array<Pick<GeneratedScriptItem, 'uid' | 'inputType'>>> {
    const all: Array<Pick<GeneratedScriptItem, 'uid' | 'inputType'>> = [];
    for (const items of this.scripts.values()) {
      for (const item of items) {
        all.push({ uid: item.uid, inputType: item.inputType });
        if (all.length >= limit) {
          return all;
        }
      }
    }
    return all;
  }

  async getScript(
    uid: string,
    scriptId: string
  ): Promise<GeneratedScriptItem | null> {
    const list = this.scripts.get(uid) ?? [];
    const found = list.find((item) => item.id === scriptId);
    return found ? { ...found } : null;
  }

  async deleteScript(uid: string, scriptId: string): Promise<boolean> {
    const list = this.scripts.get(uid) ?? [];
    const next = list.filter((item) => item.id !== scriptId);
    if (next.length === list.length) return false;
    this.scripts.set(uid, next);
    return true;
  }

  async getTwoFactorRecord(uid: string): Promise<UserTwoFactorRecord | null> {
    const existing = this.twoFactorRecords.get(uid);
    if (!existing) return null;
    return {
      ...existing,
      recoveryCodes: existing.recoveryCodes.map((code) => ({ ...code }))
    };
  }

  async saveTwoFactorRecord(
    record: UserTwoFactorRecord
  ): Promise<UserTwoFactorRecord> {
    const copy: UserTwoFactorRecord = {
      ...record,
      email: record.email.trim().toLowerCase(),
      recoveryCodes: record.recoveryCodes.map((code) => ({ ...code }))
    };
    this.twoFactorRecords.set(record.uid, copy);
    return {
      ...copy,
      recoveryCodes: copy.recoveryCodes.map((code) => ({ ...code }))
    };
  }

  async deleteTwoFactorRecord(uid: string): Promise<void> {
    this.twoFactorRecords.delete(uid);
  }

  async getEmailVerificationRecord(
    uid: string
  ): Promise<EmailVerificationRecord | null> {
    const existing = this.emailVerificationRecords.get(uid);
    return existing ? { ...existing } : null;
  }

  async saveEmailVerificationRecord(
    record: EmailVerificationRecord
  ): Promise<EmailVerificationRecord> {
    const copy: EmailVerificationRecord = {
      ...record,
      email: record.email.trim().toLowerCase()
    };
    this.emailVerificationRecords.set(record.uid, copy);
    return { ...copy };
  }

  async deleteEmailVerificationRecord(uid: string): Promise<void> {
    this.emailVerificationRecords.delete(uid);
  }

  async addAdminAuditLog(
    entry: AdminAuditLogRecord
  ): Promise<AdminAuditLogRecord> {
    const copy: AdminAuditLogRecord = {
      ...entry,
      changes: { ...entry.changes }
    };
    this.adminAuditLogs.unshift(copy);
    return { ...copy, changes: { ...copy.changes } };
  }

  async listAdminAuditLogs(limit = 50): Promise<AdminAuditLogRecord[]> {
    const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)));
    return this.adminAuditLogs
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, safeLimit)
      .map((item) => ({ ...item, changes: { ...item.changes } }));
  }

  async deleteAllUserData(uid: string): Promise<void> {
    this.users.delete(uid);
    this.scripts.delete(uid);
    this.twoFactorRecords.delete(uid);
    this.emailVerificationRecords.delete(uid);
    for (let i = this.creditLedger.length - 1; i >= 0; i -= 1) {
      if (this.creditLedger[i].uid === uid) {
        this.creditLedger.splice(i, 1);
      }
    }
    for (const key of Array.from(this.quotas.keys())) {
      if (key.startsWith(`${uid}::`)) {
        this.quotas.delete(key);
      }
    }
    this.deletedUsers.add(uid);
  }
}
