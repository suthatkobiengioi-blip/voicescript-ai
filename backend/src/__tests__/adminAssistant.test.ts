import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createVoiceScriptApp } from '../app';
import { loadCostBudgetConfig } from '../config/creditPolicy';
import { AppConfig } from '../config/env';

function createAssistantHarness() {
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
    twoFactorEncryptionKey: 'admin-assistant-test-2fa-key',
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

  return createVoiceScriptApp({ config });
}

async function login(
  app: ReturnType<typeof createAssistantHarness>['app'],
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

describe('Toorex Admin AI Assistant (POST /api/admin/assistant)', () => {
  it('strictly rejects unauthenticated (401), non-admin (403), and disabled admin (403) callers', async () => {
    const { app, storage } = createAssistantHarness();

    // 1. No token -> 401
    const unauth = await request(app)
      .post('/api/admin/assistant')
      .send({ mode: 'plan', message: 'Thống kê tổng quan' });
    expect(unauth.status).toBe(401);

    // 2. Non-admin user -> 403 FORBIDDEN
    const normalUser = await login(app, 'regular@toorex.test');
    const forbidden = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${normalUser.token}`)
      .send({ mode: 'plan', message: 'Thống kê tổng quan' });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');

    // 3. Disabled admin -> 403 ACCOUNT_DISABLED
    const admin2 = await login(app, 'admin2@toorex.com.au');
    await storage.updateUserDisabled(admin2.uid, true);
    const disabledAdminRes = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin2.token}`)
      .send({ mode: 'plan', message: 'Thống kê tổng quan' });
    expect(disabledAdminRes.status).toBe(403);
    expect(disabledAdminRes.body.error.code).toBe('ACCOUNT_DISABLED');
  });

  it('executes READ queries immediately without deducting any user credits, including ≥80% cost cap detection', async () => {
    const { app } = createAssistantHarness();
    const admin = await login(app, 'admin1@toorex.com.au');
    const member = await login(app, 'pro-heavy@toorex.test');

    // Upgrade member to PRO ($0.02 cap) and run 1 video_script ($0.015 = 75%) -> wait, add a text ($0.001 -> $0.016 = 80%!)
    await request(app)
      .patch(`/api/admin/users/${member.uid}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ plan: 'pro' });

    await request(app)
      .post('/api/video/process')
      .set('Authorization', `Bearer ${member.token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .attach('video', Buffer.from('00000018667479706d703432', 'hex'), {
        filename: 'v.mp4',
        contentType: 'video/mp4'
      });

    // Lower cap to $0.018 so $0.015 / $0.018 = 83.3% (>= 80%!)
    await request(app)
      .patch(`/api/admin/users/${member.uid}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ periodCostCapUsd: 0.018 });

    // 1. Overview read query
    const ovRes = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        mode: 'plan',
        lang: 'vi',
        message: 'Cho tôi thống kê tổng quan người dùng và lượt tạo video'
      });
    expect(ovRes.status).toBe(200);
    expect(ovRes.body.mode).toBe('plan');
    expect(ovRes.body.pendingAction).toBeNull();
    expect(ovRes.body.toolsUsed).toContain('get_overview_stats');
    expect(ovRes.body.reply).toContain('Tổng quan Toorex');

    // 2. High-cost / >=80% cost cap read query
    const capRes = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        mode: 'plan',
        lang: 'vi',
        message: 'Liệt kê tài khoản chạm 80% trần chi phí tháng này'
      });
    expect(capRes.status).toBe(200);
    expect(capRes.body.pendingAction).toBeNull();
    expect(capRes.body.toolsUsed).toContain('list_high_usage_or_cost_cap_users');
    expect(capRes.body.reply).toContain('pro-heavy@toorex.test');

    // 3. Verify member creditBalance was NOT touched by Admin AI queries (250 - 5 = 245)
    const memberMe = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${member.token}`);
    expect(memberMe.body.credits.balance).toBe(245);
  });

  it('enforces Human-in-the-Loop for WRITE actions (plan -> pendingAction -> confirm execute -> admin_audit_logs with source=admin_ai_assistant) and prevents replay or cross-admin hijack', async () => {
    const { app } = createAssistantHarness();
    const admin1 = await login(app, 'admin1@toorex.com.au');
    const admin2 = await login(app, 'admin2@toorex.com.au');
    const target = await login(app, 'creator@toorex.test');

    // 1. Plan WRITE: add +25 credits -> MUST NOT mutate balance yet!
    const planRes = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({
        mode: 'plan',
        lang: 'vi',
        message: 'Cộng 25 credits cho creator@toorex.test'
      });
    expect(planRes.status).toBe(200);
    expect(planRes.body.pendingAction).toBeTruthy();
    expect(planRes.body.pendingAction.toolName).toBe('propose_adjust_user_credits');
    expect(planRes.body.pendingAction.targetUid).toBe(target.uid);
    expect(planRes.body.pendingAction.targetEmail).toBe('creator@toorex.test');
    const actionId = planRes.body.pendingAction.actionId as string;

    // Confirm balance is STILL 15 before admin approval
    const beforeMe = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${target.token}`);
    expect(beforeMe.body.credits.balance).toBe(15);

    // 2. Execute without confirm=true -> HTTP 400 CONFIRMATION_REQUIRED
    const unconfirmed = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({ mode: 'execute', actionId, confirm: false });
    expect(unconfirmed.status).toBe(400);
    expect(unconfirmed.body.error.code).toBe('CONFIRMATION_REQUIRED');

    // 3. Another admin trying to execute admin1's pending action -> HTTP 403
    const crossAdmin = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin2.token}`)
      .send({ mode: 'execute', actionId, confirm: true });
    expect(crossAdmin.status).toBe(403);

    // 4. Proper admin confirms execution -> balance becomes 40 & writes admin_audit_logs with provenance!
    const execRes = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({ mode: 'execute', actionId, confirm: true, lang: 'vi' });
    expect(execRes.status).toBe(200);
    expect(execRes.body.executed).toBe(true);
    expect(execRes.body.user.creditBalance).toBe(40);
    expect(execRes.body.auditLog.source).toBe('admin_ai_assistant');
    expect(execRes.body.auditLog.actionId).toBe(actionId);
    expect(execRes.body.auditLog.promptSummary).toContain('25 credits');

    // 5. Replaying same actionId MUST fail (one-time use)
    const replay = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({ mode: 'execute', actionId, confirm: true });
    expect(replay.status).toBe(404);
    expect(replay.body.error.code).toBe('ACTION_NOT_FOUND_OR_EXPIRED');

    // 6. Verify admin_audit_logs persisted source='admin_ai_assistant'
    const logs = await request(app)
      .get('/api/admin/audit-logs?limit=10')
      .set('Authorization', `Bearer ${admin1.token}`);
    expect(logs.status).toBe(200);
    const aiAudit = logs.body.items.find(
      (item: { actionId?: string }) => item.actionId === actionId
    );
    expect(aiAudit).toBeTruthy();
    expect(aiAudit.source).toBe('admin_ai_assistant');
  });

  it('blocks self-lock, negative credit subtraction, and excessive credit deltas', async () => {
    const { app } = createAssistantHarness();
    const admin = await login(app, 'admin1@toorex.com.au');
    await login(app, 'member2@toorex.test');

    // 1. Self-lock attempt -> blocked with pendingAction: null
    const selfLock = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        mode: 'plan',
        lang: 'vi',
        message: 'Khóa tài khoản admin1@toorex.com.au'
      });
    expect(selfLock.status).toBe(200);
    expect(selfLock.body.pendingAction).toBeNull();
    expect(selfLock.body.reply.toLowerCase()).toContain('chính mình');

    // 2. Negative credit subtraction (> current balance 15) -> blocked
    const negSub = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        mode: 'plan',
        lang: 'vi',
        message: 'Trừ 500 credits cho member2@toorex.test'
      });
    expect(negSub.status).toBe(200);
    expect(negSub.body.pendingAction).toBeNull();
    expect(negSub.body.reply.toLowerCase()).toContain('âm');

    // 3. Over-bound credit delta (> 5000) -> blocked
    const hugeAdd = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        mode: 'plan',
        lang: 'vi',
        message: 'Cộng 9999 credits cho member2@toorex.test'
      });
    expect(hugeAdd.status).toBe(200);
    expect(hugeAdd.body.pendingAction).toBeNull();
    expect(hugeAdd.body.reply).toContain('5000');
  });
});
