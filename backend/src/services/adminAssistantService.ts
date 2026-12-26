import crypto from 'node:crypto';
import {
  Content,
  FunctionCallingConfigMode,
  FunctionDeclaration,
  GoogleGenAI,
  Part,
  Type
} from '@google/genai';
import { AppConfig, isAdminTestEmail, PLAN_POLICIES } from '../config/env';
import { StorageRepository } from '../storage/storageRepository';
import {
  AdminAuditLogRecord,
  ContentInputType,
  PlanTier,
  UserAccount
} from '../types/domain';
import { AccountService } from './accountService';
import { AdminAlertService } from './adminAlertService';
import { CreditError, CreditService } from './creditService';
import { getMonthKey, QuotaService } from './quotaService';
import { TwoFactorService } from './twoFactorService';

export const MAX_ASSISTANT_CREDIT_DELTA = 5000;
export const MAX_ASSISTANT_COST_CAP_USD = 250;
export const MAX_ASSISTANT_DELETE_USERS = 50;
export const PENDING_ACTION_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_TOOL_ROUNDS = 4;

export type AdminAssistantLang = 'vi' | 'en';

export interface AdminAssistantHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

export type AdminWriteToolName =
  | 'propose_change_user_plan'
  | 'propose_adjust_user_credits'
  | 'propose_set_user_disabled'
  | 'propose_update_user_cost_budget'
  | 'propose_reset_user_quota'
  | 'propose_delete_users';

export interface PendingAdminAction {
  actionId: string;
  toolName: AdminWriteToolName;
  adminUid: string;
  adminEmail: string;
  targetUid: string;
  targetEmail: string;
  params: Record<string, unknown>;
  promptSummary: string;
  impactSummaryVi: string;
  impactSummaryEn: string;
  riskLevel: 'low' | 'medium' | 'high';
  riskWarningsVi: string[];
  riskWarningsEn: string[];
  createdAt: string;
  expiresAt: string;
}

export interface AdminAssistantPlanResponse {
  mode: 'plan';
  reply: string;
  modelUsed: string;
  toolsUsed: string[];
  pendingAction: Omit<PendingAdminAction, 'adminUid' | 'adminEmail'> | null;
}

export interface AdminAssistantExecuteResponse {
  mode: 'execute';
  executed: true;
  actionId: string;
  reply: string;
  changes: Record<string, unknown>;
  auditLog: AdminAuditLogRecord;
  targetUid: string;
}

export class AdminAssistantError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    public readonly messageVi: string,
    public readonly messageEn: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(messageEn);
    this.name = 'AdminAssistantError';
  }
}

/**
 * Sliding-window per-admin rate limiter for POST /api/admin/assistant.
 * Protects Vertex AI budget without touching end-user credit balances.
 */
export class AdminAssistantRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly maxRequests = 20,
    private readonly windowMs = 60_000,
    private readonly nowMsFn: () => number = () => Date.now()
  ) {}

  consume(uid: string): { allowed: boolean; retryAfterSeconds: number } {
    const now = this.nowMsFn();
    const cutoff = now - this.windowMs;
    const recent = (this.hits.get(uid) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= this.maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + this.windowMs - now) / 1000)
      );
      this.hits.set(uid, recent);
      return { allowed: false, retryAfterSeconds };
    }
    recent.push(now);
    this.hits.set(uid, recent);
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

export interface AdminAssistantDeps {
  config: AppConfig;
  storage: StorageRepository;
  quotaService: QuotaService;
  creditService: CreditService;
  twoFactorService: TwoFactorService;
  accountService?: AccountService;
  adminAlertService?: AdminAlertService;
  nowFn?: () => Date;
}

const READ_TOOLS = new Set([
  'get_overview_stats',
  'search_users',
  'get_user_credit_details',
  'list_high_usage_or_cost_cap_users',
  'list_audit_logs',
  'get_anomaly_alerts'
]);

const WRITE_TOOLS = new Set<AdminWriteToolName>([
  'propose_change_user_plan',
  'propose_adjust_user_credits',
  'propose_set_user_disabled',
  'propose_update_user_cost_budget',
  'propose_reset_user_quota',
  'propose_delete_users'
]);

const ADMIN_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_overview_stats',
    description:
      'READ-ONLY: Returns Toorex platform overview stats including total users, users by plan (free/pro/unlimited), new users in last 7/30 days, total AI generations by inputType (audio/text/image/video), disabled accounts, and active monthKey.',
    parameters: {
      type: Type.OBJECT,
      properties: {}
    }
  },
  {
    name: 'get_anomaly_alerts',
    description:
      'READ-ONLY: Runs deterministic rule/metric anomaly detection across Firestore (PRO >=80%/100% hard cost cap, >=3 refund_ai_error transactions in 24h, >=10 signups in 1h, and elevated admin lock/delete actions in 24h). Returns { summary: { critical, warning, info }, alerts, metrics, generatedAt }. Never mutates or locks accounts.',
    parameters: {
      type: Type.OBJECT,
      properties: {}
    }
  },
  {
    name: 'search_users',
    description:
      'READ-ONLY: Search users by email, display name, or uid, optionally filtered by plan (free, pro, unlimited). Returns balance, monthly allowance, periodSpendUsd, periodCostCapUsd, usageCount, and security status.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Partial or exact email, displayName, or uid.'
        },
        plan: {
          type: Type.STRING,
          description: 'Optional plan filter: free, pro, or unlimited.'
        },
        limit: {
          type: Type.INTEGER,
          description: 'Maximum rows to return (1-50, default 15).'
        }
      }
    }
  },
  {
    name: 'get_user_credit_details',
    description:
      'READ-ONLY: Inspect a specific user credit balance (planCredits, bonusCredits), periodSpendUsd / periodCostCapUsd, and recent credit_ledger transactions by email or uid.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        emailOrUid: {
          type: Type.STRING,
          description: 'Exact user email address or uid.'
        },
        ledgerLimit: {
          type: Type.INTEGER,
          description: 'Number of recent ledger entries (1-30, default 10).'
        }
      },
      required: ['emailOrUid']
    }
  },
  {
    name: 'list_high_usage_or_cost_cap_users',
    description:
      'READ-ONLY: Lists top active users by periodSpendUsd / usageCount and highlights PRO accounts at or above a cost cap usage threshold (default 80%).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        minCostPercent: {
          type: Type.NUMBER,
          description:
            'Minimum percentage of periodCostCapUsd to flag as high-cost (default 80).'
        },
        topLimit: {
          type: Type.INTEGER,
          description: 'Max users to return in top list (1-30, default 10).'
        }
      }
    }
  },
  {
    name: 'list_audit_logs',
    description:
      'READ-ONLY: Reads recent admin actions from admin_audit_logs including source (admin_ui or admin_ai_assistant).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        limit: {
          type: Type.INTEGER,
          description: 'Maximum audit entries to return (1-50, default 15).'
        }
      }
    }
  },
  {
    name: 'propose_change_user_plan',
    description:
      'WRITE (REQUIRES HUMAN CONFIRMATION): Proposes changing a user subscription plan to free, pro, or unlimited. Does NOT execute immediately.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        emailOrUid: {
          type: Type.STRING,
          description: 'Target user email or uid.'
        },
        plan: {
          type: Type.STRING,
          description: 'New plan tier: free, pro, or unlimited.'
        },
        reason: {
          type: Type.STRING,
          description: 'Optional short reason for audit log.'
        }
      },
      required: ['emailOrUid', 'plan']
    }
  },
  {
    name: 'propose_adjust_user_credits',
    description:
      'WRITE (REQUIRES HUMAN CONFIRMATION): Proposes adding, subtracting, setting, or resetting a user creditBalance. Does NOT execute immediately.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        emailOrUid: {
          type: Type.STRING,
          description: 'Target user email or uid.'
        },
        creditAction: {
          type: Type.STRING,
          description: 'One of: add, subtract, set, reset.'
        },
        creditAmount: {
          type: Type.INTEGER,
          description:
            'Positive integer credit amount (required for add/subtract/set; max 5000 per approval).'
        },
        note: {
          type: Type.STRING,
          description: 'Optional note saved to credit_ledger and admin_audit_logs.'
        }
      },
      required: ['emailOrUid', 'creditAction']
    }
  },
  {
    name: 'propose_set_user_disabled',
    description:
      'WRITE (REQUIRES HUMAN CONFIRMATION): Proposes locking (disabled=true) or unlocking (disabled=false) a user account. Admin can never lock themselves.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        emailOrUid: {
          type: Type.STRING,
          description: 'Target user email or uid.'
        },
        disabled: {
          type: Type.BOOLEAN,
          description: 'true to lock/disable account, false to unlock.'
        },
        reason: {
          type: Type.STRING,
          description: 'Optional short reason for audit log.'
        }
      },
      required: ['emailOrUid', 'disabled']
    }
  },
  {
    name: 'propose_update_user_cost_budget',
    description:
      'WRITE (REQUIRES HUMAN CONFIRMATION): Proposes updating a PRO user periodCostCapUsd (0-250 USD) or resetting their monthly periodSpendUsd to 0.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        emailOrUid: {
          type: Type.STRING,
          description: 'Target user email or uid.'
        },
        periodCostCapUsd: {
          type: Type.NUMBER,
          description: 'Optional new cycle hard cost cap in USD (0 to 250).'
        },
        resetPeriodSpend: {
          type: Type.BOOLEAN,
          description: 'Set true to reset current month periodSpendUsd to 0.'
        },
        reason: {
          type: Type.STRING,
          description: 'Optional short reason for audit log.'
        }
      },
      required: ['emailOrUid']
    }
  },
  {
    name: 'propose_reset_user_quota',
    description:
      'WRITE (REQUIRES HUMAN CONFIRMATION): Proposes resetting or setting a user legacy monthly quotaUsedCount.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        emailOrUid: {
          type: Type.STRING,
          description: 'Target user email or uid.'
        },
        quotaUsedCount: {
          type: Type.INTEGER,
          description: 'New used count for current month (default 0).'
        },
        reason: {
          type: Type.STRING,
          description: 'Optional short reason for audit log.'
        }
      },
      required: ['emailOrUid']
    }
  },
  {
    name: 'propose_delete_users',
    description:
      'WRITE (HIGH RISK — REQUIRES HUMAN CONFIRMATION): Proposes permanently deleting one or more end-user accounts (max 50). Automatically filters out and strictly refuses deleting the signed-in admin or any protected ADMIN_TEST_EMAILS account. Does NOT execute immediately.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        emailsOrUids: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'List of 1 to 50 target user emails or UIDs to delete.'
        },
        reason: {
          type: Type.STRING,
          description: 'Optional short reason for audit log.'
        }
      },
      required: ['emailsOrUids']
    }
  }
];

