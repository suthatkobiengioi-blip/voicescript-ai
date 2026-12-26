import {
  AdminAuditLogRecord,
  EmailVerificationRecord,
  GeneratedScriptItem,
  MonthlyQuotaRecord,
  PlanTier,
  UserAccount,
  UserTwoFactorRecord
} from '../types/domain';
import {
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

  private quotaKey(uid: string, monthKey: string): string {
    return `${uid}::${monthKey}`;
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
    this.users.set(user.uid, { ...user });
    return { ...user };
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
    for (const key of Array.from(this.quotas.keys())) {
      if (key.startsWith(`${uid}::`)) {
        this.quotas.delete(key);
      }
    }
    this.deletedUsers.add(uid);
  }
}
