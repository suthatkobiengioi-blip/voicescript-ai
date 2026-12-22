import {
  EmailVerificationRecord,
  GeneratedScriptItem,
  MonthlyQuotaRecord,
  PlanTier,
  UserAccount,
  UserTwoFactorRecord
} from '../types/domain';

export interface QuotaReservationResult {
  allowed: boolean;
  usedAfter: number;
  limit: number;
  plan: PlanTier;
  monthKey: string;
}

export interface StorageRepository {
  getUser(uid: string): Promise<UserAccount | null>;
  getUserByEmail(email: string): Promise<UserAccount | null>;
  upsertUser(user: UserAccount): Promise<UserAccount>;
  updateUserPlan(
    uid: string,
    plan: PlanTier,
    provider?: UserAccount['subscriptionProvider'],
    expiresAt?: string | null
  ): Promise<UserAccount | null>;
  isUserDeleted(uid: string): Promise<boolean>;

  getMonthlyQuota(uid: string, monthKey: string): Promise<MonthlyQuotaRecord>;
  reserveMonthlyQuota(
    uid: string,
    monthKey: string,
    limit: number,
    plan: PlanTier
  ): Promise<QuotaReservationResult>;
  releaseMonthlyQuota(uid: string, monthKey: string): Promise<void>;

  saveScript(item: GeneratedScriptItem): Promise<GeneratedScriptItem>;
  listScripts(uid: string, limit?: number): Promise<GeneratedScriptItem[]>;
  getScript(uid: string, scriptId: string): Promise<GeneratedScriptItem | null>;
  deleteScript(uid: string, scriptId: string): Promise<boolean>;

  getTwoFactorRecord(uid: string): Promise<UserTwoFactorRecord | null>;
  saveTwoFactorRecord(
    record: UserTwoFactorRecord
  ): Promise<UserTwoFactorRecord>;
  deleteTwoFactorRecord(uid: string): Promise<void>;

  getEmailVerificationRecord(
    uid: string
  ): Promise<EmailVerificationRecord | null>;
  saveEmailVerificationRecord(
    record: EmailVerificationRecord
  ): Promise<EmailVerificationRecord>;
  deleteEmailVerificationRecord(uid: string): Promise<void>;

  deleteAllUserData(uid: string): Promise<void>;
}