function normalizeInputType(raw?: ContentInputType): ContentInputType {
  if (raw === 'text' || raw === 'image' || raw === 'video' || raw === 'audio') {
    return raw;
  }
  return 'audio';
}

function buildSystemInstruction(lang: AdminAssistantLang, adminEmail: string): string {
  const langRule =
    lang === 'en'
      ? 'Respond concisely in English using clear bullet points and exact numbers from tool outputs.'
      : 'Trả lời ngắn gọn, mạch lạc bằng Tiếng Việt (dùng gạch đầu dòng rõ ràng, giữ nguyên số liệu chính xác từ công cụ).';

  return [
    'You are the Toorex Admin AI Assistant embedded exclusively inside the authenticated Toorex Admin Control Panel.',
    `Current authenticated administrator: ${adminEmail}.`,
    langRule,
    'STRICT SECURITY & GOVERNANCE RULES:',
    '1. NEVER invent user emails, balances, spend numbers, or audit logs — ALWAYS call the appropriate READ tool first.',
    '2. For ANY state-changing request (changing plan, adding/subtracting/setting/resetting credits, locking/unlocking accounts, changing cost cap, resetting quota, or deleting accounts), ALWAYS call the matching `propose_*` tool so the human admin sees a Confirmation Card and clicks Approve before execution.',
    '3. NEVER propose deleting the signed-in administrator or any ADMIN_TEST_EMAILS protected account; explain clearly that admin accounts are strictly protected.',
    '4. NEVER claim a write action has already been executed during planning; clearly explain that it is awaiting admin confirmation.',
    '5. NEVER expose raw password hashes, salts, encryption keys, or tokens.',
    '6. Keep responses practical, accurate, and directly tied to Toorex Credit Wallet & PRO Hard Cost Cap operations.'
  ].join('\n');
}

export class AdminAssistantService {
  private client: GoogleGenAI | null = null;
  private readonly pendingActions = new Map<string, PendingAdminAction>();
  private readonly nowFn: () => Date;
  private readonly alertService: AdminAlertService;

  constructor(private readonly deps: AdminAssistantDeps) {
    this.nowFn = deps.nowFn ?? (() => new Date());
    this.alertService =
      deps.adminAlertService ??
      new AdminAlertService({
        storage: deps.storage,
        quotaService: deps.quotaService,
        creditService: deps.creditService,
        nowFn: this.nowFn
      });
    if (deps.config.aiMode === 'live') {
      if (deps.config.useVertexAi) {
        this.client = new GoogleGenAI({
          vertexai: true,
          project: deps.config.gcpProjectId,
          location: deps.config.gcpLocation
        });
      } else if (deps.config.geminiApiKey) {
        this.client = new GoogleGenAI({
          apiKey: deps.config.geminiApiKey
        });
      }
    }
  }

  private pruneExpiredActions(): void {
    const nowMs = this.nowFn().getTime();
    for (const [id, action] of this.pendingActions.entries()) {
      if (new Date(action.expiresAt).getTime() <= nowMs) {
        this.pendingActions.delete(id);
      }
    }
  }

  private isSelfTarget(adminUser: UserAccount, targetUser: UserAccount): boolean {
    return (
      targetUser.uid === adminUser.uid ||
      targetUser.email.trim().toLowerCase() ===
        adminUser.email.trim().toLowerCase()
    );
  }

  private async resolveTargetUser(emailOrUid: string): Promise<UserAccount | null> {
    const clean = emailOrUid.trim();
    if (!clean) return null;
    if (clean.includes('@')) {
      return this.deps.storage.getUserByEmail(clean);
    }
    const byUid = await this.deps.storage.getUser(clean);
    if (byUid) return byUid;
    return this.deps.storage.getUserByEmail(clean);
  }

  private async buildUserInfo(user: UserAccount, monthKey: string) {
    const [quotaRec, twoFactor, creditSnap] = await Promise.all([
      this.deps.storage.getMonthlyQuota(user.uid, monthKey),
      this.deps.twoFactorService.getPublicStatus(user.uid),
      this.deps.creditService.getCreditSnapshot(user)
    ]);
    const effectivePlan = this.deps.quotaService.resolveEffectivePlan(user);
    return {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      plan: effectivePlan,
      storedPlan: user.plan,
      verified: Boolean(user.emailVerified),
      twoFactorEnabled: Boolean(twoFactor.enabled),
      disabled: Boolean(user.disabled),
      usageCount: quotaRec.usedCount,
      quotaLimit: PLAN_POLICIES[effectivePlan].monthlyLimit,
      creditBalance: creditSnap.balance,
      planCredits: creditSnap.planCredits,
      bonusCredits: creditSnap.bonusCredits,
      monthlyCreditAllowance: creditSnap.monthlyCreditAllowance,
      periodSpendUsd: creditSnap.periodSpendUsd,
      periodCostCapUsd: creditSnap.periodCostCapUsd,
      periodCostUsagePercent: creditSnap.periodCostUsagePercent,
      isUnlimited: creditSnap.isUnlimited,
      createdAt: user.createdAt
    };
  }

  private async executeReadTool(
    toolName: string,
    args: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const now = this.nowFn();
    const monthKey = getMonthKey(now);

    if (toolName === 'get_overview_stats') {
      const [users, scripts] = await Promise.all([
        this.deps.storage.listAllUsers(500),
        this.deps.storage.listAllScriptsForStats(5000)
      ]);
      const usersByPlan: Record<PlanTier, number> = {
        free: 0,
        pro: 0,
        unlimited: 0
      };
      let disabledUsers = 0;
      let newUsersLast7Days = 0;
      let newUsersLast30Days = 0;
      const nowMs = now.getTime();
      const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

      for (const u of users) {
        const plan = this.deps.quotaService.resolveEffectivePlan(u);
        usersByPlan[plan] += 1;
        if (u.disabled) disabledUsers += 1;
        const createdMs = Date.parse(u.createdAt || '');
        if (Number.isFinite(createdMs)) {
          if (nowMs - createdMs <= sevenDaysMs) newUsersLast7Days += 1;
          if (nowMs - createdMs <= thirtyDaysMs) newUsersLast30Days += 1;
        }
      }

      const usageByInputType: Record<ContentInputType, number> = {
        audio: 0,
        text: 0,
        image: 0,
        video: 0
      };
      for (const s of scripts) {
        usageByInputType[normalizeInputType(s.inputType)] += 1;
      }

      return {
        monthKey,
        totalUsers: users.length,
        newUsersLast7Days,
        newUsersLast30Days,
        usersByPlan,
        disabledUsers,
        totalGenerations: scripts.length,
        usageByInputType
      };
    }

    if (toolName === 'search_users') {
      const query = String(args.query ?? '')
        .trim()
        .toLowerCase();
      const rawPlan = String(args.plan ?? '')
        .trim()
        .toLowerCase();
      const planFilter: PlanTier | null =
        rawPlan === 'free' || rawPlan === 'pro' || rawPlan === 'unlimited'
          ? rawPlan
          : null;
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 15));

