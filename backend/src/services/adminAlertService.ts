import { StorageRepository } from '../storage/storageRepository';
import { AdminAuditLogRecord, CreditLedgerEntry } from '../types/domain';
import { CreditService } from './creditService';
import { QuotaService } from './quotaService';

export type AdminAlertSeverity = 'critical' | 'warning' | 'info';

export type AdminAlertCategory =
  | 'cost_cap'
  | 'ai_reliability'
  | 'registration_spike'
  | 'admin_security';

export interface AdminAnomalyAlert {
  id: string;
  code: string;
  severity: AdminAlertSeverity;
  category: AdminAlertCategory;
  titleVi: string;
  titleEn: string;
  messageVi: string;
  messageEn: string;
  metricValue: number;
  thresholdValue: number;
  windowLabel?: string;
  affectedTargets?: Array<{ uid?: string; email?: string; label?: string }>;
  details?: Record<string, unknown>;
  detectedAt: string;
}

export interface AdminAlertSummary {
  critical: number;
  warning: number;
  info: number;
  total: number;
}

export interface AdminAlertReport {
  summary: AdminAlertSummary;
  alerts: AdminAnomalyAlert[];
  metrics: {
    evaluatedUsers: number;
    proUsersNearCap: number;
    proUsersAtCap: number;
    refundAiErrors24h: number;
    newSignups1h: number;
    adminLockActions24h: number;
    adminDeleteActions24h: number;
    adminDeletedAccounts24h: number;
  };
  generatedAt: string;
}

export interface AdminAlertThresholds {
  proCostCapWarningPercent: number;
  proCostCapCriticalPercent: number;
  refundAiErrorWarning24h: number;
  refundAiErrorCritical24h: number;
  signupSpikeWarning1h: number;
  signupSpikeCritical1h: number;
  adminDestructiveInfo24h: number;
  adminDestructiveWarning24h: number;
  adminDestructiveCritical24h: number;
}

export const DEFAULT_ADMIN_ALERT_THRESHOLDS: AdminAlertThresholds = {
  proCostCapWarningPercent: 80,
  proCostCapCriticalPercent: 100,
  refundAiErrorWarning24h: 3,
  refundAiErrorCritical24h: 10,
  signupSpikeWarning1h: 10,
  signupSpikeCritical1h: 25,
  adminDestructiveInfo24h: 3,
  adminDestructiveWarning24h: 5,
  adminDestructiveCritical24h: 10
};

export interface AdminAlertServiceDeps {
  storage: StorageRepository;
  quotaService: QuotaService;
  creditService: CreditService;
  nowFn?: () => Date;
  thresholds?: Partial<AdminAlertThresholds>;
}

const SEVERITY_RANK: Record<AdminAlertSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2
};

function isTimestampWithin(iso: string | undefined, cutoffMs: number): boolean {
  if (!iso) return false;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) && parsed >= cutoffMs;
}

function classifyAuditSecurityImpact(log: AdminAuditLogRecord): {
  isLock: boolean;
  isDelete: boolean;
  affectedCount: number;
} {
  const changes = log.changes ?? {};
  const disabledChange = changes.disabled as
    | { from?: unknown; to?: unknown }
    | undefined;
  const isLock = disabledChange?.to === true;

  const action = typeof changes.action === 'string' ? changes.action : '';
  const isDelete =
    action === 'delete_user' ||
    action === 'bulk_delete_users' ||
    changes.deleted === true;

  let affectedCount = 0;
  if (isDelete) {
    const rawCount = Number(changes.deletedCount);
    affectedCount =
      Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 1;
  } else if (isLock) {
    affectedCount = 1;
  }

  return { isLock, isDelete, affectedCount };
}

/**
 * Deterministic rule & metric anomaly detection engine for Toorex Admin.
 * Evaluates live Firestore collections (`users`, `credit_ledger`, `admin_audit_logs`)
 * strictly in read-only mode (never mutates user state or auto-locks accounts).
 */
export class AdminAlertService {
  private readonly nowFn: () => Date;
  private readonly thresholds: AdminAlertThresholds;

  constructor(private readonly deps: AdminAlertServiceDeps) {
    this.nowFn = deps.nowFn ?? (() => new Date());
    this.thresholds = {
      ...DEFAULT_ADMIN_ALERT_THRESHOLDS,
      ...(deps.thresholds ?? {})
    };
  }

