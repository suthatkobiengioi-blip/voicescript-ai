import crypto from 'node:crypto';
import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { z } from 'zod';
import { AppConfig, isAdminTestEmail, PLAN_POLICIES } from '../config/env';
import { AuthService } from '../middleware/authMiddleware';
import { requireAdmin } from '../middleware/requireAdmin';
import { AccountService } from '../services/accountService';
import { AdminAlertService } from '../services/adminAlertService';
import {
  AdminAssistantError,
  AdminAssistantRateLimiter,
  AdminAssistantService
} from '../services/adminAssistantService';
import { CreditError, CreditService } from '../services/creditService';
import { getMonthKey, QuotaService } from '../services/quotaService';
import { TwoFactorService } from '../services/twoFactorService';
import { StorageRepository } from '../storage/storageRepository';
import {
  AdminAuditLogRecord,
  ContentInputType,
  PlanTier,
  UserAccount
} from '../types/domain';

export const MAX_ADMIN_BULK_DELETE_UIDS = 50;

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    void fn(req, res, next).catch(next);
  };
}

const normalizePlanInput = (val: unknown): unknown =>
  typeof val === 'string' ? val.trim().toLowerCase() : val;

const adminAssistantRequestSchema = z.object({
  mode: z.enum(['plan', 'execute']).default('plan'),
  message: z.string().trim().min(1).max(1500).optional(),
  lang: z.enum(['vi', 'en']).default('vi'),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(1000)
      })
    )
    .max(12)
    .optional(),
  actionId: z.string().trim().min(1).max(80).optional(),
  confirm: z.boolean().optional()
});

const bulkDeleteUsersSchema = z.object({
  uids: z
    .array(z.string().trim().min(1).max(160))
    .min(1)
    .max(MAX_ADMIN_BULK_DELETE_UIDS),
  confirmText: z.string().trim()
});

const patchAdminUserSchema = z
  .object({
    plan: z.preprocess(
      normalizePlanInput,
      z.enum(['free', 'pro', 'unlimited']).optional()
    ),
    resetQuota: z.boolean().optional(),
    quotaUsedCount: z.number().int().min(0).max(999_999).optional(),
    disabled: z.boolean().optional(),
    creditAction: z.enum(['add', 'subtract', 'set', 'reset']).optional(),
    creditAmount: z.number().int().min(0).max(1_000_000).optional(),
    creditBalance: z.number().int().min(0).max(1_000_000).optional(),
    creditNote: z.string().trim().max(240).optional(),
    periodCostCapUsd: z.number().min(0).max(1000).nullable().optional(),
    resetPeriodSpend: z.boolean().optional()
  })
  .refine(
    (data) =>
      data.plan !== undefined ||
      data.resetQuota !== undefined ||
      data.quotaUsedCount !== undefined ||
      data.disabled !== undefined ||
      data.creditAction !== undefined ||
      data.creditBalance !== undefined ||
      data.periodCostCapUsd !== undefined ||
      data.resetPeriodSpend !== undefined,
    { message: 'At least one change field must be provided.' }
  );