      const allUsers = await this.deps.storage.listAllUsers(500);
      const filtered = allUsers.filter((u) => {
        if (planFilter) {
          const eff = this.deps.quotaService.resolveEffectivePlan(u);
          if (eff !== planFilter) return false;
        }
        if (query) {
          const hay = `${u.email} ${u.displayName} ${u.uid}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });

      const items = await Promise.all(
        filtered.slice(0, limit).map((u) => this.buildUserInfo(u, monthKey))
      );
      return {
        monthKey,
        totalMatched: filtered.length,
        users: items
      };
    }

    if (toolName === 'get_user_credit_details') {
      const emailOrUid = String(args.emailOrUid ?? '').trim();
      const user = await this.resolveTargetUser(emailOrUid);
      if (!user) {
        return {
          found: false,
          message: `No user found matching "${emailOrUid}".`
        };
      }
      const ledgerLimit = Math.min(30, Math.max(1, Number(args.ledgerLimit) || 10));
      const [info, ledger] = await Promise.all([
        this.buildUserInfo(user, monthKey),
        this.deps.creditService.listLedger(user.uid, ledgerLimit)
      ]);
      return {
        found: true,
        user: info,
        recentLedger: ledger
      };
    }

    if (toolName === 'list_high_usage_or_cost_cap_users') {
      const minCostPercent = Number.isFinite(Number(args.minCostPercent))
        ? Math.max(0, Number(args.minCostPercent))
        : 80;
      const topLimit = Math.min(30, Math.max(1, Number(args.topLimit) || 10));
      const allUsers = await this.deps.storage.listAllUsers(500);
      const summaries = await Promise.all(
        allUsers.map((u) => this.buildUserInfo(u, monthKey))
      );

      const nearOrOverCostCap = summaries
        .filter(
          (s) =>
            s.periodCostCapUsd !== null &&
            s.periodCostUsagePercent !== null &&
            s.periodCostUsagePercent >= minCostPercent
        )
        .sort(
          (a, b) =>
            (b.periodCostUsagePercent ?? 0) - (a.periodCostUsagePercent ?? 0)
        );

      const topSpenders = summaries
        .slice()
        .sort((a, b) => {
          if (b.periodSpendUsd !== a.periodSpendUsd) {
            return b.periodSpendUsd - a.periodSpendUsd;
          }
          return b.usageCount - a.usageCount;
        })
        .slice(0, topLimit);

      return {
        monthKey,
        thresholdPercent: minCostPercent,
        nearOrOverCostCapCount: nearOrOverCostCap.length,
        nearOrOverCostCap,
        topSpenders
      };
    }

    if (toolName === 'list_audit_logs') {
      const limit = Math.min(50, Math.max(1, Number(args.limit) || 15));
      const items = await this.deps.storage.listAdminAuditLogs(limit);
      return {
        count: items.length,
        items
      };
    }

    if (toolName === 'get_anomaly_alerts') {
      const report = await this.alertService.evaluateAlerts();
      return report as unknown as Record<string, unknown>;
    }

    return { error: `Unknown read tool: ${toolName}` };
  }

  private async preparePendingWriteAction(
    toolName: AdminWriteToolName,
    args: Record<string, unknown>,
    adminUser: UserAccount,
    promptSummary: string
  ): Promise<{
    ok: boolean;
    pendingAction?: PendingAdminAction;
    errorMessage?: string;
  }> {
    this.pruneExpiredActions();
    const nowIso = this.nowFn().toISOString();
    const expiresAt = new Date(
      this.nowFn().getTime() + PENDING_ACTION_TTL_MS
    ).toISOString();
    const actionId = `act_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;

    if (toolName === 'propose_delete_users') {
      const rawInputs: string[] = [];
      if (Array.isArray(args.emailsOrUids)) {
        for (const item of args.emailsOrUids) {
          const val = String(item ?? '').trim();
          if (val) rawInputs.push(val);
        }
      } else if (typeof args.emailOrUid === 'string' && args.emailOrUid.trim()) {
        rawInputs.push(args.emailOrUid.trim());
      }

      const uniqueRefs = Array.from(new Set(rawInputs));
      if (uniqueRefs.length === 0) {
        return {
          ok: false,
          errorMessage:
            'Vui lòng chỉ định ít nhất 1 email hoặc UID tài khoản cần xóa. / Please specify at least 1 email or UID to delete.'
        };
      }
      if (uniqueRefs.length > MAX_ASSISTANT_DELETE_USERS) {
        return {
          ok: false,
          errorMessage: `Giới hạn tối đa ${MAX_ASSISTANT_DELETE_USERS} tài khoản mỗi lần xóa hàng loạt. / Maximum ${MAX_ASSISTANT_DELETE_USERS} accounts per bulk deletion.`
        };
      }

      const deletable: UserAccount[] = [];
      const seenUids = new Set<string>();
      const blockedSelf: string[] = [];
      const blockedProtected: string[] = [];
      const notFound: string[] = [];

      for (const ref of uniqueRefs) {
        const user = await this.resolveTargetUser(ref);
        if (!user) {
          notFound.push(ref);
          continue;
        }
        if (seenUids.has(user.uid)) continue;
        seenUids.add(user.uid);

        if (this.isSelfTarget(adminUser, user)) {
          blockedSelf.push(user.email);
          continue;
        }
        if (isAdminTestEmail(user.email, this.deps.config.adminTestEmails)) {
          blockedProtected.push(user.email);
          continue;
        }
        deletable.push(user);
      }

      if (deletable.length === 0) {
        if (blockedSelf.length > 0) {
          return {
            ok: false,
            errorMessage:
              'Chặn an toàn (CANNOT_DELETE_SELF): Quản trị viên không thể tự xóa tài khoản của chính mình. / Safety block (CANNOT_DELETE_SELF): Administrators cannot delete their own account.'
          };
        }
        if (blockedProtected.length > 0) {
          return {
            ok: false,
            errorMessage: `Chặn an toàn (PROTECTED_ADMIN_ACCOUNT): Không thể xóa tài khoản quản trị được bảo vệ (ADMIN_TEST_EMAILS): ${blockedProtected.join(', ')}.`
          };
        }
        return {
          ok: false,
          errorMessage: `Không tìm thấy tài khoản nào hợp lệ để xóa (${notFound.join(', ')}). / No matching accounts found to delete.`
        };
      }

      const reason = String(args.reason ?? '').trim().slice(0, 200);
      const targetList = deletable.map((u) => ({ uid: u.uid, email: u.email }));
      const skippedProtected = [...blockedSelf, ...blockedProtected];
      const emailsPreview = targetList
        .slice(0, 5)
        .map((t) => t.email)
        .join(', ');
      const extraCount =
        targetList.length > 5 ? ` (+${targetList.length - 5})` : '';

      const riskWarningsVi = [
        'RỦI RO CAO: Xóa vĩnh viễn tài khoản, lịch sử kịch bản, 2FA và sổ cái credit — không thể hoàn tác!'
      ];
      const riskWarningsEn = [
        'HIGH RISK: Permanently deletes user account(s), scripts, 2FA security records, and credit ledger — irreversible!'
      ];
      if (skippedProtected.length > 0) {
        riskWarningsVi.push(
          `Đã tự động loại bỏ tài khoản quản trị được bảo vệ: ${skippedProtected.join(', ')}.`
        );
        riskWarningsEn.push(
          `Automatically excluded protected admin account(s): ${skippedProtected.join(', ')}.`
        );
      }
      if (notFound.length > 0) {
        riskWarningsVi.push(
          `Không tìm thấy ${notFound.length} mục: ${notFound.slice(0, 3).join(', ')}.`
        );
        riskWarningsEn.push(
          `${notFound.length} target(s) not found: ${notFound.slice(0, 3).join(', ')}.`
        );
      }

      const pending: PendingAdminAction = {
        actionId,
        toolName: 'propose_delete_users',
        adminUid: adminUser.uid,
        adminEmail: adminUser.email,
        targetUid:
          targetList.length === 1
            ? targetList[0].uid
            : `bulk:${targetList.length}`,
        targetEmail:
          targetList.length === 1
            ? targetList[0].email
            : `${targetList.length} accounts`,
        params: {
          targets: targetList,
          ...(skippedProtected.length > 0 ? { skippedProtected } : {}),
          ...(notFound.length > 0 ? { notFound } : {}),
          ...(reason ? { reason } : {})
        },
        promptSummary: promptSummary.slice(0, 240),
        impactSummaryVi:
          targetList.length === 1
            ? `XÓA VĨNH VIỄN tài khoản ${targetList[0].email} (${targetList[0].uid}).`
            : `XÓA VĨNH VIỄN ${targetList.length} tài khoản: ${emailsPreview}${extraCount}.`,
        impactSummaryEn:
          targetList.length === 1
            ? `PERMANENTLY DELETE account ${targetList[0].email} (${targetList[0].uid}).`
            : `PERMANENTLY DELETE ${targetList.length} accounts: ${emailsPreview}${extraCount}.`,
        riskLevel: 'high',
        riskWarningsVi,
        riskWarningsEn,
        createdAt: nowIso,
        expiresAt
      };

      this.pendingActions.set(actionId, pending);
      return { ok: true, pendingAction: pending };
    }

    const emailOrUid = String(args.emailOrUid ?? '').trim();
    const targetUser = await this.resolveTargetUser(emailOrUid);
    if (!targetUser) {
      return {
        ok: false,
        errorMessage: `Không tìm thấy tài khoản khớp "${emailOrUid}". / User "${emailOrUid}" was not found.`
      };
    }

    const monthKey = getMonthKey(this.nowFn());
    const currentSnap = await this.deps.creditService.getCreditSnapshot(targetUser);

    let params: Record<string, unknown> = {};
    let impactSummaryVi = '';
    let impactSummaryEn = '';
    let riskLevel: 'low' | 'medium' | 'high' = 'medium';
    const riskWarningsVi: string[] = [];
    const riskWarningsEn: string[] = [];

    if (toolName === 'propose_change_user_plan') {
      const nextPlan = String(args.plan ?? '')
        .trim()
        .toLowerCase() as PlanTier;
      if (!['free', 'pro', 'unlimited'].includes(nextPlan)) {
        return {
          ok: false,
          errorMessage: 'Gói mới phải là free, pro hoặc unlimited.'
        };
      }
      const reason = String(args.reason ?? '').trim().slice(0, 200);
      params = { plan: nextPlan, ...(reason ? { reason } : {}) };
      impactSummaryVi = `Đổi gói tài khoản ${targetUser.email} từ ${targetUser.plan.toUpperCase()} → ${nextPlan.toUpperCase()}${nextPlan === 'pro' ? ' (cấp 250 credits/tháng & trần chi phí $2.27/tháng)' : ''}.`;
      impactSummaryEn = `Change ${targetUser.email} plan from ${targetUser.plan.toUpperCase()} → ${nextPlan.toUpperCase()}${nextPlan === 'pro' ? ' (grants 250 credits/month & $2.27 monthly hard cost cap)' : ''}.`;
      riskLevel = nextPlan === 'unlimited' ? 'high' : 'medium';
      if (nextPlan === 'unlimited') {
        riskWarningsVi.push(
          'Gói UNLIMITED miễn trừ trừ credit và miễn trừ trần chi phí cứng.'
        );
        riskWarningsEn.push(
          'UNLIMITED exempts the account from credit deductions and the hard cost cap.'
        );
      }
    } else if (toolName === 'propose_adjust_user_credits') {
      const creditAction = String(args.creditAction ?? '')
        .trim()
        .toLowerCase();
      if (!['add', 'subtract', 'set', 'reset'].includes(creditAction)) {
        return {
          ok: false,
          errorMessage: 'creditAction phải là add, subtract, set hoặc reset.'
        };
      }
      const rawAmount = Number(args.creditAmount ?? 0);
      const creditAmount = Number.isFinite(rawAmount) ? Math.floor(rawAmount) : 0;

      if ((creditAction === 'add' || creditAction === 'subtract') && creditAmount <= 0) {
        return {
          ok: false,
          errorMessage: 'Số lượng credit cộng/trừ phải lớn hơn 0.'
        };
      }
      if (creditAction !== 'reset' && creditAmount > MAX_ASSISTANT_CREDIT_DELTA) {
        return {
          ok: false,
          errorMessage: `Giới hạn an toàn tối đa ${MAX_ASSISTANT_CREDIT_DELTA} credits cho mỗi lần duyệt qua Trợ lý AI.`
        };
      }
      if (creditAction === 'subtract' && creditAmount > currentSnap.balance) {
        return {
          ok: false,
          errorMessage: `Không thể trừ ${creditAmount} credits vì số dư hiện tại chỉ còn ${currentSnap.balance} credits (chặn số dư âm).`
        };
      }
      const note = String(args.note ?? '').trim().slice(0, 200);
      params = {
        creditAction,
        ...(creditAction !== 'reset' ? { creditAmount } : {}),
        ...(note ? { note } : {})
      };
      const actionDescVi: Record<string, string> = {
        add: `Cộng +${creditAmount} credits (từ ${currentSnap.balance} → ${currentSnap.balance + creditAmount})`,
        subtract: `Trừ -${creditAmount} credits (từ ${currentSnap.balance} → ${currentSnap.balance - creditAmount})`,
        set: `Đặt số dư = ${creditAmount} credits (hiện tại: ${currentSnap.balance})`,
        reset: `Đặt lại số dư về mặc định theo gói (${currentSnap.monthlyCreditAllowance} credits)`
      };
      const actionDescEn: Record<string, string> = {
        add: `Add +${creditAmount} credits (${currentSnap.balance} → ${currentSnap.balance + creditAmount})`,
        subtract: `Subtract -${creditAmount} credits (${currentSnap.balance} → ${currentSnap.balance - creditAmount})`,
        set: `Set balance to ${creditAmount} credits (current: ${currentSnap.balance})`,
        reset: `Reset balance to plan default (${currentSnap.monthlyCreditAllowance} credits)`
      };
      impactSummaryVi = `${actionDescVi[creditAction]} cho ${targetUser.email}.`;
      impactSummaryEn = `${actionDescEn[creditAction]} for ${targetUser.email}.`;
      riskLevel = creditAmount >= 500 || creditAction === 'reset' ? 'high' : 'low';
      if (creditAmount >= 500) {
        riskWarningsVi.push('Biên độ điều chỉnh lớn (≥ 500 credits). Hãy kiểm tra kỹ trước khi duyệt.');
        riskWarningsEn.push('Large credit delta (≥ 500 credits). Double-check before approving.');
      }
    } else if (toolName === 'propose_set_user_disabled') {
      const disabled = Boolean(args.disabled);
      if (disabled && this.isSelfTarget(adminUser, targetUser)) {
        return {
          ok: false,
          errorMessage:
            'Chặn an toàn: Quản trị viên không được phép tự khóa tài khoản của chính mình. / Safety block: Administrators cannot disable their own account.'
        };
      }
      const reason = String(args.reason ?? '').trim().slice(0, 200);
      params = { disabled, ...(reason ? { reason } : {}) };
      impactSummaryVi = disabled
        ? `KHÓA tài khoản ${targetUser.email} (chặn đăng nhập và mọi API ngay lập tức).`
        : `MỞ KHÓA tài khoản ${targetUser.email} để hoạt động lại bình thường.`;
      impactSummaryEn = disabled
        ? `DISABLE account ${targetUser.email} (blocks sign-in and all API calls immediately).`
        : `RE-ENABLE account ${targetUser.email} to restore full access.`;
      riskLevel = disabled ? 'high' : 'medium';
      if (disabled) {
        riskWarningsVi.push('Người dùng sẽ bị đăng xuất và chặn truy cập ngay sau khi xác nhận.');
        riskWarningsEn.push('The user will be immediately blocked from signing in and calling APIs.');
      }
    } else if (toolName === 'propose_update_user_cost_budget') {
      const hasCap =
        args.periodCostCapUsd !== undefined && args.periodCostCapUsd !== null;
      const resetPeriodSpend = args.resetPeriodSpend === true;
      if (!hasCap && !resetPeriodSpend) {
        return {
          ok: false,
          errorMessage: 'Cần truyền periodCostCapUsd hoặc resetPeriodSpend=true.'
        };
      }
      let nextCap: number | undefined;
      if (hasCap) {
        const parsedCap = Number(args.periodCostCapUsd);
        if (
          !Number.isFinite(parsedCap) ||
          parsedCap < 0 ||
          parsedCap > MAX_ASSISTANT_COST_CAP_USD
        ) {
          return {
            ok: false,
            errorMessage: `Trần chi phí phải nằm trong khoảng 0 đến ${MAX_ASSISTANT_COST_CAP_USD} USD.`
          };
        }
        nextCap = Math.round(parsedCap * 10000) / 10000;
      }
      const reason = String(args.reason ?? '').trim().slice(0, 200);
      params = {
        ...(nextCap !== undefined ? { periodCostCapUsd: nextCap } : {}),
        ...(resetPeriodSpend ? { resetPeriodSpend: true } : {}),
        ...(reason ? { reason } : {})
      };
      const partsVi: string[] = [];
      const partsEn: string[] = [];
      if (nextCap !== undefined) {
        partsVi.push(
          `đặt trần chi phí kỳ = $${nextCap.toFixed(2)} USD (hiện tại: ${currentSnap.periodCostCapUsd !== null ? `$${currentSnap.periodCostCapUsd.toFixed(2)}` : '∞'})`
        );
        partsEn.push(
          `set cycle cost cap to $${nextCap.toFixed(2)} USD (current: ${currentSnap.periodCostCapUsd !== null ? `$${currentSnap.periodCostCapUsd.toFixed(2)}` : '∞'})`
        );
      }
      if (resetPeriodSpend) {
        partsVi.push(
          `reset chi phí đã dùng kỳ ${monthKey} từ $${currentSnap.periodSpendUsd.toFixed(4)} về $0.00`
        );
        partsEn.push(
          `reset ${monthKey} spend from $${currentSnap.periodSpendUsd.toFixed(4)} to $0.00`
        );
      }
      impactSummaryVi = `Cập nhật ngân sách cho ${targetUser.email}: ${partsVi.join(' và ')}.`;
      impactSummaryEn = `Update budget for ${targetUser.email}: ${partsEn.join(' and ')}.`;
      riskLevel = (nextCap ?? 0) > 10 || resetPeriodSpend ? 'high' : 'medium';
      if ((nextCap ?? 0) > 10) {
        riskWarningsVi.push('Trần chi phí mới vượt $10 USD/tháng — có thể ảnh hưởng biên lợi nhuận gói PRO.');
        riskWarningsEn.push('New cost cap exceeds $10 USD/month — may impact PRO plan margin.');
      }
    } else if (toolName === 'propose_reset_user_quota') {
      const nextUsed = Math.max(0, Math.floor(Number(args.quotaUsedCount ?? 0) || 0));
      const reason = String(args.reason ?? '').trim().slice(0, 200);
      params = { quotaUsedCount: nextUsed, ...(reason ? { reason } : {}) };
      impactSummaryVi = `Đặt lại số lượt đã dùng (quota tháng ${monthKey}) của ${targetUser.email} về ${nextUsed}.`;
      impactSummaryEn = `Set monthly quota used count (${monthKey}) for ${targetUser.email} to ${nextUsed}.`;
      riskLevel = 'low';
    }

    const pending: PendingAdminAction = {
      actionId,
      toolName,
      adminUid: adminUser.uid,
      adminEmail: adminUser.email,
      targetUid: targetUser.uid,
      targetEmail: targetUser.email,
      params,
      promptSummary: promptSummary.slice(0, 240),
      impactSummaryVi,
      impactSummaryEn,
      riskLevel,
      riskWarningsVi,
      riskWarningsEn,
      createdAt: nowIso,
      expiresAt
    };

    this.pendingActions.set(actionId, pending);
    return { ok: true, pendingAction: pending };
  }

  private toPublicPendingAction(
    pending: PendingAdminAction | null
  ): Omit<PendingAdminAction, 'adminUid' | 'adminEmail'> | null {
    if (!pending) return null;
    return {
      actionId: pending.actionId,
      toolName: pending.toolName,
      targetUid: pending.targetUid,
      targetEmail: pending.targetEmail,
      params: pending.params,
      promptSummary: pending.promptSummary,
      impactSummaryVi: pending.impactSummaryVi,
      impactSummaryEn: pending.impactSummaryEn,
      riskLevel: pending.riskLevel,
      riskWarningsVi: pending.riskWarningsVi,
      riskWarningsEn: pending.riskWarningsEn,
      createdAt: pending.createdAt,
      expiresAt: pending.expiresAt
    };
  }

  /**
   * Deterministic intent planner used in sandbox/test mode (`aiMode: 'mock'`)
   * and as a safe fallback if Vertex AI encounters transient network issues.
   */
  private async runDeterministicPlan(
    message: string,
    lang: AdminAssistantLang,
    adminUser: UserAccount
  ): Promise<AdminAssistantPlanResponse> {
    const trimmed = message.trim();
    const lower = trimmed.toLowerCase();
    const allEmailMatches = Array.from(
      trimmed.matchAll(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g),
      (m) => m[0]
    );
    const allUidMatches = Array.from(
      trimmed.matchAll(/\b(?:local|usr|uid)_[a-zA-Z0-9_-]{4,}\b/g),
      (m) => m[0]
    );
    const allTargetRefs = Array.from(
      new Set([...allEmailMatches, ...allUidMatches])
    );
    const targetRef = allTargetRefs[0] ?? '';
    const toolsUsed: string[] = [];

    // 1. Check WRITE intents first (always produce pendingAction, never mutate directly!)
    const isDelete =
      /(?:^|\s)(?:xóa|xoa|delete|remove|purge)(?=$|\s)/iu.test(lower);
    if (isDelete && allTargetRefs.length > 0) {
      toolsUsed.push('propose_delete_users');
      const prep = await this.preparePendingWriteAction(
        'propose_delete_users',
        { emailsOrUids: allTargetRefs },
        adminUser,
        trimmed
      );
      if (!prep.ok || !prep.pendingAction) {
        return {
          mode: 'plan',
          reply: prep.errorMessage || 'Cannot propose account deletion.',
          modelUsed: `${this.deps.config.geminiModel} (deterministic-guard)`,
          toolsUsed,
          pendingAction: null
        };
      }
      const publicPending = this.toPublicPendingAction(prep.pendingAction)!;
      return {
        mode: 'plan',
        reply:
          lang === 'en'
            ? `Prepared high-risk deletion awaiting your explicit approval: ${publicPending.impactSummaryEn}`
            : `Đã tạo đề xuất XÓA VĨNH VIỄN (rủi ro cao) chờ bạn xác nhận: ${publicPending.impactSummaryVi}`,
        modelUsed: `${this.deps.config.geminiModel} (deterministic-guard)`,
        toolsUsed,
        pendingAction: publicPending
      };
    }

    const isUnlock =
      /(?:^|\s)(?:mở khóa|mo khoa|unlock|re-?enable|enable)(?=$|\s)/iu.test(
        lower
      );
    const isLock =
      !isUnlock &&
      /(?:^|\s)(?:khóa|khoa|lock|disable|ban|suspend)(?=$|\s)/iu.test(lower);

    if ((isLock || isUnlock) && targetRef) {
      toolsUsed.push('propose_set_user_disabled');
      const prep = await this.preparePendingWriteAction(
        'propose_set_user_disabled',
        { emailOrUid: targetRef, disabled: isLock },
        adminUser,
        trimmed
      );
      if (!prep.ok || !prep.pendingAction) {
        return {
          mode: 'plan',
          reply: prep.errorMessage || 'Cannot propose lock/unlock action.',
          modelUsed: `${this.deps.config.geminiModel} (deterministic-guard)`,
          toolsUsed,
          pendingAction: null
        };
      }
      const publicPending = this.toPublicPendingAction(prep.pendingAction)!;
      return {
        mode: 'plan',
        reply:
          lang === 'en'
            ? `Prepared action awaiting your approval: ${publicPending.impactSummaryEn}`
            : `Đã tạo đề xuất chờ bạn xác nhận: ${publicPending.impactSummaryVi}`,
        modelUsed: `${this.deps.config.geminiModel} (deterministic-guard)`,
        toolsUsed,
        pendingAction: publicPending
      };
    }

    const isCreditWrite =
      /(?:^|\s)(?:cộng|cong|thêm|them|trừ|tru|nạp|nap|add|subtract|deduct|set|reset|đặt lại|dat lai)(?=$|\s)/iu.test(
        lower
      ) && /\b(?:credit|credits|cr)\b/i.test(lower);

    if (isCreditWrite && targetRef) {
      toolsUsed.push('propose_adjust_user_credits');
      const isReset = /(?:^|\s)(?:reset|đặt lại|dat lai)(?=$|\s)/iu.test(lower);
      const isSub = /(?:^|\s)(?:trừ|tru|subtract|deduct)(?=$|\s)/iu.test(lower);
      const isSet =
        /(?:^|\s)(?:đặt số dư|set balance|set credit|set)(?=$|\s)/iu.test(lower) &&
        !isReset;
      const creditAction = isReset
        ? 'reset'
        : isSub
          ? 'subtract'
          : isSet
            ? 'set'
            : 'add';
      const numMatch =
        trimmed.match(/(?:\+|-)?\b(\d{1,6})\s*(?:credits?|cr)\b/i) ??
        trimmed.match(
          /(?:^|\s)(?:cộng|cong|trừ|tru|add|subtract|set)\s*\+?(\d{1,6})\b/iu
        );
      const creditAmount = numMatch ? Number(numMatch[1]) : 0;

      const prep = await this.preparePendingWriteAction(
        'propose_adjust_user_credits',
        { emailOrUid: targetRef, creditAction, creditAmount },
        adminUser,
        trimmed
      );
      if (!prep.ok || !prep.pendingAction) {
        return {
          mode: 'plan',
          reply: prep.errorMessage || 'Cannot propose credit adjustment.',
          modelUsed: `${this.deps.config.geminiModel} (deterministic-guard)`,
          toolsUsed,
          pendingAction: null
        };
      }
      const publicPending = this.toPublicPendingAction(prep.pendingAction)!;
      return {
        mode: 'plan',
        reply:
          lang === 'en'
            ? `Prepared credit adjustment awaiting your confirmation: ${publicPending.impactSummaryEn}`
            : `Đã chuẩn bị lệnh điều chỉnh Credit chờ bạn xác nhận: ${publicPending.impactSummaryVi}`,
        modelUsed: `${this.deps.config.geminiModel} (deterministic-guard)`,
        toolsUsed,
        pendingAction: publicPending
      };
    }

    const planChangeMatch = lower.match(
      /(?:đổi gói|doi goi|nâng cấp|nang cap|hạ gói|ha goi|change plan|upgrade|downgrade|set plan)[^a-z]*(free|pro|unlimited)\b/iu
    );
    if (planChangeMatch && targetRef) {
      toolsUsed.push('propose_change_user_plan');
      const prep = await this.preparePendingWriteAction(
        'propose_change_user_plan',
        { emailOrUid: targetRef, plan: planChangeMatch[1].toLowerCase() },
        adminUser,
        trimmed
      );
      if (!prep.ok || !prep.pendingAction) {
        return {
          mode: 'plan',
          reply: prep.errorMessage || 'Cannot propose plan change.',
          modelUsed: `${this.deps.config.geminiModel} (deterministic-guard)`,
          toolsUsed,
          pendingAction: null
        };
      }
      const publicPending = this.toPublicPendingAction(prep.pendingAction)!;
      return {
        mode: 'plan',
        reply:
          lang === 'en'
            ? `Prepared plan update awaiting your confirmation: ${publicPending.impactSummaryEn}`
            : `Đã chuẩn bị lệnh đổi gói chờ bạn xác nhận: ${publicPending.impactSummaryVi}`,
        modelUsed: `${this.deps.config.geminiModel} (deterministic-guard)`,
        toolsUsed,
        pendingAction: publicPending
      };
    }

    // 2. READ intents
    if (
      /(?:cảnh báo|canh bao|bất thường|bat thuong|anomal|alert|refund_ai_error|đột biến|dot bien|rủi ro|rui ro)/iu.test(
        lower
      )
    ) {
      toolsUsed.push('get_anomaly_alerts');
      const report = await this.alertService.evaluateAlerts();
      const s = report.summary;
      const lines = report.alerts
        .slice(0, 8)
        .map((a) =>
          lang === 'en'
            ? `• [${a.severity.toUpperCase()}] ${a.titleEn} — ${a.messageEn}`
            : `• [${a.severity.toUpperCase()}] ${a.titleVi} — ${a.messageVi}`
        );
      return {
        mode: 'plan',
        reply:
          lang === 'en'
            ? `Anomaly Alert Summary (Critical: ${s.critical}, Warning: ${s.warning}, Info: ${s.info}):\n${lines.join('\n') || '• All systems nominal — no active anomaly alerts.'}`
            : `Tóm tắt Cảnh báo Bất thường (Nghiêm trọng: ${s.critical}, Cảnh báo: ${s.warning}, Thông tin: ${s.info}):\n${lines.join('\n') || '• Hệ thống ổn định — hiện không có cảnh báo bất thường nào.'}`,
        modelUsed: `${this.deps.config.geminiModel} (deterministic-guard)`,
        toolsUsed,
        pendingAction: null
      };
    }

    if (/(?:audit|nhật ký|nhat ky|\blog\b)/iu.test(lower)) {
      toolsUsed.push('list_audit_logs');
      const res = await this.executeReadTool('list_audit_logs', { limit: 10 });
      const items = res.items as AdminAuditLogRecord[];
      const lines = items
        .slice(0, 5)
        .map(
          (l) =>
            `• ${l.createdAt.slice(0, 16).replace('T', ' ')} — ${l.adminEmail} → ${l.targetEmail} (${Object.keys(l.changes || {}).join(', ')})`
        );
      return {
        mode: 'plan',
        reply:
          lang === 'en'
            ? `Latest ${items.length} audit log entries:\n${lines.join('\n') || 'None yet.'}`
            : `Có ${items.length} mục nhật ký kiểm soát gần nhất:\n${lines.join('\n') || 'Chưa có mục nào.'}`,
        modelUsed: `${this.deps.config.geminiModel} (deterministic-guard)`,
        toolsUsed,
        pendingAction: null
      };
    }

    if (
      /(?:80%|trần|tran|cost cap|chi phí|chi phi|spend|nhiều nhất|\btop\b)/iu.test(
        lower
      )
    ) {
      toolsUsed.push('list_high_usage_or_cost_cap_users');
      const res = await this.executeReadTool(
        'list_high_usage_or_cost_cap_users',
        { minCostPercent: 80, topLimit: 5 }
      );
      const flagged = res.nearOrOverCostCap as Array<{
        email: string;
        periodSpendUsd: number;
        periodCostCapUsd: number | null;
        periodCostUsagePercent: number | null;
      }>;
      const top = res.topSpenders as Array<{
        email: string;
        plan: string;
        periodSpendUsd: number;
        usageCount: number;
      }>;
      const flaggedTxt = flagged.length
        ? flagged
            .map(
              (u) =>
                `• ${u.email}: $${u.periodSpendUsd.toFixed(4)} / $${(u.periodCostCapUsd ?? 0).toFixed(2)} (${u.periodCostUsagePercent ?? 0}%)`
            )
            .join('\n')
        : lang === 'en'
          ? '• None currently ≥ 80% of cost cap.'
          : '• Hiện chưa có tài khoản PRO nào chạm/vượt 80% trần chi phí.';
      const topTxt = top
        .map(
          (u) =>
            `• ${u.email} (${u.plan.toUpperCase()}): $${u.periodSpendUsd.toFixed(4)} USD, ${u.usageCount} lượt`
        )
        .join('\n');
      return {
        mode: 'plan',
        reply:
          lang === 'en'
            ? `Accounts ≥ 80% Hard Cost Cap (${flagged.length}):\n${flaggedTxt}\n\nTop usage/spend this month:\n${topTxt}`
            : `Tài khoản chạm/vượt 80% trần chi phí (${flagged.length}):\n${flaggedTxt}\n\nTop sử dụng/chi phí tháng này:\n${topTxt}`,
        modelUsed: `${this.deps.config.geminiModel} (deterministic-guard)`,
        toolsUsed,
        pendingAction: null
      };
    }

    if (targetRef) {
      toolsUsed.push('get_user_credit_details');
      const res = await this.executeReadTool('get_user_credit_details', {
        emailOrUid: targetRef,
        ledgerLimit: 5
      });
      if (!res.found) {
        return {
          mode: 'plan',
          reply:
            lang === 'en'
              ? `No user found matching ${targetRef}.`
              : `Không tìm thấy người dùng khớp ${targetRef}.`,
          modelUsed: `${this.deps.config.geminiModel} (deterministic-guard)`,
          toolsUsed,
          pendingAction: null
        };
      }
      const u = res.user as {
        email: string;
        plan: string;
        creditBalance: number;
        monthlyCreditAllowance: number;
        periodSpendUsd: number;
        periodCostCapUsd: number | null;
        isUnlimited: boolean;
        disabled: boolean;
      };
      const balStr = u.isUnlimited
        ? '∞'
        : `${u.creditBalance}/${u.monthlyCreditAllowance}`;
      const capStr =
        u.periodCostCapUsd !== null
          ? `$${u.periodSpendUsd.toFixed(4)} / $${u.periodCostCapUsd.toFixed(2)}`
          : `$${u.periodSpendUsd.toFixed(4)} / ∞`;
      return {
        mode: 'plan',
        reply:
          lang === 'en'
            ? `User ${u.email} (${u.plan.toUpperCase()}):\n• Credits: ${balStr}\n• Period Spend / Cap: ${capStr}\n• Status: ${u.disabled ? 'Disabled' : 'Active'}`
            : `Thông tin tài khoản ${u.email} (${u.plan.toUpperCase()}):\n• Số dư Credit: ${balStr}\n• Chi phí kỳ / Trần: ${capStr}\n• Trạng thái: ${u.disabled ? 'Đã khóa' : 'Hoạt động'}`,
        modelUsed: `${this.deps.config.geminiModel} (deterministic-guard)`,
        toolsUsed,
        pendingAction: null
      };
    }

    // Default: platform overview stats
    toolsUsed.push('get_overview_stats');
    const ov = await this.executeReadTool('get_overview_stats', {});
    const byPlan = ov.usersByPlan as Record<PlanTier, number>;
    const byIn = ov.usageByInputType as Record<ContentInputType, number>;
    return {
      mode: 'plan',
      reply:
        lang === 'en'
          ? `Toorex Overview (${String(ov.monthKey)}):\n• Total users: ${String(ov.totalUsers)} (FREE: ${byPlan.free}, PRO: ${byPlan.pro}, UNLIMITED: ${byPlan.unlimited}; +${String(ov.newUsersLast7Days)} in 7d)\n• Total AI generations: ${String(ov.totalGenerations)} (Audio: ${byIn.audio}, Text: ${byIn.text}, Image: ${byIn.image}, Video: ${byIn.video})\n• Disabled accounts: ${String(ov.disabledUsers)}`
          : `Tổng quan Toorex (${String(ov.monthKey)}):\n• Tổng người dùng: ${String(ov.totalUsers)} (FREE: ${byPlan.free}, PRO: ${byPlan.pro}, UNLIMITED: ${byPlan.unlimited}; mới 7 ngày: ${String(ov.newUsersLast7Days)})\n• Tổng lượt xử lý AI: ${String(ov.totalGenerations)} (Ghi âm: ${byIn.audio}, Văn bản: ${byIn.text}, Hình ảnh: ${byIn.image}, Video: ${byIn.video})\n• Tài khoản đang khóa: ${String(ov.disabledUsers)}`,
      modelUsed: `${this.deps.config.geminiModel} (deterministic-guard)`,
      toolsUsed,
      pendingAction: null
    };
  }

  /**
   * Plan mode (`mode: 'plan'`): runs Vertex AI Gemini Function Calling loop.
   * READ tools execute immediately; WRITE tools NEVER execute here — they return
   * a signed/stored `pendingAction` awaiting explicit Human-in-the-Loop confirmation.
   */
  async plan(params: {
    adminUser: UserAccount;
    message: string;
    lang: AdminAssistantLang;
    history?: AdminAssistantHistoryTurn[];
  }): Promise<AdminAssistantPlanResponse> {
    const startedMs = Date.now();
    this.pruneExpiredActions();

    if (!this.client) {
      return this.runDeterministicPlan(
        params.message,
        params.lang,
        params.adminUser
      );
    }

    const contents: Content[] = [];
    for (const turn of (params.history ?? []).slice(-8)) {
      contents.push({
        role: turn.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: turn.content.slice(0, 1000) }]
      });
    }
    contents.push({
      role: 'user',
      parts: [{ text: params.message }]
    });

    const toolsUsed: string[] = [];
    let pendingAction: PendingAdminAction | null = null;
    const systemInstruction = buildSystemInstruction(
      params.lang,
      params.adminUser.email
    );

    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
        const response = await this.client.models.generateContent({
          model: this.deps.config.geminiModel,
          contents,
          config: {
            systemInstruction,
            temperature: 0.2,
            tools: [{ functionDeclarations: ADMIN_FUNCTION_DECLARATIONS }],
            toolConfig: {
              functionCallingConfig: {
                mode: FunctionCallingConfigMode.AUTO
              }
            }
          }
        });

        const calls = response.functionCalls ?? [];
        if (calls.length === 0) {
          const text = (response.text ?? '').trim();
          const publicPending = this.toPublicPendingAction(pendingAction);
          console.info(
            JSON.stringify({
              tag: 'admin_ai_assistant',
              mode: 'plan',
              adminEmail: params.adminUser.email,
              toolsUsed,
              hasPendingAction: Boolean(publicPending),
              latencyMs: Date.now() - startedMs
            })
          );
          return {
            mode: 'plan',
            reply:
              text ||
              (publicPending
                ? params.lang === 'en'
                  ? publicPending.impactSummaryEn
                  : publicPending.impactSummaryVi
                : params.lang === 'en'
                  ? 'Done.'
                  : 'Đã hoàn tất kiểm tra.'),
            modelUsed: this.deps.config.geminiModel,
            toolsUsed,
            pendingAction: publicPending
          };
        }

        // Preserve model's functionCall turn in conversation
        const modelContent = response.candidates?.[0]?.content;
        if (modelContent) {
          contents.push(modelContent);
        }

        const responseParts: Part[] = [];
        for (const call of calls) {
          const name = call.name || '';
          const args = (call.args ?? {}) as Record<string, unknown>;
          toolsUsed.push(name);

          if (READ_TOOLS.has(name)) {
            const readResult = await this.executeReadTool(name, args);
            responseParts.push({
              functionResponse: {
                name,
                response: readResult
              }
            });
          } else if (WRITE_TOOLS.has(name as AdminWriteToolName)) {
            const prep = await this.preparePendingWriteAction(
              name as AdminWriteToolName,
              args,
              params.adminUser,
              params.message
            );
            if (prep.ok && prep.pendingAction) {
              pendingAction = prep.pendingAction;
              responseParts.push({
                functionResponse: {
                  name,
                  response: {
                    status: 'PENDING_ADMIN_CONFIRMATION',
                    actionId: prep.pendingAction.actionId,
                    targetEmail: prep.pendingAction.targetEmail,
                    impactSummary:
                      params.lang === 'en'
                        ? prep.pendingAction.impactSummaryEn
                        : prep.pendingAction.impactSummaryVi,
                    riskLevel: prep.pendingAction.riskLevel
                  }
                }
              });
            } else {
              responseParts.push({
                functionResponse: {
                  name,
                  response: {
                    status: 'REJECTED_BY_SAFETY_GUARD',
                    error: prep.errorMessage || 'Action rejected by safety policy.'
                  }
                }
              });
            }
          } else {
            responseParts.push({
              functionResponse: {
                name,
                response: { error: `Tool "${name}" is not permitted.` }
              }
            });
          }
        }

        contents.push({
          role: 'user',
          parts: responseParts
        });
      }

