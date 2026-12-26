import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createVoiceScriptApp } from '../app';
import { loadCostBudgetConfig } from '../config/creditPolicy';
import { AppConfig } from '../config/env';

function createAlertsHarness(nowDate = new Date('2026-12-26T08:00:00.000Z')) {
  const config: AppConfig = {
    port: 8080,
    nodeEnv: 'test',
    gcpProjectId: 'project-06e7aa23-67ed-4e16-802',
    gcpLocation: 'australia-southeast1',
    geminiModel: 'gemini-3.5-flash',
    geminiTtsModel: 'gemini-2.5-flash-tts',
    geminiApiKey: '',
    useVertexAi: false,
    aiMode: 'mock',
    storageMode: 'memory',
    authMode: 'local',
    twoFactorEncryptionKey: 'admin-alerts-test-2fa-key',
    appleSignInEnabled: false,
    appleServiceId: '',
    googleSignInEnabled: false,
    googleOAuthClientId: '',
    resendApiKey: '',
    emailFrom: 'Toorex <no-reply@toorex.com.au>',
    privacyPolicyUrl: 'https://toorex.com.au/privacy',
    termsOfUseUrl: 'https://toorex.com.au/terms',
    revenueCatWebhookSecret: '',
    adminTestEmails: ['admin1@toorex.com.au', 'admin2@toorex.com.au'],
    costBudget: loadCostBudgetConfig({ PRO_HARD_COST_CAP_USD: '0.02' })
  };

  return createVoiceScriptApp({
    config,
    nowFn: () => nowDate,
    nowMsFn: () => nowDate.getTime()
  });
}

async function login(
  app: ReturnType<typeof createAlertsHarness>['app'],
  email: string
) {
  const res = await request(app)
    .post('/api/auth/session')
    .send({ email, displayName: email.split('@')[0] });
  expect(res.status).toBe(200);
  return {
    token: res.body.token as string,
    uid: res.body.user.uid as string
  };
}

