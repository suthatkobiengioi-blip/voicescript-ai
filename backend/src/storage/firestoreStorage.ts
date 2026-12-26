import crypto from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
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
    const ref = this.userDoc(uid);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const user = snap.exists ? (snap.data() as UserAccount) : undefined;
      const resolved = this.resolveCreditState(
        user,
        monthKey,
        defaultAllowance
      );

      if (snap.exists && resolved.needsPersist) {
        tx.set(
          ref,
          {
            creditBalance: resolved.balance,
            monthlyCreditAllowance: defaultAllowance,
            planCreditBalance: resolved.planCredits,
            bonusCreditBalance: resolved.bonusCredits,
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
        monthKey
      };
    });
  }

  async chargeCreditsTx(input: CreditChargeInput): Promise<CreditChargeResult> {
    const amount = Math.max(0, Math.floor(input.amount));
    const userRef = this.userDoc(input.uid);

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      const user = snap.exists ? (snap.data() as UserAccount) : undefined;
      const resolved = this.resolveCreditState(
        user,
        input.monthKey,
        input.defaultAllowance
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

      if (resolved.balance < amount) {
        if (snap.exists && resolved.needsPersist) {
          tx.set(
            userRef,
            {
              creditBalance: resolved.balance,
              monthlyCreditAllowance: input.defaultAllowance,
              planCreditBalance: resolved.planCredits,
              bonusCreditBalance: resolved.bonusCredits,
              creditMonthKey: input.monthKey,
              updatedAt: input.nowIso
            },
            { merge: true }
          );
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

      const spendFromPlan = Math.min(resolved.planCredits, amount);
      const spendFromBonus = amount - spendFromPlan;
      const nextPlan = resolved.planCredits - spendFromPlan;
      const nextBonus = resolved.bonusCredits - spendFromBonus;
      const nextBalance = nextPlan + nextBonus;

      tx.set(
        userRef,
        {
          creditBalance: nextBalance,
          monthlyCreditAllowance: input.defaultAllowance,
          planCreditBalance: nextPlan,
          bonusCreditBalance: nextBonus,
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
          ? { estimatedCostUsd: input.estimatedCostUsd }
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
        required: amount,
        ledgerEntry
      };
    });
  }

  async refundCreditsTx(input: CreditRefundInput): Promise<{
    balanceAfter: number;
    planCreditsAfter: number;
    bonusCreditsAfter: number;
    ledgerEntry: CreditLedgerEntry;
  }> {
    const amount = Math.max(0, Math.floor(input.amount));
    const userRef = this.userDoc(input.uid);

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      const user = snap.exists ? (snap.data() as UserAccount) : undefined;
      const resolved = this.resolveCreditState(
        user,
        input.monthKey,
        input.defaultAllowance
      );

      const planRoom = Math.max(0, input.defaultAllowance - resolved.planCredits);
      const restorePlan = Math.min(planRoom, amount);
      const restoreBonus = amount - restorePlan;
      const nextPlan = resolved.planCredits + restorePlan;
      const nextBonus = resolved.bonusCredits + restoreBonus;
      const nextBalance = nextPlan + nextBonus;

      tx.set(
        userRef,
        {
          creditBalance: nextBalance,
          monthlyCreditAllowance: input.defaultAllowance,
          planCreditBalance: nextPlan,
          bonusCreditBalance: nextBonus,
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
        ...(input.estimatedCostUsd !== undefined
          ? { estimatedCostUsd: input.estimatedCostUsd }
          : {}),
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

      tx.set(
        userRef,
        {
          creditBalance: nextBalance,
          monthlyCreditAllowance: input.defaultAllowance,
          planCreditBalance: nextPlan,
          bonusCreditBalance: nextBonus,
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
        delta,
        ledgerEntry
      };
    });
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
      ...(input.metadata ? { metadata: input.metadata } : {}),
      createdAt: input.nowIso
    };
    await this.creditLedgerCol().doc(entry.id).set(entry);
    return entry;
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

  async deleteAllUserData(uid: string): Promise<void> {
    const [scriptsSnap, quotasSnap, securitySnap, ledgerSnap] =
      await Promise.all([
        this.scriptsCol(uid).get(),
        this.userDoc(uid).collection('quotas').get(),
        this.userDoc(uid).collection('security').get(),
        this.creditLedgerCol().where('uid', '==', uid).limit(250).get()
      ]);

    const batch = this.db.batch();
    scriptsSnap.docs.forEach((doc) => batch.delete(doc.ref));
    quotasSnap.docs.forEach((doc) => batch.delete(doc.ref));
    securitySnap.docs.forEach((doc) => batch.delete(doc.ref));
    ledgerSnap.docs.forEach((doc) => batch.delete(doc.ref));
    batch.delete(this.userDoc(uid));
    batch.set(this.db.collection('deleted_users').doc(uid), {
      deletedAt: new Date().toISOString()
    });
    await batch.commit();
  }
}
