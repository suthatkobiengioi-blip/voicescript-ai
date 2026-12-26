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

export interface QuotaReservationResult {
  allowed: boolean;
  usedAfter: number;
  limit: number;
  plan: PlanTier;
  monthKey: string;
}

export type CreditAdjustMode = 'add' | 'subtract' | 'set' | 'reset';

export interface CreditTelemetryFields {
  estimatedCostUsd?: number;
  durationMs?: number;
  inputBytes?: number;
}

export interface CreditChargeInput extends CreditTelemetryFields {
  uid: string;
  amount: number;
  reason: string;
  monthKey: string;
  defaultAllowance: number;
  enforceCostCap?: boolean;
  defaultPeriodCostCapUsd?: number | null;
  metadata?: Record<string, unknown>;
  nowIso: string;
}

export type CreditChargeBlockReason = 'INSUFFICIENT_CREDITS' | 'COST_CAP_EXCEEDED';

export interface CreditChargeResult {
  allowed: boolean;
  blockReason?: CreditChargeBlockReason;
  balanceBefore: number;
  balanceAfter: number;
  planCreditsAfter: number;
  bonusCreditsAfter: number;
  periodSpendUsdBefore: number;
  periodSpendUsdAfter: number;
  periodCostCapUsd: number | null;
  required: number;
  ledgerEntry?: CreditLedgerEntry;
}

export interface CreditRefundInput extends CreditTelemetryFields {
  uid: string;
  amount: number;
  reason: string;
  monthKey: string;
  defaultAllowance: number;
  defaultPeriodCostCapUsd?: number | null;
  metadata?: Record<string, unknown>;
  nowIso: string;
}

export interface CreditAdjustInput {
  uid: string;
  mode: CreditAdjustMode;
  amount: number;
  reason: string;
  monthKey: string;
  defaultAllowance: number;
  defaultPeriodCostCapUsd?: number | null;
  metadata?: Record<string, unknown>;
  nowIso: string;
}

export interface CreditAdjustResult {
  allowed: boolean;
  balanceBefore: number;
  balanceAfter: number;
  planCreditsAfter: number;
  bonusCreditsAfter: number;
  periodSpendUsd: number;
  periodCostCapUsd: number | null;
  delta: number;
  ledgerEntry?: CreditLedgerEntry;
}

export interface CreditTelemetryRecordInput extends CreditTelemetryFields {
  uid: string;
  reason: string;
  balanceAfter: number;
  monthKey: string;
  metadata?: Record<string, unknown>;
  nowIso: string;
}

export interface StorageRepository {
  getUser(uid: string): Promise<UserAccount | null>;
  getUserByEmail(email: string): Promise<UserAccount | null>;
  listAllUsers(limit?: number): Promise<UserAccount[]>;
  upsertUser(user: UserAccount): Promise<UserAccount>;
  updateUserPlan(
    uid: string,
    plan: PlanTier,
    provider?: UserAccount['subscriptionProvider'],
    expiresAt?: string | null
  ): Promise<UserAccount | null>;
  updateUserDisabled(
    uid: string,
    disabled: boolean
  ): Promise<UserAccount | null>;
  updateUserCostBudget(
    uid: string,
    params: {
      monthKey: string;
      periodCostCapUsd?: number | null;
      resetPeriodSpend?: boolean;
      nowIso: string;
    }
  ): Promise<UserAccount | null>;
  isUserDeleted(uid: string): Promise<boolean>;

  getMonthlyQuota(uid: string, monthKey: string): Promise<MonthlyQuotaRecord>;
  setMonthlyQuota(
    uid: string,
    monthKey: string,
    usedCount: number
  ): Promise<MonthlyQuotaRecord>;
  reserveMonthlyQuota(
    uid: string,
    monthKey: string,
    limit: number,
    plan: PlanTier
  ): Promise<QuotaReservationResult>;
  releaseMonthlyQuota(uid: string, monthKey: string): Promise<void>;

  ensureCreditBalance(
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
  }>;
  chargeCreditsTx(input: CreditChargeInput): Promise<CreditChargeResult>;
  refundCreditsTx(input: CreditRefundInput): Promise<{
    balanceAfter: number;
    planCreditsAfter: number;
    bonusCreditsAfter: number;
    periodSpendUsdAfter: number;
    periodCostCapUsd: number | null;
    ledgerEntry: CreditLedgerEntry;
  }>;
  adjustCreditsTx(input: CreditAdjustInput): Promise<CreditAdjustResult>;
  recordCreditTelemetry(
    input: CreditTelemetryRecordInput
  ): Promise<{
    ledgerEntry: CreditLedgerEntry;
    periodSpendUsdAfter: number;
  }>;
  listCreditLedger(uid: string, limit?: number): Promise<CreditLedgerEntry[]>;
  listRecentCreditLedger(
    sinceIso: string,
    limit?: number
  ): Promise<CreditLedgerEntry[]>;

  saveScript(item: GeneratedScriptItem): Promise<GeneratedScriptItem>;
  listScripts(uid: string, limit?: number): Promise<GeneratedScriptItem[]>;
  listAllScriptsForStats(
    limit?: number
  ): Promise<Array<Pick<GeneratedScriptItem, 'uid' | 'inputType'>>>;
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

  addAdminAuditLog(entry: AdminAuditLogRecord): Promise<AdminAuditLogRecord>;
  listAdminAuditLogs(limit?: number): Promise<AdminAuditLogRecord[]>;

  saveVideoJob(job: VideoJobRecord): Promise<VideoJobRecord>;
  getVideoJob(jobId: string): Promise<VideoJobRecord | null>;
  claimVideoJobForProcessing(
    jobId: string,
    uid: string,
    nowIso: string
  ): Promise<VideoJobRecord | null>;
  updateVideoJob(
    jobId: string,
    patch: Partial<VideoJobRecord>
  ): Promise<VideoJobRecord | null>;
  failVideoJobIfNotTerminal(
    jobId: string,
    uid: string,
    patch: Partial<VideoJobRecord>
  ): Promise<{ transitioned: boolean; job: VideoJobRecord | null }>;
  listVideoJobsByUser(uid: string, limit?: number): Promise<VideoJobRecord[]>;

  deleteAllUserData(uid: string): Promise<void>;
}
