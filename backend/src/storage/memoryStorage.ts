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

  private resolveStartingCreditBalance(
    user: UserAccount | undefined,
    monthKey: string,
    defaultAllowance: number
  ): { balance: number; needsGrant: boolean; grantDelta: number } {
    if (
      !user ||
      typeof user.creditBalance !== 'number' ||
      !Number.isFinite(user.creditBalance)
    ) {
      return {
        balance: defaultAllowance,
        needsGrant: true,
        grantDelta: defaultAllowance
      };
    }
    if (user.creditMonthKey !== monthKey) {
      const next = Math.max(user.creditBalance, defaultAllowance);
      return {
        balance: next,
        needsGrant: true,
        grantDelta: next - user.creditBalance
      };
    }
    return {
      balance: Math.max(0, user.creditBalance),
      needsGrant: false,
      grantDelta: 0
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
  ): Promise<{ balance: number; monthKey: string }> {
    const existing = this.users.get(uid);
    const { balance, needsGrant, grantDelta } =
      this.resolveStartingCreditBalance(existing, monthKey, defaultAllowance);

    if (existing && needsGrant) {
      this.users.set(uid, {
        ...existing,
        creditBalance: balance,
        creditMonthKey: monthKey,
        updatedAt: nowIso
      });
      if (grantDelta > 0) {
        this.creditLedger.unshift({
          id: `crd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          uid,
          delta: grantDelta,
          reason: 'monthly_grant',
          balanceAfter: balance,
          metadata: { monthKey },
          createdAt: nowIso
        });
      }
    }

    return { balance, monthKey };
  }

  async chargeCreditsTx(input: CreditChargeInput): Promise<CreditChargeResult> {
    const amount = Math.max(0, Math.floor(input.amount));
    const existing = this.users.get(input.uid);
    const { balance: startBalance, needsGrant, grantDelta } =
      this.resolveStartingCreditBalance(
        existing,
        input.monthKey,
        input.defaultAllowance
      );

    if (existing && needsGrant) {
      this.users.set(input.uid, {
        ...existing,
        creditBalance: startBalance,
        creditMonthKey: input.monthKey,
        updatedAt: input.nowIso
      });
      if (grantDelta > 0) {
        this.creditLedger.unshift({
          id: `crd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          uid: input.uid,
          delta: grantDelta,
          reason: 'monthly_grant',
          balanceAfter: startBalance,
          metadata: { monthKey: input.monthKey },
          createdAt: input.nowIso
        });
      }
    }

    if (startBalance < amount) {
      return {
        allowed: false,
        balanceBefore: startBalance,
        balanceAfter: startBalance,
        required: amount
      };
    }

    const nextBalance = startBalance - amount;
    if (existing) {
      this.users.set(input.uid, {
        ...existing,
        creditBalance: nextBalance,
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
      ...(input.metadata ? { metadata: { ...input.metadata } } : {}),
      createdAt: input.nowIso
    };
    this.creditLedger.unshift(ledgerEntry);

    return {
      allowed: true,
      balanceBefore: startBalance,
      balanceAfter: nextBalance,
      required: amount,
      ledgerEntry: { ...ledgerEntry }
    };
  }

  async refundCreditsTx(
    input: CreditRefundInput
  ): Promise<{ balanceAfter: number; ledgerEntry: CreditLedgerEntry }> {
    const amount = Math.max(0, Math.floor(input.amount));
    const existing = this.users.get(input.uid);
    const { balance: startBalance } = this.resolveStartingCreditBalance(
      existing,
      input.monthKey,
      input.defaultAllowance
    );

    const nextBalance = startBalance + amount;
    if (existing) {
      this.users.set(input.uid, {
        ...existing,
        creditBalance: nextBalance,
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
      ...(input.metadata ? { metadata: { ...input.metadata } } : {}),
      createdAt: input.nowIso
    };
    this.creditLedger.unshift(ledgerEntry);

    return {
      balanceAfter: nextBalance,
      ledgerEntry: { ...ledgerEntry }
    };
  }

  async adjustCreditsTx(input: CreditAdjustInput): Promise<CreditAdjustResult> {
    const amount = Math.max(0, Math.floor(input.amount));
    const existing = this.users.get(input.uid);
    const { balance: startBalance } = this.resolveStartingCreditBalance(
      existing,
      input.monthKey,
      input.defaultAllowance
    );

    let nextBalance = startBalance;
    if (input.mode === 'add') {
      nextBalance = startBalance + amount;
    } else if (input.mode === 'subtract') {
      if (amount > startBalance) {
        return {
          allowed: false,
          balanceBefore: startBalance,
          balanceAfter: startBalance,
          delta: 0
        };
      }
      nextBalance = startBalance - amount;
    } else if (input.mode === 'set') {
      nextBalance = amount;
    } else if (input.mode === 'reset') {
      nextBalance = input.defaultAllowance;
    }

    const delta = nextBalance - startBalance;
    if (existing) {
      this.users.set(input.uid, {
        ...existing,
        creditBalance: nextBalance,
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
      balanceBefore: startBalance,
      balanceAfter: nextBalance,
      delta,
      ledgerEntry: { ...ledgerEntry }
    };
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
