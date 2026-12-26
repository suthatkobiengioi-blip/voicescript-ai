import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createVoiceScriptApp } from '../app';
import { loadCostBudgetConfig } from '../config/creditPolicy';
import { AppConfig } from '../config/env';

function createAdminDeleteHarness() {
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
    twoFactorEncryptionKey: 'admin-delete-test-2fa-key',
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
    costBudget: loadCostBudgetConfig({})
  };

  return createVoiceScriptApp({ config });
}

async function login(
  app: ReturnType<typeof createAdminDeleteHarness>['app'],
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

describe('Admin Account Deletion (DELETE /api/admin/users/:uid & POST /api/admin/users/bulk-delete)', () => {
  it('deletes a single user, cleans up scripts/2FA/credits, and logs admin_audit_logs', async () => {
    const { app, storage } = createAdminDeleteHarness();
    const admin = await login(app, 'admin1@toorex.com.au');
    const target = await login(app, 'single-delete@toorex.test');

    // Populate user data: 1 text script (creates credit_ledger + script) + pending 2FA setup
    const genRes = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${target.token}`)
      .field('outputLanguage', 'vi')
      .field('text', 'Nội dung kiểm thử trước khi admin xóa tài khoản.');
    expect(genRes.status).toBe(200);

    const tfaRes = await request(app)
      .post('/api/auth/2fa/totp/setup')
      .set('Authorization', `Bearer ${target.token}`);
    expect(tfaRes.status).toBe(200);

    // Non-admin must be rejected with 403
    const forbidden = await request(app)
      .delete(`/api/admin/users/${target.uid}`)
      .set('Authorization', `Bearer ${target.token}`);
    expect(forbidden.status).toBe(403);

    // Admin deletes the single user
    const delRes = await request(app)
      .delete(`/api/admin/users/${target.uid}`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);
    expect(delRes.body.deletedUser).toEqual({
      uid: target.uid,
      email: 'single-delete@toorex.test'
    });
    expect(delRes.body.auditLog.changes.action).toBe('delete_user');

    // Verify full cleanup across storage
    expect(await storage.getUser(target.uid)).toBeNull();
    expect(await storage.isUserDeleted(target.uid)).toBe(true);
    expect(await storage.listScripts(target.uid, 10)).toHaveLength(0);
    expect(await storage.getTwoFactorRecord(target.uid)).toBeNull();
    expect(await storage.listCreditLedger(target.uid, 10)).toHaveLength(0);

    // Verify audit log persisted
    const logs = await request(app)
      .get('/api/admin/audit-logs?limit=10')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(logs.status).toBe(200);
    const entry = logs.body.items.find(
      (item: { id: string }) => item.id === delRes.body.auditLog.id
    );
    expect(entry).toBeTruthy();
    expect(entry.targetUid).toBe(target.uid);
    expect(entry.changes.action).toBe('delete_user');
  });

  it('strictly blocks deleting self (CANNOT_DELETE_SELF) and protected ADMIN_TEST_EMAILS accounts (PROTECTED_ADMIN_ACCOUNT)', async () => {
    const { app, storage } = createAdminDeleteHarness();
    const admin1 = await login(app, 'admin1@toorex.com.au');
    const admin2 = await login(app, 'admin2@toorex.com.au');

    // 1. Self delete -> 403 CANNOT_DELETE_SELF
    const selfRes = await request(app)
      .delete(`/api/admin/users/${admin1.uid}`)
      .set('Authorization', `Bearer ${admin1.token}`);
    expect(selfRes.status).toBe(403);
    expect(selfRes.body.error.code).toBe('CANNOT_DELETE_SELF');
    expect(await storage.getUser(admin1.uid)).not.toBeNull();

    // 2. Delete another ADMIN_TEST_EMAILS account -> 403 PROTECTED_ADMIN_ACCOUNT
    const otherAdminRes = await request(app)
      .delete(`/api/admin/users/${admin2.uid}`)
      .set('Authorization', `Bearer ${admin1.token}`);
    expect(otherAdminRes.status).toBe(403);
    expect(otherAdminRes.body.error.code).toBe('PROTECTED_ADMIN_ACCOUNT');
    expect(await storage.getUser(admin2.uid)).not.toBeNull();
  });

  it('validates bulk-delete confirmText, max 50 limit, atomic admin protection, and executes valid bulk delete with audit log', async () => {
    const { app, storage } = createAdminDeleteHarness();
    const admin1 = await login(app, 'admin1@toorex.com.au');
    const admin2 = await login(app, 'admin2@toorex.com.au');
    const u1 = await login(app, 'bulk-one@toorex.test');
    const u2 = await login(app, 'bulk-two@toorex.test');

    // 1. Wrong confirmText -> 400 CONFIRMATION_REQUIRED
    const badConfirm = await request(app)
      .post('/api/admin/users/bulk-delete')
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({ uids: [u1.uid, u2.uid], confirmText: 'delete' });
    expect(badConfirm.status).toBe(400);
    expect(badConfirm.body.error.code).toBe('CONFIRMATION_REQUIRED');

    // 2. Exceeding 50 UIDs -> 400 INVALID_INPUT
    const tooMany = await request(app)
      .post('/api/admin/users/bulk-delete')
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({
        uids: Array.from({ length: 51 }, (_, i) => `local_fake_${i}`),
        confirmText: 'DELETE'
      });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error.code).toBe('INVALID_INPUT');

    // 3. Batch containing signed-in admin -> 403 CANNOT_DELETE_SELF & u1 must survive!
    const batchWithSelf = await request(app)
      .post('/api/admin/users/bulk-delete')
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({ uids: [u1.uid, admin1.uid], confirmText: 'DELETE' });
    expect(batchWithSelf.status).toBe(403);
    expect(batchWithSelf.body.error.code).toBe('CANNOT_DELETE_SELF');
    expect(await storage.getUser(u1.uid)).not.toBeNull();

    // 4. Batch containing another protected admin -> 403 PROTECTED_ADMIN_ACCOUNT & u1 must survive!
    const batchWithProtected = await request(app)
      .post('/api/admin/users/bulk-delete')
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({ uids: [u1.uid, admin2.uid], confirmText: 'DELETE' });
    expect(batchWithProtected.status).toBe(403);
    expect(batchWithProtected.body.error.code).toBe('PROTECTED_ADMIN_ACCOUNT');
    expect(await storage.getUser(u1.uid)).not.toBeNull();

    // 5. Valid bulk delete -> deletes both u1 and u2 and logs audit record
    const okBulk = await request(app)
      .post('/api/admin/users/bulk-delete')
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({ uids: [u1.uid, u2.uid], confirmText: 'DELETE' });
    expect(okBulk.status).toBe(200);
    expect(okBulk.body.deletedCount).toBe(2);
    expect(okBulk.body.deletedUsers).toHaveLength(2);
    expect(okBulk.body.auditLog.changes.action).toBe('bulk_delete_users');
    expect(okBulk.body.auditLog.changes.deletedCount).toBe(2);

    expect(await storage.getUser(u1.uid)).toBeNull();
    expect(await storage.getUser(u2.uid)).toBeNull();
  });

  it('Admin AI propose_delete_users blocks self/protected admins, filters them out of mixed requests, and deletes only after explicit confirmation', async () => {
    const { app, storage } = createAdminDeleteHarness();
    const admin1 = await login(app, 'admin1@toorex.com.au');
    const admin2 = await login(app, 'admin2@toorex.com.au');
    const victim = await login(app, 'ai-delete-target@toorex.test');

    // 1. Self-delete request via Admin AI -> blocked, pendingAction is null
    const selfPlan = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({
        mode: 'plan',
        lang: 'vi',
        message: 'Xóa tài khoản admin1@toorex.com.au'
      });
    expect(selfPlan.status).toBe(200);
    expect(selfPlan.body.pendingAction).toBeNull();
    expect(selfPlan.body.reply).toContain('CANNOT_DELETE_SELF');

    // 2. Protected admin delete request -> blocked, pendingAction is null
    const protectedPlan = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({
        mode: 'plan',
        lang: 'vi',
        message: 'Xóa tài khoản admin2@toorex.com.au'
      });
    expect(protectedPlan.status).toBe(200);
    expect(protectedPlan.body.pendingAction).toBeNull();
    expect(protectedPlan.body.reply).toContain('PROTECTED_ADMIN_ACCOUNT');

    // 3. Mixed request (protected admin + normal user) -> auto-excludes protected admin, proposes ONLY victim with high risk
    const mixedPlan = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({
        mode: 'plan',
        lang: 'vi',
        message: 'Xóa tài khoản ai-delete-target@toorex.test và admin2@toorex.com.au'
      });
    expect(mixedPlan.status).toBe(200);
    expect(mixedPlan.body.pendingAction).toBeTruthy();
    expect(mixedPlan.body.pendingAction.toolName).toBe('propose_delete_users');
    expect(mixedPlan.body.pendingAction.riskLevel).toBe('high');
    expect(mixedPlan.body.pendingAction.targetUid).toBe(victim.uid);
    expect(mixedPlan.body.pendingAction.params.skippedProtected).toContain(
      'admin2@toorex.com.au'
    );

    // Victim MUST still exist before human approval
    expect(await storage.getUser(victim.uid)).not.toBeNull();

    // 4. Human confirms execution -> deletes ONLY victim, preserves admin2, writes audit log with source='admin_ai_assistant'
    const execRes = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({
        mode: 'execute',
        actionId: mixedPlan.body.pendingAction.actionId,
        confirm: true,
        lang: 'vi'
      });
    expect(execRes.status).toBe(200);
    expect(execRes.body.executed).toBe(true);
    expect(execRes.body.auditLog.source).toBe('admin_ai_assistant');
    expect(execRes.body.auditLog.changes.action).toBe('delete_user');

    expect(await storage.getUser(victim.uid)).toBeNull();
    expect(await storage.getUser(admin2.uid)).not.toBeNull();
  });
});