  async evaluateAlerts(): Promise<AdminAlertReport> {
    const now = this.nowFn();
    const nowIso = now.toISOString();
    const nowMs = now.getTime();
    const oneHourAgoMs = nowMs - 60 * 60 * 1000;
    const twentyFourHoursAgoMs = nowMs - 24 * 60 * 60 * 1000;
    const twentyFourHoursAgoIso = new Date(twentyFourHoursAgoMs).toISOString();

    const [users, recentLedger, recentAuditLogs] = await Promise.all([
      this.deps.storage.listAllUsers(500),
      this.deps.storage.listRecentCreditLedger(twentyFourHoursAgoIso, 500),
      this.deps.storage.listAdminAuditLogs(200)
    ]);

    const alerts: AdminAnomalyAlert[] = [];

    // -----------------------------------------------------------------------
    // Rule 1: PRO Hard Cost Cap usage (>= 80% warning, >= 100% critical)
    // -----------------------------------------------------------------------
    let proUsersNearCap = 0;
    let proUsersAtCap = 0;

    const proCandidates = users.filter(
      (u) => this.deps.quotaService.resolveEffectivePlan(u) === 'pro'
    );
    const proSnapshots = await Promise.all(
      proCandidates.map(async (user) => ({
        user,
        snapshot: await this.deps.creditService.getCreditSnapshot(user)
      }))
    );

    for (const { user, snapshot } of proSnapshots) {
      if (
        snapshot.periodCostCapUsd === null ||
        snapshot.periodCostUsagePercent === null
      ) {
        continue;
      }
      const pct = snapshot.periodCostUsagePercent;
      const spendStr = `$${snapshot.periodSpendUsd.toFixed(2)}`;
      const capStr = `$${snapshot.periodCostCapUsd.toFixed(2)}`;

      if (pct >= this.thresholds.proCostCapCriticalPercent) {
        proUsersAtCap += 1;
        alerts.push({
          id: `alert_pro_cap_${user.uid}`,
          code: 'PRO_COST_CAP_REACHED',
          severity: 'critical',
          category: 'cost_cap',
          titleVi: `Tài khoản PRO chạm trần chi phí cứng (${Math.round(pct)}%)`,
          titleEn: `PRO account hit Hard Cost Cap (${Math.round(pct)}%)`,
          messageVi: `${user.email} đã dùng ${spendStr} / ${capStr} USD (${pct.toFixed(1)}%) trong chu kỳ ${snapshot.monthKey} và đang bị chặn HTTP 402 COST_CAP_EXCEEDED.`,
          messageEn: `${user.email} spent ${spendStr} / ${capStr} USD (${pct.toFixed(1)}%) in ${snapshot.monthKey} and is currently blocked with HTTP 402 COST_CAP_EXCEEDED.`,
          metricValue: pct,
          thresholdValue: this.thresholds.proCostCapCriticalPercent,
          windowLabel: snapshot.monthKey,
          affectedTargets: [{ uid: user.uid, email: user.email }],
          details: {
            uid: user.uid,
            email: user.email,
            periodSpendUsd: snapshot.periodSpendUsd,
            periodCostCapUsd: snapshot.periodCostCapUsd,
            periodCostUsagePercent: pct
          },
          detectedAt: nowIso
        });
      } else if (pct >= this.thresholds.proCostCapWarningPercent) {
        proUsersNearCap += 1;
        alerts.push({
          id: `alert_pro_cap_${user.uid}`,
          code: 'PRO_COST_CAP_WARNING',
          severity: 'warning',
          category: 'cost_cap',
          titleVi: `Tài khoản PRO tiệm cận trần chi phí (${Math.round(pct)}%)`,
          titleEn: `PRO account nearing Hard Cost Cap (${Math.round(pct)}%)`,
          messageVi: `${user.email} đã tiêu thụ ${spendStr} / ${capStr} USD (${pct.toFixed(1)}%) trong chu kỳ ${snapshot.monthKey} (ngưỡng cảnh báo ≥ ${this.thresholds.proCostCapWarningPercent}%).`,
          messageEn: `${user.email} used ${spendStr} / ${capStr} USD (${pct.toFixed(1)}%) in ${snapshot.monthKey} (warning threshold ≥ ${this.thresholds.proCostCapWarningPercent}%).`,
          metricValue: pct,
          thresholdValue: this.thresholds.proCostCapWarningPercent,
          windowLabel: snapshot.monthKey,
          affectedTargets: [{ uid: user.uid, email: user.email }],
          details: {
            uid: user.uid,
            email: user.email,
            periodSpendUsd: snapshot.periodSpendUsd,
            periodCostCapUsd: snapshot.periodCostCapUsd,
            periodCostUsagePercent: pct
          },
          detectedAt: nowIso
        });
      }
    }

    // -----------------------------------------------------------------------
    // Rule 2: AI / Pipeline Error Refund Spike (`refund_ai_error` >= 3 in 24h)
    // -----------------------------------------------------------------------
    const refundEntries24h: CreditLedgerEntry[] = recentLedger.filter(
      (entry) =>
        entry.reason === 'refund_ai_error' &&
        isTimestampWithin(entry.createdAt, twentyFourHoursAgoMs)
    );
    const refundCount24h = refundEntries24h.length;

    if (refundCount24h >= this.thresholds.refundAiErrorWarning24h) {
      const isCritical =
        refundCount24h >= this.thresholds.refundAiErrorCritical24h;
      const uniqueUids = Array.from(new Set(refundEntries24h.map((e) => e.uid)));
      const totalRefundedCredits = refundEntries24h.reduce(
        (sum, e) => sum + Math.max(0, Number(e.delta || 0)),
        0
      );
      alerts.push({
        id: 'alert_refund_ai_error_24h',
        code: isCritical ? 'AI_REFUND_SPIKE_CRITICAL' : 'AI_REFUND_SPIKE_WARNING',
        severity: isCritical ? 'critical' : 'warning',
        category: 'ai_reliability',
        titleVi: `Tăng đột biến hoàn Credit do lỗi AI (${refundCount24h} lần / 24h)`,
        titleEn: `AI Error Credit Refund Spike (${refundCount24h} events / 24h)`,
        messageVi: `Ghi nhận ${refundCount24h} giao dịch refund_ai_error (tổng hoàn ${totalRefundedCredits} credits cho ${uniqueUids.length} tài khoản) trong 24 giờ qua. Cần kiểm tra log Cloud Run / Vertex AI / TTS / ffmpeg.`,
        messageEn: `Detected ${refundCount24h} refund_ai_error transactions (${totalRefundedCredits} credits refunded across ${uniqueUids.length} accounts) in the last 24h. Inspect Cloud Run / Vertex AI / TTS / ffmpeg logs.`,
        metricValue: refundCount24h,
        thresholdValue: isCritical
          ? this.thresholds.refundAiErrorCritical24h
          : this.thresholds.refundAiErrorWarning24h,
        windowLabel: '24h',
        affectedTargets: uniqueUids.slice(0, 10).map((uid) => ({ uid })),
        details: {
          refundCount24h,
          affectedUserCount: uniqueUids.length,
          totalRefundedCredits,
          latestRefundAt: refundEntries24h[0]?.createdAt ?? null
        },
        detectedAt: nowIso
      });
    }

    // -----------------------------------------------------------------------
    // Rule 3: New Registration Spike (>= 10 signups in the last 1 hour)
    // -----------------------------------------------------------------------
    const recentSignups1h = users.filter((u) =>
      isTimestampWithin(u.createdAt, oneHourAgoMs)
    );
    const newSignups1h = recentSignups1h.length;

    if (newSignups1h >= this.thresholds.signupSpikeWarning1h) {
      const isCritical = newSignups1h >= this.thresholds.signupSpikeCritical1h;
      alerts.push({
        id: 'alert_signup_spike_1h',
        code: isCritical ? 'SIGNUP_SPIKE_CRITICAL' : 'SIGNUP_SPIKE_WARNING',
        severity: isCritical ? 'critical' : 'warning',
        category: 'registration_spike',
        titleVi: `Đăng ký mới tăng đột biến (${newSignups1h} tài khoản / 1 giờ)`,
        titleEn: `Unusual New Registration Spike (${newSignups1h} accounts / 1h)`,
        messageVi: `Có ${newSignups1h} tài khoản đăng ký mới trong 1 giờ qua (ngưỡng cảnh báo ≥ ${this.thresholds.signupSpikeWarning1h}/giờ). Kiểm tra nguy cơ spam hoặc tạo tài khoản hàng loạt.`,
        messageEn: `${newSignups1h} new accounts registered in the last 1 hour (threshold ≥ ${this.thresholds.signupSpikeWarning1h}/hour). Review for potential abuse or automated signups.`,
        metricValue: newSignups1h,
        thresholdValue: isCritical
          ? this.thresholds.signupSpikeCritical1h
          : this.thresholds.signupSpikeWarning1h,
        windowLabel: '1h',
        affectedTargets: recentSignups1h
          .slice(0, 10)
          .map((u) => ({ uid: u.uid, email: u.email })),
        details: {
          newSignups1h,
          sampleEmails: recentSignups1h.slice(0, 5).map((u) => u.email)
        },
        detectedAt: nowIso
      });
    }

    // -----------------------------------------------------------------------
    // Rule 4: Elevated Lock / Delete activity in `admin_audit_logs` (24h)
    // -----------------------------------------------------------------------
    let adminLockActions24h = 0;
    let adminDeleteActions24h = 0;
    let adminDeletedAccounts24h = 0;
    const securityAuditLogs24h: AdminAuditLogRecord[] = [];

    for (const log of recentAuditLogs) {
      if (!isTimestampWithin(log.createdAt, twentyFourHoursAgoMs)) continue;
      const impact = classifyAuditSecurityImpact(log);
      if (impact.isLock || impact.isDelete) {
        securityAuditLogs24h.push(log);
        if (impact.isLock) adminLockActions24h += 1;
        if (impact.isDelete) {
          adminDeleteActions24h += 1;
          adminDeletedAccounts24h += impact.affectedCount;
        }
      }
    }

    const destructiveImpactCount24h =
      adminLockActions24h + adminDeletedAccounts24h;

    if (destructiveImpactCount24h >= this.thresholds.adminDestructiveInfo24h) {
      const severity: AdminAlertSeverity =
        destructiveImpactCount24h >= this.thresholds.adminDestructiveCritical24h
          ? 'critical'
          : destructiveImpactCount24h >=
              this.thresholds.adminDestructiveWarning24h
            ? 'warning'
            : 'info';

      const thresholdUsed =
        severity === 'critical'
          ? this.thresholds.adminDestructiveCritical24h
          : severity === 'warning'
            ? this.thresholds.adminDestructiveWarning24h
            : this.thresholds.adminDestructiveInfo24h;

      const adminsInvolved = Array.from(
        new Set(securityAuditLogs24h.map((l) => l.adminEmail).filter(Boolean))
      );

      alerts.push({
        id: 'alert_admin_destructive_24h',
        code:
          severity === 'info'
            ? 'ADMIN_SECURITY_ACTION_NOTICE'
            : 'ADMIN_SECURITY_ACTION_SPIKE',
        severity,
        category: 'admin_security',
        titleVi: `Nhiều thao tác Khóa/Xóa tài khoản trong 24h (${destructiveImpactCount24h} tài khoản)`,
        titleEn: `Elevated Admin Lock/Delete Activity in 24h (${destructiveImpactCount24h} accounts)`,
        messageVi: `Ghi nhận ${adminLockActions24h} lệnh khóa và ${adminDeleteActions24h} lệnh xóa (${adminDeletedAccounts24h} tài khoản bị xóa) trong admin_audit_logs 24 giờ qua bởi ${adminsInvolved.join(', ') || 'Admin'}.`,
        messageEn: `Recorded ${adminLockActions24h} account lock(s) and ${adminDeleteActions24h} delete operation(s) (${adminDeletedAccounts24h} accounts deleted) in admin_audit_logs over the past 24h by ${adminsInvolved.join(', ') || 'Admin'}.`,
        metricValue: destructiveImpactCount24h,
        thresholdValue: thresholdUsed,
        windowLabel: '24h',
        affectedTargets: securityAuditLogs24h.slice(0, 10).map((l) => ({
          uid: l.targetUid,
          email: l.targetEmail,
          label: l.adminEmail
        })),
        details: {
          adminLockActions24h,
          adminDeleteActions24h,
          adminDeletedAccounts24h,
          totalSecurityEvents24h: securityAuditLogs24h.length,
          adminsInvolved
        },
        detectedAt: nowIso
      });
    }

    // Sort alerts: critical -> warning -> info, then metricValue desc
    alerts.sort((a, b) => {
      const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
      if (rankDiff !== 0) return rankDiff;
      return b.metricValue - a.metricValue;
    });

    const summary: AdminAlertSummary = {
      critical: alerts.filter((a) => a.severity === 'critical').length,
      warning: alerts.filter((a) => a.severity === 'warning').length,
      info: alerts.filter((a) => a.severity === 'info').length,
      total: alerts.length
    };

    return {
      summary,
      alerts,
      metrics: {
        evaluatedUsers: users.length,
        proUsersNearCap,
        proUsersAtCap,
        refundAiErrors24h: refundCount24h,
        newSignups1h,
        adminLockActions24h,
        adminDeleteActions24h,
        adminDeletedAccounts24h
      },
      generatedAt: nowIso
    };
  }
}