      const publicPending = this.toPublicPendingAction(pendingAction);
      return {
        mode: 'plan',
        reply: publicPending
          ? params.lang === 'en'
            ? publicPending.impactSummaryEn
            : publicPending.impactSummaryVi
          : params.lang === 'en'
            ? 'Completed tool checks.'
            : 'Đã hoàn tất tra cứu dữ liệu.',
        modelUsed: this.deps.config.geminiModel,
        toolsUsed,
        pendingAction: publicPending
      };
    } catch (err) {
      console.error(
        '[Toorex Admin AI] Vertex AI function calling fallback triggered:',
        err
      );
      return this.runDeterministicPlan(
        params.message,
        params.lang,
        params.adminUser
      );
    }
  }

  /**
   * Execute mode (`mode: 'execute'`): strictly requires explicit admin confirmation,
   * re-verifies admin ownership & safety invariants, performs the mutation via the
   * exact same backend services as `adminRoutes.ts`, and records full provenance
   * (`source: 'admin_ai_assistant'`, `actionId`, `promptSummary`) in `admin_audit_logs`.
   */
  async execute(params: {
    adminUser: UserAccount;
    actionId: string;
    confirm: boolean;
    lang: AdminAssistantLang;
  }): Promise<AdminAssistantExecuteResponse> {
    this.pruneExpiredActions();

    if (!params.confirm) {
      throw new AdminAssistantError(
        400,
        'CONFIRMATION_REQUIRED',
        'Vui lòng xác nhận rõ ràng (confirm: true) trước khi thực thi lệnh ghi.',
        'Explicit confirmation (confirm: true) is required before executing a write action.'
      );
    }

    const pending = this.pendingActions.get(params.actionId);
    if (!pending) {
      throw new AdminAssistantError(
        404,
        'ACTION_NOT_FOUND_OR_EXPIRED',
        'Lệnh chờ duyệt không tồn tại, đã được thực thi hoặc đã hết hạn (10 phút). Hãy yêu cầu trợ lý lập lại đề xuất mới.',
        'Pending action was not found, already executed, or expired (10-minute TTL). Please ask the assistant to prepare it again.'
      );
    }

    if (pending.adminUid !== params.adminUser.uid) {
      throw new AdminAssistantError(
        403,
        'FORBIDDEN',
        'Lệnh chờ duyệt này thuộc về một quản trị viên khác.',
        'This pending action belongs to a different administrator.'
      );
    }

    if (pending.toolName === 'propose_delete_users') {
      const rawTargets = Array.isArray(pending.params.targets)
        ? (pending.params.targets as Array<{ uid?: string; email?: string }>)
        : [];
      const uids = Array.from(
        new Set(
          rawTargets
            .map((item) => String(item?.uid ?? '').trim())
            .filter(Boolean)
        )
      );

      if (uids.length === 0) {
        this.pendingActions.delete(pending.actionId);
        throw new AdminAssistantError(
          404,
          'NOT_FOUND',
          'Không có tài khoản hợp lệ nào để xóa.',
          'No valid target accounts found to delete.'
        );
      }

      const verifiedTargets: UserAccount[] = [];
      for (const uid of uids) {
        if (uid === params.adminUser.uid) {
          this.pendingActions.delete(pending.actionId);
          throw new AdminAssistantError(
            403,
            'CANNOT_DELETE_SELF',
            'Không thể tự xóa tài khoản quản trị viên đang đăng nhập.',
            'You cannot delete your own signed-in administrator account.'
          );
        }
        const user = await this.deps.storage.getUser(uid);
        if (!user) continue;
        if (this.isSelfTarget(params.adminUser, user)) {
          this.pendingActions.delete(pending.actionId);
          throw new AdminAssistantError(
            403,
            'CANNOT_DELETE_SELF',
            'Không thể tự xóa tài khoản quản trị viên đang đăng nhập.',
            'You cannot delete your own signed-in administrator account.'
          );
        }
        if (isAdminTestEmail(user.email, this.deps.config.adminTestEmails)) {
          this.pendingActions.delete(pending.actionId);
          throw new AdminAssistantError(
            403,
            'PROTECTED_ADMIN_ACCOUNT',
            `Tài khoản ${user.email} thuộc danh sách quản trị viên được bảo vệ (ADMIN_TEST_EMAILS) và không thể bị xóa.`,
            `Account ${user.email} is in the protected administrator list (ADMIN_TEST_EMAILS) and cannot be deleted.`
          );
        }
        verifiedTargets.push(user);
      }

      if (verifiedTargets.length === 0) {
        this.pendingActions.delete(pending.actionId);
        throw new AdminAssistantError(
          404,
          'NOT_FOUND',
          'Các tài khoản mục tiêu không còn tồn tại để xóa.',
          'Target accounts no longer exist.'
        );
      }

      const deletedUsers: Array<{ uid: string; email: string }> = [];
      for (const target of verifiedTargets) {
        if (this.deps.accountService) {
          await this.deps.accountService.deleteAccount(target.uid);
        } else {
          await this.deps.storage.deleteAllUserData(target.uid);
          this.deps.twoFactorService.clearUserRateLimit(target.uid);
        }
        deletedUsers.push({ uid: target.uid, email: target.email });
      }

      this.pendingActions.delete(pending.actionId);

      const emailSummary = deletedUsers.map((u) => u.email).join(', ');
      const auditEntry: AdminAuditLogRecord = {
        id: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        adminUid: params.adminUser.uid,
        adminEmail: params.adminUser.email,
        targetUid:
          deletedUsers.length === 1
            ? deletedUsers[0].uid
            : `bulk:${deletedUsers.length}`,
        targetEmail:
          emailSummary.length > 220
            ? `${emailSummary.slice(0, 217)}...`
            : emailSummary,
        changes: {
          action:
            deletedUsers.length === 1 ? 'delete_user' : 'bulk_delete_users',
          deletedCount: deletedUsers.length,
          deletedUsers,
          ...(pending.params.reason ? { reason: pending.params.reason } : {})
        },
        source: 'admin_ai_assistant',
        actionId: pending.actionId,
        promptSummary: pending.promptSummary,
        createdAt: this.nowFn().toISOString()
      };

      await this.deps.storage.addAdminAuditLog(auditEntry);

      return {
        mode: 'execute',
        executed: true,
        actionId: pending.actionId,
        reply:
          params.lang === 'en'
            ? `Executed successfully (${auditEntry.id}): ${pending.impactSummaryEn}`
            : `Đã thực thi thành công (${auditEntry.id}): ${pending.impactSummaryVi}`,
        changes: auditEntry.changes,
        auditLog: auditEntry,
        targetUid: auditEntry.targetUid
      };
    }

    const targetUser = await this.deps.storage.getUser(pending.targetUid);
    if (!targetUser) {
      this.pendingActions.delete(pending.actionId);
      throw new AdminAssistantError(
        404,
        'NOT_FOUND',
        'Không tìm thấy tài khoản mục tiêu để thực thi.',
        'Target user account was not found.'
      );
    }

    const monthKey = getMonthKey(this.nowFn());
    const changes: Record<string, unknown> = {};
    let updatedUser = targetUser;

    // Re-check all safety guardrails before mutating
    if (pending.toolName === 'propose_set_user_disabled') {
      const disabled = Boolean(pending.params.disabled);
      if (disabled && this.isSelfTarget(params.adminUser, targetUser)) {
        this.pendingActions.delete(pending.actionId);
        throw new AdminAssistantError(
          400,
          'INVALID_INPUT',
          'Không thể tự khóa tài khoản quản trị viên của chính bạn.',
          'You cannot disable your own admin account.'
        );
      }
      const saved = await this.deps.storage.updateUserDisabled(
        targetUser.uid,
        disabled
      );
      if (saved) {
        updatedUser = saved;
        changes.disabled = {
          from: Boolean(targetUser.disabled),
          to: disabled,
          ...(pending.params.reason ? { reason: pending.params.reason } : {})
        };
      }
    } else if (pending.toolName === 'propose_change_user_plan') {
      const nextPlan = String(pending.params.plan) as PlanTier;
      const saved = await this.deps.storage.updateUserPlan(
        targetUser.uid,
        nextPlan,
        targetUser.subscriptionProvider ?? 'sandbox',
        nextPlan === 'free' ? null : targetUser.subscriptionExpiresAt
      );
      if (saved) {
        updatedUser = saved;
        changes.plan = {
          from: targetUser.plan,
          to: nextPlan,
          ...(pending.params.reason ? { reason: pending.params.reason } : {})
        };
        if (nextPlan === 'pro') {
          await this.deps.creditService.grantOnPlanUpgrade(targetUser, nextPlan);
          const refreshed = await this.deps.storage.getUser(targetUser.uid);
          if (refreshed) updatedUser = refreshed;
        }
      }
    } else if (pending.toolName === 'propose_adjust_user_credits') {
      const mode = String(pending.params.creditAction) as
        | 'add'
        | 'subtract'
        | 'set'
        | 'reset';
      const amount =
        mode === 'reset' ? 0 : Math.floor(Number(pending.params.creditAmount ?? 0));
      if (mode !== 'reset' && amount > MAX_ASSISTANT_CREDIT_DELTA) {
        throw new AdminAssistantError(
          400,
          'INVALID_INPUT',
          `Vượt biên độ an toàn tối đa ${MAX_ASSISTANT_CREDIT_DELTA} credits.`,
          `Exceeds safety bound of ${MAX_ASSISTANT_CREDIT_DELTA} credits.`
        );
      }
      try {
        const adj = await this.deps.creditService.adminAdjustCredits({
          targetUser,
          mode,
          amount,
          adminEmail: params.adminUser.email,
          note:
            String(pending.params.note ?? '').trim() ||
            `Admin AI (${pending.actionId})`
        });
        const refreshed = await this.deps.storage.getUser(targetUser.uid);
        if (refreshed) updatedUser = refreshed;
        changes.creditBalance = {
          mode,
          from: adj.balanceBefore,
          to: adj.balanceAfter,
          delta: adj.delta,
          ...(pending.params.note ? { note: pending.params.note } : {})
        };
      } catch (err) {
        if (err instanceof CreditError) {
          throw new AdminAssistantError(
            err.statusCode,
            err.code,
            err.messageVi,
            err.messageEn,
            err.details
          );
        }
        throw err;
      }
    } else if (pending.toolName === 'propose_update_user_cost_budget') {
      const nextCap =
        pending.params.periodCostCapUsd !== undefined
          ? Number(pending.params.periodCostCapUsd)
          : undefined;
      const resetPeriodSpend = pending.params.resetPeriodSpend === true;
      if (
        nextCap !== undefined &&
        (!Number.isFinite(nextCap) ||
          nextCap < 0 ||
          nextCap > MAX_ASSISTANT_COST_CAP_USD)
      ) {
        throw new AdminAssistantError(
          400,
          'INVALID_INPUT',
          `Trần chi phí vượt biên độ cho phép (0–${MAX_ASSISTANT_COST_CAP_USD} USD).`,
          `Cost cap outside safe bounds (0–${MAX_ASSISTANT_COST_CAP_USD} USD).`
        );
      }
      const beforeCap = targetUser.periodCostCapUsd ?? null;
      const beforeSpend = targetUser.periodSpendUsd ?? 0;
      const saved = await this.deps.storage.updateUserCostBudget(
        targetUser.uid,
        {
          monthKey,
          periodCostCapUsd: nextCap,
          resetPeriodSpend,
          nowIso: this.nowFn().toISOString()
        }
      );
      if (saved) {
        updatedUser = saved;
        if (nextCap !== undefined) {
          changes.periodCostCapUsd = {
            from: beforeCap,
            to: saved.periodCostCapUsd ?? null
          };
        }
        if (resetPeriodSpend) {
          changes.periodSpendUsd = { monthKey, from: beforeSpend, to: 0 };
        }
      }
    } else if (pending.toolName === 'propose_reset_user_quota') {
      const beforeQuota = await this.deps.storage.getMonthlyQuota(
        targetUser.uid,
        monthKey
      );
      const nextUsed = Math.max(
        0,
        Math.floor(Number(pending.params.quotaUsedCount ?? 0))
      );
      await this.deps.storage.setMonthlyQuota(targetUser.uid, monthKey, nextUsed);
      changes.quotaUsedCount = {
        monthKey,
        from: beforeQuota.usedCount,
        to: nextUsed
      };
    }

    // Consume pending action (one-time use)
    this.pendingActions.delete(pending.actionId);

    const auditEntry: AdminAuditLogRecord = {
      id: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      adminUid: params.adminUser.uid,
      adminEmail: params.adminUser.email,
      targetUid: updatedUser.uid,
      targetEmail: updatedUser.email,
      changes: Object.keys(changes).length > 0 ? changes : { noop: true },
      source: 'admin_ai_assistant',
      actionId: pending.actionId,
      promptSummary: pending.promptSummary,
      createdAt: this.nowFn().toISOString()
    };

    await this.deps.storage.addAdminAuditLog(auditEntry);

    console.info(
      JSON.stringify({
        tag: 'admin_ai_assistant',
        mode: 'execute',
        adminEmail: params.adminUser.email,
        targetEmail: updatedUser.email,
        actionId: pending.actionId,
        toolName: pending.toolName,
        auditId: auditEntry.id
      })
    );

    return {
      mode: 'execute',
      executed: true,
      actionId: pending.actionId,
      reply:
        params.lang === 'en'
          ? `Executed successfully (${auditEntry.id}): ${pending.impactSummaryEn}`
          : `Đã thực thi thành công (${auditEntry.id}): ${pending.impactSummaryVi}`,
      changes: auditEntry.changes,
      auditLog: auditEntry,
      targetUid: updatedUser.uid
    };
  }
}
