import { Firestore } from '@google-cloud/firestore';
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

  async deleteAllUserData(uid: string): Promise<void> {
    const scriptsSnap = await this.scriptsCol(uid).get();
    const quotasSnap = await this.userDoc(uid).collection('quotas').get();
    const securitySnap = await this.userDoc(uid).collection('security').get();

    const batch = this.db.batch();
    scriptsSnap.docs.forEach((doc) => batch.delete(doc.ref));
    quotasSnap.docs.forEach((doc) => batch.delete(doc.ref));
    securitySnap.docs.forEach((doc) => batch.delete(doc.ref));
    batch.delete(this.userDoc(uid));
    batch.set(this.db.collection('deleted_users').doc(uid), {
      deletedAt: new Date().toISOString()
    });
    await batch.commit();
  }
}