describe('Admin Anomaly Alerts (GET /api/admin/alerts & Admin AI get_anomaly_alerts)', () => {
  it('enforces requireAdmin strictly (401 unauth, 403 non-admin, 403 disabled admin) and returns empty nominal report', async () => {
    const fixedNow = new Date('2026-12-26T08:00:00.000Z');
    const { app, storage } = createAlertsHarness(fixedNow);

    // 1. Unauthenticated -> 401
    const unauth = await request(app).get('/api/admin/alerts');
    expect(unauth.status).toBe(401);

    // 2. Non-admin -> 403 FORBIDDEN
    const regular = await login(app, 'regular@toorex.test');
    const forbidden = await request(app)
      .get('/api/admin/alerts')
      .set('Authorization', `Bearer ${regular.token}`);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');

    // 3. Disabled admin -> 403 ACCOUNT_DISABLED
    const admin2 = await login(app, 'admin2@toorex.com.au');
    await storage.updateUserDisabled(admin2.uid, true);
    const disabledAdmin = await request(app)
      .get('/api/admin/alerts')
      .set('Authorization', `Bearer ${admin2.token}`);
    expect(disabledAdmin.status).toBe(403);
    expect(disabledAdmin.body.error.code).toBe('ACCOUNT_DISABLED');

    // 4. Active admin -> 200 nominal clean baseline
    const admin1 = await login(app, 'admin1@toorex.com.au');
    const res = await request(app)
      .get('/api/admin/alerts')
      .set('Authorization', `Bearer ${admin1.token}`);
    expect(res.status).toBe(200);
    expect(res.body.summary).toEqual({
      critical: 0,
      warning: 0,
      info: 0,
      total: 0
    });
    expect(res.body.alerts).toEqual([]);
    expect(res.body.generatedAt).toBe(fixedNow.toISOString());
  });

  it('detects PRO >=80% warning and 100% critical Hard Cost Cap anomalies', async () => {
    const fixedNow = new Date('2026-12-26T08:00:00.000Z');
    const { app, storage } = createAlertsHarness(fixedNow);
    const admin = await login(app, 'admin1@toorex.com.au');
    const proWarn = await login(app, 'pro-warn@toorex.test');
    const proCrit = await login(app, 'pro-crit@toorex.test');

    // Seed PRO user at 85% ($1.70 / $2.00) and PRO user at 100% ($2.27 / $2.27)
    const warnUser = (await storage.getUser(proWarn.uid))!;
    await storage.upsertUser({
      ...warnUser,
      plan: 'pro',
      creditBalance: 200,
      planCreditBalance: 200,
      bonusCreditBalance: 0,
      monthlyCreditAllowance: 250,
      creditMonthKey: '2026-12',
      periodSpendUsd: 1.7,
      periodCostCapUsd: 2.0
    });

    const critUser = (await storage.getUser(proCrit.uid))!;
    await storage.upsertUser({
      ...critUser,
      plan: 'pro',
      creditBalance: 180,
      planCreditBalance: 180,
      bonusCreditBalance: 0,
      monthlyCreditAllowance: 250,
      creditMonthKey: '2026-12',
      periodSpendUsd: 2.27,
      periodCostCapUsd: 2.27
    });

    const res = await request(app)
      .get('/api/admin/alerts')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    expect(res.body.summary.critical).toBe(1);
    expect(res.body.summary.warning).toBe(1);
    expect(res.body.alerts[0].code).toBe('PRO_COST_CAP_REACHED');
    expect(res.body.alerts[0].severity).toBe('critical');
    expect(res.body.alerts[0].details.email).toBe('pro-crit@toorex.test');
    expect(res.body.alerts[1].code).toBe('PRO_COST_CAP_WARNING');
    expect(res.body.alerts[1].severity).toBe('warning');
    expect(res.body.alerts[1].details.email).toBe('pro-warn@toorex.test');
  });

  it('detects refund_ai_error spikes (>=3 in 24h), signup spikes (>=10 in 1h), and admin lock/delete spikes in 24h', async () => {
    const fixedNow = new Date('2026-12-26T08:00:00.000Z');
    const { app, storage } = createAlertsHarness(fixedNow);
    const admin = await login(app, 'admin1@toorex.com.au');

    // Backdate admin creation to 2 days ago so it doesn't inflate 1h signup count
    const adminRec = (await storage.getUser(admin.uid))!;
    await storage.upsertUser({
      ...adminRec,
      createdAt: '2026-12-24T08:00:00.000Z'
    });

    // 1. Seed 3 refund_ai_error entries within 24h + 1 stale entry (>24h ago)
    for (let i = 0; i < 3; i += 1) {
      await storage.refundCreditsTx({
        uid: `usr_err_${i}`,
        amount: 5,
        reason: 'refund_ai_error',
        monthKey: '2026-12',
        defaultAllowance: 15,
        nowIso: new Date(fixedNow.getTime() - (i + 1) * 60_000).toISOString()
      });
    }
    await storage.refundCreditsTx({
      uid: 'usr_stale_err',
      amount: 5,
      reason: 'refund_ai_error',
      monthKey: '2026-12',
      defaultAllowance: 15,
      nowIso: new Date(fixedNow.getTime() - 30 * 60 * 60 * 1000).toISOString()
    });

    // 2. Seed 10 new signups within the last 1 hour + 2 older signups (>2h ago)
    for (let i = 0; i < 10; i += 1) {
      const createdAt = new Date(
        fixedNow.getTime() - (i + 1) * 2 * 60_000
      ).toISOString();
      await storage.upsertUser({
        uid: `usr_burst_${i}`,
        email: `burst${i}@toorex.test`,
        displayName: `Burst ${i}`,
        plan: 'free',
        subscriptionExpiresAt: null,
        createdAt,
        updatedAt: createdAt
      });
    }
    for (let i = 0; i < 2; i += 1) {
      const oldIso = new Date(
        fixedNow.getTime() - 3 * 60 * 60 * 1000
      ).toISOString();
      await storage.upsertUser({
        uid: `usr_old_${i}`,
        email: `old${i}@toorex.test`,
        displayName: `Old ${i}`,
        plan: 'free',
        subscriptionExpiresAt: null,
        createdAt: oldIso,
        updatedAt: oldIso
      });
    }

    // 3. Seed 5 destructive admin actions (2 locks + 1 bulk delete of 3 accounts) within 24h
    await storage.addAdminAuditLog({
      id: 'aud_lock_1',
      adminUid: admin.uid,
      adminEmail: 'admin1@toorex.com.au',
      targetUid: 'usr_burst_0',
      targetEmail: 'burst0@toorex.test',
      changes: { disabled: { from: false, to: true } },
      createdAt: new Date(fixedNow.getTime() - 10 * 60_000).toISOString()
    });
    await storage.addAdminAuditLog({
      id: 'aud_lock_2',
      adminUid: admin.uid,
      adminEmail: 'admin1@toorex.com.au',
      targetUid: 'usr_burst_1',
      targetEmail: 'burst1@toorex.test',
      changes: { disabled: { from: false, to: true } },
      createdAt: new Date(fixedNow.getTime() - 20 * 60_000).toISOString()
    });
    await storage.addAdminAuditLog({
      id: 'aud_bulk_del_1',
      adminUid: admin.uid,
      adminEmail: 'admin1@toorex.com.au',
      targetUid: 'bulk:3',
      targetEmail: 'a@t.co, b@t.co, c@t.co',
      changes: { action: 'bulk_delete_users', deletedCount: 3 },
      createdAt: new Date(fixedNow.getTime() - 30 * 60_000).toISOString()
    });

    const res = await request(app)
      .get('/api/admin/alerts')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);

    const codes = res.body.alerts.map((a: { code: string }) => a.code);
    expect(codes).toContain('AI_REFUND_SPIKE_WARNING');
    expect(codes).toContain('SIGNUP_SPIKE_WARNING');
    expect(codes).toContain('ADMIN_SECURITY_ACTION_SPIKE');
    expect(res.body.summary.warning).toBe(3);
    expect(res.body.metrics.refundAiErrors24h).toBe(3);
    expect(res.body.metrics.newSignups1h).toBe(10);
    expect(res.body.metrics.adminLockActions24h).toBe(2);
    expect(res.body.metrics.adminDeletedAccounts24h).toBe(3);
  });

  it('Admin AI get_anomaly_alerts runs immediately in read-only mode without locking any account', async () => {
    const fixedNow = new Date('2026-12-26T08:00:00.000Z');
    const { app, storage } = createAlertsHarness(fixedNow);
    const admin = await login(app, 'admin1@toorex.com.au');
    const proHit = await login(app, 'pro-ai-alert@toorex.test');

    const hitUser = (await storage.getUser(proHit.uid))!;
    await storage.upsertUser({
      ...hitUser,
      plan: 'pro',
      creditBalance: 100,
      planCreditBalance: 100,
      bonusCreditBalance: 0,
      monthlyCreditAllowance: 250,
      creditMonthKey: '2026-12',
      periodSpendUsd: 2.27,
      periodCostCapUsd: 2.27
    });

    const aiRes = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        mode: 'plan',
        lang: 'vi',
        message: 'Kiểm tra các cảnh báo bất thường hiện tại trên hệ thống'
      });

    expect(aiRes.status).toBe(200);
    expect(aiRes.body.mode).toBe('plan');
    expect(aiRes.body.pendingAction).toBeNull();
    expect(aiRes.body.toolsUsed).toContain('get_anomaly_alerts');
    expect(aiRes.body.reply).toContain('pro-ai-alert@toorex.test');

    // Read-only invariant: Admin AI must NEVER auto-lock the flagged user
    const afterUser = await storage.getUser(proHit.uid);
    expect(afterUser?.disabled).toBeFalsy();
  });
});