export interface AdminUserSummary {
  uid: string;
  email: string;
  displayName: string;
  plan: PlanTier;
  storedPlan: PlanTier;
  verified: boolean;
  twoFactorEnabled: boolean;
  disabled: boolean;
  isProtectedAdmin: boolean;
  usageCount: number;
  quotaLimit: number;
  creditBalance: number;
  monthlyCreditAllowance: number;
  creditMonthlyAllowance: number;
  periodSpendUsd: number;
  periodCostCapUsd: number | null;
  periodCostUsagePercent: number | null;
  isUnlimited: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminRouterDeps {
  config: AppConfig;
  storage: StorageRepository;
  authService: AuthService;
  quotaService: QuotaService;
  creditService: CreditService;
  twoFactorService: TwoFactorService;
  accountService?: AccountService;
  adminAlertService?: AdminAlertService;
  adminAssistantService?: AdminAssistantService;
  adminAssistantRateLimiter?: AdminAssistantRateLimiter;
  nowFn?: () => Date;
}

function normalizeInputType(raw?: ContentInputType): ContentInputType {
  if (raw === 'text' || raw === 'image' || raw === 'video' || raw === 'audio') {
    return raw;
  }
  return 'audio';
}

export function createAdminRouter(deps: AdminRouterDeps): Router {
  const router = Router();
  const {
    config,
    storage,
    authService,
    quotaService,
    creditService,
    twoFactorService,
    accountService,
    nowFn = () => new Date()
  } = deps;
  const adminAlertService =
    deps.adminAlertService ??
    new AdminAlertService({
      storage,
      quotaService,
      creditService,
      nowFn
    });
  const adminAssistantService =
    deps.adminAssistantService ??
    new AdminAssistantService({
      config,
      storage,
      quotaService,
      creditService,
      twoFactorService,
      accountService,
      adminAlertService,
      nowFn
    });
  const adminAssistantRateLimiter =
    deps.adminAssistantRateLimiter ?? new AdminAssistantRateLimiter();

  router.use(...requireAdmin(authService, config));

  async function performAccountDeletion(uid: string): Promise<void> {
    if (accountService) {
      await accountService.deleteAccount(uid);
      return;
    }
    await storage.deleteAllUserData(uid);
    twoFactorService.clearUserRateLimit(uid);
    await authService.deleteAuthProviderUser(uid);
  }

  async function buildAdminUserSummary(
    user: UserAccount,
    monthKey: string
  ): Promise<AdminUserSummary> {
    const [quotaRec, twoFactor, creditSnap] = await Promise.all([
      storage.getMonthlyQuota(user.uid, monthKey),
      twoFactorService.getPublicStatus(user.uid),
      creditService.getCreditSnapshot(user)
    ]);
    const effectivePlan = quotaService.resolveEffectivePlan(user);
    return {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      plan: effectivePlan,
      storedPlan: user.plan,
      verified: Boolean(user.emailVerified),
      twoFactorEnabled: Boolean(twoFactor.enabled),
      disabled: Boolean(user.disabled),
      isProtectedAdmin: isAdminTestEmail(user.email, config.adminTestEmails),
      usageCount: quotaRec.usedCount,
      quotaLimit: PLAN_POLICIES[effectivePlan].monthlyLimit,
      creditBalance: creditSnap.balance,
      monthlyCreditAllowance: creditSnap.monthlyCreditAllowance,
      creditMonthlyAllowance: creditSnap.monthlyAllowance,
      periodSpendUsd: creditSnap.periodSpendUsd,
      periodCostCapUsd: creditSnap.periodCostCapUsd,
      periodCostUsagePercent: creditSnap.periodCostUsagePercent,
      isUnlimited: creditSnap.isUnlimited,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt
    };
  }

  /**
   * GET /api/admin/overview
   * Returns aggregate counts: total users, users by plan (FREE/PRO/UNLIMITED),
   * total generations by inputType (audio/text/image/video), and disabled user count.
   */
  router.get(
    '/overview',
    asyncHandler(async (_req: Request, res: Response) => {
      const monthKey = getMonthKey(nowFn());
      const [users, scripts] = await Promise.all([
        storage.listAllUsers(500),
        storage.listAllScriptsForStats(5000)
      ]);

      const usersByPlan: Record<PlanTier, number> = {
        free: 0,
        pro: 0,
        unlimited: 0
      };
      let disabledUsers = 0;

      for (const user of users) {
        const effectivePlan = quotaService.resolveEffectivePlan(user);
        usersByPlan[effectivePlan] += 1;
        if (user.disabled) {
          disabledUsers += 1;
        }
      }

      const usageByInputType: Record<ContentInputType, number> = {
        audio: 0,
        text: 0,
        image: 0,
        video: 0
      };

      for (const script of scripts) {
        usageByInputType[normalizeInputType(script.inputType)] += 1;
      }

      res.status(200).json({
        totalUsers: users.length,
        usersByPlan,
        usageByInputType,
        totalGenerations: scripts.length,
        disabledUsers,
        monthKey
      });
    })
  );

  /**
   * GET /api/admin/alerts
   * Deterministic anomaly alert feed computed from Firestore (`users`, `credit_ledger`, `admin_audit_logs`).
   * Protected by `requireAdmin` (401 unauth / 403 non-admin or disabled admin). Strictly read-only.
   */
  router.get(
    '/alerts',
    asyncHandler(async (_req: Request, res: Response) => {
      const report = await adminAlertService.evaluateAlerts();
      res.status(200).json(report);
    })
  );

  /**
   * GET /api/admin/users?q=&plan=
   * Searches users by email/displayName/uid and filters by plan (FREE/PRO/UNLIMITED).
   */
  router.get(
    '/users',
    asyncHandler(async (req: Request, res: Response) => {
      const q = String(req.query.q ?? '')
        .trim()
        .toLowerCase();
      const rawPlan = String(req.query.plan ?? '')
        .trim()
        .toLowerCase();
      const planFilter: PlanTier | null =
        rawPlan === 'free' || rawPlan === 'pro' || rawPlan === 'unlimited'
          ? rawPlan
          : null;

      const monthKey = getMonthKey(nowFn());
      const allUsers = await storage.listAllUsers(500);

      const filtered = allUsers.filter((user) => {
        if (planFilter) {
          const effectivePlan = quotaService.resolveEffectivePlan(user);
          if (effectivePlan !== planFilter) {
            return false;
          }
        }
        if (q) {
          const haystack =
            `${user.email} ${user.displayName} ${user.uid}`.toLowerCase();
          if (!haystack.includes(q)) {
            return false;
          }
        }
        return true;
      });

      const summaries = await Promise.all(
        filtered.map((user) => buildAdminUserSummary(user, monthKey))
      );

      res.status(200).json({
        monthKey,
        total: summaries.length,
        users: summaries
      });
    })
  );

  /**
   * PATCH /api/admin/users/:uid
   * Updates user plan (FREE/PRO/UNLIMITED), resets/updates monthly quota,
   * adjusts creditBalance (add/subtract/set/reset -> credit_ledger), or enables/disables account.
   * Blocks admin from disabling their own account and logs every mutation to `admin_audit_logs`.
   */
  router.patch(
    '/users/:uid',
    asyncHandler(async (req: Request, res: Response) => {
      const adminUser = req.authUser!;
      const targetUid = String(req.params.uid || '').trim();
      if (!targetUid) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Thiếu mã người dùng (uid).',
            messageEn: 'Missing target user uid.'
          }
        });
        return;
      }

      const parsed = patchAdminUserSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message:
              'Dữ liệu cập nhật không hợp lệ (plan, resetQuota, quotaUsedCount, disabled, creditAction/creditAmount/creditBalance).',
            messageEn:
              'Invalid update payload (provide valid plan, resetQuota, quotaUsedCount, disabled, or credit fields).'
          }
        });
        return;
      }

      const targetUser = await storage.getUser(targetUid);
      if (!targetUser) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Không tìm thấy tài khoản người dùng.',
            messageEn: 'User account not found.'
          }
        });
        return;
      }

      const isSelf =
        targetUser.uid === adminUser.uid ||
        targetUser.email.trim().toLowerCase() ===
          adminUser.email.trim().toLowerCase();

      if (parsed.data.disabled === true && isSelf) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Không thể tự khóa tài khoản quản trị viên của chính bạn.',
            messageEn: 'You cannot disable your own admin account.'
          }
        });
        return;
      }

      const monthKey = getMonthKey(nowFn());
      const changes: Record<string, unknown> = {};
      let updatedUser = targetUser;
      const hasExplicitCreditChange =
        parsed.data.creditAction !== undefined ||
        parsed.data.creditBalance !== undefined;

      if (parsed.data.plan !== undefined && parsed.data.plan !== targetUser.plan) {
        const nextPlan = parsed.data.plan;
        const saved = await storage.updateUserPlan(
          targetUser.uid,
          nextPlan,
          targetUser.subscriptionProvider ?? 'sandbox',
          nextPlan === 'free' ? null : targetUser.subscriptionExpiresAt
        );
        if (saved) {
          updatedUser = saved;
          changes.plan = { from: targetUser.plan, to: nextPlan };
          if (!hasExplicitCreditChange && nextPlan === 'pro') {
            await creditService.grantOnPlanUpgrade(targetUser, nextPlan);
            const refreshed = await storage.getUser(targetUser.uid);
            if (refreshed) updatedUser = refreshed;
          }
        }
      }

      if (
        parsed.data.disabled !== undefined &&
        Boolean(parsed.data.disabled) !== Boolean(targetUser.disabled)
      ) {
        const saved = await storage.updateUserDisabled(
          targetUser.uid,
          parsed.data.disabled
        );
        if (saved) {
          updatedUser = saved;
          changes.disabled = {
            from: Boolean(targetUser.disabled),
            to: Boolean(parsed.data.disabled)
          };
        }
      }

      if (parsed.data.resetQuota === true || parsed.data.quotaUsedCount !== undefined) {
        const beforeQuota = await storage.getMonthlyQuota(
          targetUser.uid,
          monthKey
        );
        const nextUsed =
          parsed.data.quotaUsedCount !== undefined
            ? parsed.data.quotaUsedCount
            : 0;
        await storage.setMonthlyQuota(targetUser.uid, monthKey, nextUsed);
        changes.quotaUsedCount = {
          monthKey,
          from: beforeQuota.usedCount,
          to: nextUsed
        };
      }

      if (hasExplicitCreditChange) {
        const mode =
          parsed.data.creditAction ??
          (parsed.data.creditBalance !== undefined ? 'set' : 'reset');
        const amount =
          mode === 'reset'
            ? 0
            : (parsed.data.creditAmount ?? parsed.data.creditBalance ?? 0);

        if ((mode === 'add' || mode === 'subtract') && amount <= 0) {
          res.status(400).json({
            error: {
              code: 'INVALID_INPUT',
              message: 'Số lượng credit cộng/trừ phải lớn hơn 0.',
              messageEn: 'Credit add/subtract amount must be greater than 0.'
            }
          });
          return;
        }

        try {
          const adj = await creditService.adminAdjustCredits({
            targetUser: updatedUser,
            mode,
            amount,
            adminEmail: adminUser.email,
            note: parsed.data.creditNote
          });
          const refreshed = await storage.getUser(updatedUser.uid);
          if (refreshed) updatedUser = refreshed;
          changes.creditBalance = {
            mode,
            from: adj.balanceBefore,
            to: adj.balanceAfter,
            delta: adj.delta,
            ...(parsed.data.creditNote ? { note: parsed.data.creditNote } : {})
          };
        } catch (err) {
          if (err instanceof CreditError) {
            res.status(err.statusCode).json({
              error: {
                code: err.code,
                message: err.messageVi,
                messageEn: err.messageEn,
                details: err.details
              }
            });
            return;
          }
          throw err;
        }
      }

      if (
        parsed.data.periodCostCapUsd !== undefined ||
        parsed.data.resetPeriodSpend === true
      ) {
        const beforeCap = updatedUser.periodCostCapUsd ?? null;
        const beforeSpend = updatedUser.periodSpendUsd ?? 0;
        const saved = await storage.updateUserCostBudget(updatedUser.uid, {
          monthKey,
          periodCostCapUsd: parsed.data.periodCostCapUsd,
          resetPeriodSpend: parsed.data.resetPeriodSpend,
          nowIso: nowFn().toISOString()
        });
        if (saved) {
          updatedUser = saved;
          if (parsed.data.periodCostCapUsd !== undefined) {
            changes.periodCostCapUsd = {
              from: beforeCap,
              to: saved.periodCostCapUsd ?? null
            };
          }
          if (parsed.data.resetPeriodSpend === true) {
            changes.periodSpendUsd = {
              monthKey,
              from: beforeSpend,
              to: 0
            };
          }
        }
      }

      const auditEntry: AdminAuditLogRecord = {
        id: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        adminUid: adminUser.uid,
        adminEmail: adminUser.email,
        targetUid: updatedUser.uid,
        targetEmail: updatedUser.email,
        changes:
          Object.keys(changes).length > 0 ? changes : { noop: true },
        createdAt: nowFn().toISOString()
      };

      await storage.addAdminAuditLog(auditEntry);

      const summary = await buildAdminUserSummary(updatedUser, monthKey);
      res.status(200).json({
        user: summary,
        auditLog: auditEntry
      });
    })
  );

  /**
   * POST /api/admin/users/bulk-delete
   * Permanently deletes up to 50 user accounts in one request.
   * Requires `confirmText: "DELETE"` and strictly rejects the signed-in admin
   * (`CANNOT_DELETE_SELF`) or any account in `ADMIN_TEST_EMAILS` (`PROTECTED_ADMIN_ACCOUNT`)
   * BEFORE deleting any account.
   */
  router.post(
    '/users/bulk-delete',
    asyncHandler(async (req: Request, res: Response) => {
      const adminUser = req.authUser!;
      const parsed = bulkDeleteUsersSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: `Vui lòng cung cấp danh sách từ 1 đến ${MAX_ADMIN_BULK_DELETE_UIDS} tài khoản và chuỗi xác nhận confirmText: "DELETE".`,
            messageEn: `Provide between 1 and ${MAX_ADMIN_BULK_DELETE_UIDS} user UIDs and confirmText: "DELETE".`
          }
        });
        return;
      }

      if (parsed.data.confirmText !== 'DELETE') {
        res.status(400).json({
          error: {
            code: 'CONFIRMATION_REQUIRED',
            message: 'Bắt buộc nhập chính xác "DELETE" để xác nhận xóa tài khoản hàng loạt.',
            messageEn: 'Exact confirmation text "DELETE" is required for bulk account deletion.'
          }
        });
        return;
      }

      const uniqueUids = Array.from(
        new Set(parsed.data.uids.map((u) => u.trim()).filter(Boolean))
      );

      // Fast-fail self UID check before reading DB
      if (uniqueUids.includes(adminUser.uid)) {
        res.status(403).json({
          error: {
            code: 'CANNOT_DELETE_SELF',
            message: 'Không thể tự xóa tài khoản quản trị viên đang đăng nhập.',
            messageEn: 'You cannot delete your own signed-in administrator account.'
          }
        });
        return;
      }

      // Pre-validate every UID before deleting anything so protected accounts abort atomically
      const targetsToDelete: UserAccount[] = [];
      const notFoundUids: string[] = [];
      const adminEmailLower = adminUser.email.trim().toLowerCase();

      for (const uid of uniqueUids) {
        const user = await storage.getUser(uid);
        if (!user) {
          notFoundUids.push(uid);
          continue;
        }
        if (
          user.uid === adminUser.uid ||
          user.email.trim().toLowerCase() === adminEmailLower
        ) {
          res.status(403).json({
            error: {
              code: 'CANNOT_DELETE_SELF',
              message: 'Không thể tự xóa tài khoản quản trị viên đang đăng nhập.',
              messageEn: 'You cannot delete your own signed-in administrator account.'
            }
          });
          return;
        }
        if (isAdminTestEmail(user.email, config.adminTestEmails)) {
          res.status(403).json({
            error: {
              code: 'PROTECTED_ADMIN_ACCOUNT',
              message: `Tài khoản ${user.email} thuộc danh sách quản trị viên được bảo vệ (ADMIN_TEST_EMAILS) và không thể bị xóa.`,
              messageEn: `Account ${user.email} is in the protected administrator list (ADMIN_TEST_EMAILS) and cannot be deleted.`,
              details: { protectedEmail: user.email, protectedUid: user.uid }
            }
          });
          return;
        }
        targetsToDelete.push(user);
      }

      if (targetsToDelete.length === 0) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Không tìm thấy tài khoản nào hợp lệ để xóa.',
            messageEn: 'None of the requested user accounts were found.'
          }
        });
        return;
      }

      const deletedUsers: Array<{ uid: string; email: string }> = [];
      for (const target of targetsToDelete) {
        await performAccountDeletion(target.uid);
        deletedUsers.push({ uid: target.uid, email: target.email });
      }

      const emailSummary = deletedUsers.map((u) => u.email).join(', ');
      const auditEntry: AdminAuditLogRecord = {
        id: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        adminUid: adminUser.uid,
        adminEmail: adminUser.email,
        targetUid:
          deletedUsers.length === 1
            ? deletedUsers[0].uid
            : `bulk:${deletedUsers.length}`,
        targetEmail:
          emailSummary.length > 220
            ? `${emailSummary.slice(0, 217)}...`
            : emailSummary,
        changes: {
          action: 'bulk_delete_users',
          deletedCount: deletedUsers.length,
          deletedUsers,
          ...(notFoundUids.length > 0 ? { notFoundUids } : {})
        },
        source: 'admin_ui',
        createdAt: nowFn().toISOString()
      };

      await storage.addAdminAuditLog(auditEntry);

      res.status(200).json({
        deletedCount: deletedUsers.length,
        deletedUsers,
        notFoundUids,
        auditLog: auditEntry
      });
    })
  );

  /**
   * DELETE /api/admin/users/:uid
   * Permanently deletes a single user account using the same safe cleanup flow as
   * DELETE /api/account and records the mutation in `admin_audit_logs`.
   * Strictly blocks deleting the signed-in admin (`CANNOT_DELETE_SELF`) or any
   * account matching `ADMIN_TEST_EMAILS` (`PROTECTED_ADMIN_ACCOUNT`).
   */
  router.delete(
    '/users/:uid',
    asyncHandler(async (req: Request, res: Response) => {
      const adminUser = req.authUser!;
      const targetUid = String(req.params.uid || '').trim();
      if (!targetUid) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Thiếu mã người dùng (uid).',
            messageEn: 'Missing target user uid.'
          }
        });
        return;
      }

      if (targetUid === adminUser.uid) {
        res.status(403).json({
          error: {
            code: 'CANNOT_DELETE_SELF',
            message: 'Không thể tự xóa tài khoản quản trị viên đang đăng nhập.',
            messageEn: 'You cannot delete your own signed-in administrator account.'
          }
        });
        return;
      }

      const targetUser = await storage.getUser(targetUid);
      if (!targetUser) {
        res.status(404).json({
          error: {
            code: 'NOT_FOUND',
            message: 'Không tìm thấy tài khoản người dùng.',
            messageEn: 'User account not found.'
          }
        });
        return;
      }

      if (
        targetUser.uid === adminUser.uid ||
        targetUser.email.trim().toLowerCase() ===
          adminUser.email.trim().toLowerCase()
      ) {
        res.status(403).json({
          error: {
            code: 'CANNOT_DELETE_SELF',
            message: 'Không thể tự xóa tài khoản quản trị viên đang đăng nhập.',
            messageEn: 'You cannot delete your own signed-in administrator account.'
          }
        });
        return;
      }

      if (isAdminTestEmail(targetUser.email, config.adminTestEmails)) {
        res.status(403).json({
          error: {
            code: 'PROTECTED_ADMIN_ACCOUNT',
            message: `Tài khoản ${targetUser.email} thuộc danh sách quản trị viên được bảo vệ (ADMIN_TEST_EMAILS) và không thể bị xóa.`,
            messageEn: `Account ${targetUser.email} is in the protected administrator list (ADMIN_TEST_EMAILS) and cannot be deleted.`
          }
        });
        return;
      }

      await performAccountDeletion(targetUser.uid);

      const auditEntry: AdminAuditLogRecord = {
        id: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        adminUid: adminUser.uid,
        adminEmail: adminUser.email,
        targetUid: targetUser.uid,
        targetEmail: targetUser.email,
        changes: {
          action: 'delete_user',
          deleted: true,
          previousPlan: targetUser.plan
        },
        source: 'admin_ui',
        createdAt: nowFn().toISOString()
      };

      await storage.addAdminAuditLog(auditEntry);

      res.status(200).json({
        deleted: true,
        deletedUser: {
          uid: targetUser.uid,
          email: targetUser.email
        },
        auditLog: auditEntry
      });
    })
  );

  /**
   * GET /api/admin/audit-logs?limit=50
   * Lists recent admin actions from Firestore collection `admin_audit_logs`.
   */
  router.get(
    '/audit-logs',
    asyncHandler(async (req: Request, res: Response) => {
      const parsedLimit = Number(req.query.limit ?? 50);
      const safeLimit = Number.isFinite(parsedLimit)
        ? Math.min(200, Math.max(1, Math.floor(parsedLimit)))
        : 50;
      const items = await storage.listAdminAuditLogs(safeLimit);
      res.status(200).json({
        items,
        count: items.length
      });
    })
  );

  /**
   * POST /api/admin/assistant
   * Admin AI Assistant powered by Vertex AI Gemini Function Calling:
   * - Protected by `requireAdmin` + disabled-account block + per-admin rate limiter (never deducts user credits)
   * - mode: 'plan' -> runs READ tools immediately; intercepts WRITE tools as Human-in-the-Loop `pendingAction`
   * - mode: 'execute' -> requires `actionId` + `confirm: true`, re-verifies safety rails, executes mutation,
   *   and logs to `admin_audit_logs` with `source: 'admin_ai_assistant'`, `actionId`, and `promptSummary`.
   */
  router.post(
    '/assistant',
    asyncHandler(async (req: Request, res: Response) => {
      if (config.adminAiAssistantEnabled === false) {
        res.status(503).json({
          error: {
            code: 'ADMIN_AI_DISABLED',
            message:
              'Trợ lý Admin AI hiện đang tạm tắt (ADMIN_AI_ASSISTANT_ENABLED=false). Các chức năng quản trị khác trên /admin vẫn hoạt động bình thường.',
            messageEn:
              'Admin AI Assistant is currently disabled (ADMIN_AI_ASSISTANT_ENABLED=false). All other /admin controls remain fully operational.'
          }
        });
        return;
      }

      const adminUser = req.authUser!;
      const rateCheck = adminAssistantRateLimiter.consume(adminUser.uid);
      if (!rateCheck.allowed) {
        res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
        res.status(429).json({
          error: {
            code: 'RATE_LIMITED',
            retryAfterSeconds: rateCheck.retryAfterSeconds,
            message: `Bạn gửi yêu cầu tới Trợ lý Admin AI quá nhanh. Vui lòng đợi ${rateCheck.retryAfterSeconds} giây.`,
            messageEn: `Too many Admin AI requests. Please wait ${rateCheck.retryAfterSeconds} seconds.`
          }
        });
        return;
      }

      const parsed = adminAssistantRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Dữ liệu gửi tới Trợ lý Admin AI không hợp lệ.',
            messageEn: 'Invalid Admin AI Assistant request payload.'
          }
        });
        return;
      }

      try {
        if (parsed.data.mode === 'execute') {
          if (!parsed.data.actionId) {
            res.status(400).json({
              error: {
                code: 'INVALID_INPUT',
                message: 'Thiếu mã hành động (actionId) để thực thi.',
                messageEn: 'Missing actionId for execute mode.'
              }
            });
            return;
          }
          const result = await adminAssistantService.execute({
            adminUser,
            actionId: parsed.data.actionId,
            confirm: parsed.data.confirm === true,
            lang: parsed.data.lang
          });
          const refreshedTarget = await storage.getUser(result.targetUid);
          const monthKey = getMonthKey(nowFn());
          const updatedSummary = refreshedTarget
            ? await buildAdminUserSummary(refreshedTarget, monthKey)
            : null;

          res.status(200).json({
            ...result,
            user: updatedSummary
          });
          return;
        }

        if (!parsed.data.message) {
          res.status(400).json({
            error: {
              code: 'INVALID_INPUT',
              message: 'Vui lòng nhập câu hỏi hoặc yêu cầu cho Trợ lý Admin AI.',
              messageEn: 'Please provide a message for the Admin AI Assistant.'
            }
          });
          return;
        }

        const planResult = await adminAssistantService.plan({
          adminUser,
          message: parsed.data.message,
          lang: parsed.data.lang,
          history: parsed.data.history
        });
        res.status(200).json(planResult);
      } catch (err) {
        if (err instanceof AdminAssistantError) {
          res.status(err.statusCode).json({
            error: {
              code: err.code,
              message: err.messageVi,
              messageEn: err.messageEn,
              details: err.details
            }
          });
          return;
        }
        throw err;
      }
    })
  );

  return router;
}
