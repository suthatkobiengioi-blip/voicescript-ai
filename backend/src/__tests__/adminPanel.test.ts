import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createVoiceScriptApp, isAllowedCorsOrigin } from '../app';
import { loadConfig } from '../config/env';

function createAdminTestHarness() {
  const fixedNow = new Date('2026-12-26T03:00:00.000Z');
  const config = loadConfig({
    NODE_ENV: 'test',
    GOOGLE_CLOUD_PROJECT: 'project-06e7aa23-67ed-4e16-802',
    AI_MODE: 'mock',
    STORAGE_MODE: 'memory',
    AUTH_MODE: 'local',
    ADMIN_TEST_EMAILS: 'admin@toorex.com.au,ops@toorex.com.au'
  });

  return createVoiceScriptApp({
    config,
    nowFn: () => fixedNow,
    nowMsFn: () => fixedNow.getTime()
  });
}

describe('Toorex Admin Panel API (/api/admin/*) & requireAdmin middleware', () => {
  it('allows CORS for https://toorex.com.au, Firebase Hosting preview, and http://localhost:* while blocking unknown origins', async () => {
    expect(isAllowedCorsOrigin('https://toorex.com.au')).toBe(true);
    expect(isAllowedCorsOrigin('https://www.toorex.com.au')).toBe(true);
    expect(
      isAllowedCorsOrigin('https://project-06e7aa23-67ed-4e16-802.web.app')
    ).toBe(true);
    expect(isAllowedCorsOrigin('http://localhost:5173')).toBe(true);
    expect(isAllowedCorsOrigin('https://evil.example.net')).toBe(false);

    const { app } = createAdminTestHarness();
    const okCors = await request(app)
      .get('/health')
      .set('Origin', 'https://toorex.com.au');
    expect(okCors.headers['access-control-allow-origin']).toBe(
      'https://toorex.com.au'
    );

    const blockedCors = await request(app)
      .get('/health')
      .set('Origin', 'https://evil.example.net');
    expect(blockedCors.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('returns HTTP 401 when unauthenticated and HTTP 403 FORBIDDEN for non-admin accounts', async () => {
    const { app } = createAdminTestHarness();

    const unauthOverview = await request(app).get('/api/admin/overview');
    expect(unauthOverview.status).toBe(401);

    const unauthUsers = await request(app).get('/api/admin/users');
    expect(unauthUsers.status).toBe(401);

    const unauthAudit = await request(app).get('/api/admin/audit-logs');
    expect(unauthAudit.status).toBe(401);

    const userSession = await request(app)
      .post('/api/auth/session')
      .send({ email: 'regular-creator@example.com' });
    const userToken = userSession.body.token as string;

    const forbiddenOverview = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${userToken}`);
    expect(forbiddenOverview.status).toBe(403);
    expect(forbiddenOverview.body.error.code).toBe('FORBIDDEN');

    const forbiddenUsers = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${userToken}`);
    expect(forbiddenUsers.status).toBe(403);

    const forbiddenPatch = await request(app)
      .patch(`/api/admin/users/${userSession.body.user.uid}`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ plan: 'pro' });
    expect(forbiddenPatch.status).toBe(403);

    const forbiddenAudit = await request(app)
      .get('/api/admin/audit-logs')
      .set('Authorization', `Bearer ${userToken}`);
    expect(forbiddenAudit.status).toBe(403);
  });

  it('serves accurate overview metrics and filtered user list for admin users', async () => {
    const { app, storage } = createAdminTestHarness();

    const adminSession = await request(app)
      .post('/api/auth/session')
      .send({ email: 'admin@toorex.com.au', displayName: 'Toorex Admin' });
    const adminToken = adminSession.body.token as string;

    const freeSession = await request(app)
      .post('/api/auth/session')
      .send({ email: 'alice.free@example.com', displayName: 'Alice Free' });
    const freeUid = freeSession.body.user.uid as string;

    const proSession = await request(app)
      .post('/api/auth/session')
      .send({ email: 'bob.pro@example.com', displayName: 'Bob Pro' });
    const proUid = proSession.body.user.uid as string;
    await storage.updateUserPlan(proUid, 'pro');
    await storage.setMonthlyQuota(proUid, '2026-12', 7);

    // Seed scripts across all 4 input types
    await storage.saveScript({
      id: 'scr_1',
      uid: freeUid,
      inputType: 'audio',
      outputLanguage: 'vi',
      durationSeconds: 30,
      transcript: 'Audio sample',
      videoScript60s: 'Script',
      socialPost: 'Post',
      modelUsed: 'mock',
      createdAt: '2026-12-26T01:00:00.000Z'
    });
    await storage.saveScript({
      id: 'scr_2',
      uid: freeUid,
      inputType: 'text',
      outputLanguage: 'vi',
      durationSeconds: 0,
      transcript: 'Text sample',
      videoScript60s: 'Script',
      socialPost: 'Post',
      modelUsed: 'mock',
      createdAt: '2026-12-26T01:05:00.000Z'
    });
    await storage.saveScript({
      id: 'scr_3',
      uid: proUid,
      inputType: 'image',
      outputLanguage: 'en',
      durationSeconds: 0,
      transcript: 'Image OCR sample',
      videoScript60s: 'Script',
      socialPost: 'Post',
      modelUsed: 'mock',
      createdAt: '2026-12-26T01:10:00.000Z'
    });
    await storage.saveScript({
      id: 'scr_4',
      uid: proUid,
      inputType: 'video',
      outputLanguage: 'vi',
      durationSeconds: 45,
      videoDurationSeconds: 45,
      wordCount: 98,
      transcript: 'Video sample',
      videoScript60s: 'Script',
      socialPost: 'Post',
      modelUsed: 'mock',
      createdAt: '2026-12-26T01:15:00.000Z'
    });

    const overviewRes = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.totalUsers).toBe(3);
    expect(overviewRes.body.usersByPlan).toEqual({
      free: 1,
      pro: 1,
      unlimited: 1
    });
    expect(overviewRes.body.usageByInputType).toEqual({
      audio: 1,
      text: 1,
      image: 1,
      video: 1
    });
    expect(overviewRes.body.disabledUsers).toBe(0);

    // Search by email substring
    const searchRes = await request(app)
      .get('/api/admin/users?q=bob.pro')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.total).toBe(1);
    expect(searchRes.body.users[0]).toMatchObject({
      uid: proUid,
      email: 'bob.pro@example.com',
      plan: 'pro',
      usageCount: 7,
      disabled: false,
      twoFactorEnabled: false
    });

    // Filter by plan (case-insensitive FREE / PRO / UNLIMITED)
    const proFilterRes = await request(app)
      .get('/api/admin/users?plan=PRO')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(proFilterRes.status).toBe(200);
    expect(proFilterRes.body.users.map((u: { email: string }) => u.email)).toEqual([
      'bob.pro@example.com'
    ]);
  });

  it('supports PATCH plan, quota reset/update, account disable/unlock, prevents self-disable, and writes audit logs', async () => {
    const { app, storage } = createAdminTestHarness();

    const adminSession = await request(app)
      .post('/api/auth/session')
      .send({ email: 'admin@toorex.com.au', displayName: 'Admin One' });
    const adminToken = adminSession.body.token as string;
    const adminUid = adminSession.body.user.uid as string;

    const targetSession = await request(app)
      .post('/api/auth/session')
      .send({ email: 'creator@example.com', displayName: 'Creator' });
    const targetToken = targetSession.body.token as string;
    const targetUid = targetSession.body.user.uid as string;
    await storage.setMonthlyQuota(targetUid, '2026-12', 2);

    // 1. Admin cannot disable themselves
    const selfDisableRes = await request(app)
      .patch(`/api/admin/users/${adminUid}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ disabled: true });
    expect(selfDisableRes.status).toBe(400);

    // 2. Upgrade target user to PRO and reset quota
    const upgradeRes = await request(app)
      .patch(`/api/admin/users/${targetUid}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ plan: 'PRO', resetQuota: true });
    expect(upgradeRes.status).toBe(200);
    expect(upgradeRes.body.user.plan).toBe('pro');
    expect(upgradeRes.body.user.usageCount).toBe(0);
    expect(upgradeRes.body.auditLog.adminEmail).toBe('admin@toorex.com.au');
    expect(upgradeRes.body.auditLog.targetEmail).toBe('creator@example.com');
    expect(upgradeRes.body.auditLog.changes).toMatchObject({
      plan: { from: 'free', to: 'pro' },
      quotaUsedCount: { from: 2, to: 0 }
    });

    // 3. Disable target account -> target's active token is immediately rejected with HTTP 403 ACCOUNT_DISABLED
    const disableRes = await request(app)
      .patch(`/api/admin/users/${targetUid}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ disabled: true });
    expect(disableRes.status).toBe(200);
    expect(disableRes.body.user.disabled).toBe(true);

    const blockedMeRes = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${targetToken}`);
    expect(blockedMeRes.status).toBe(403);
    expect(blockedMeRes.body.error.code).toBe('ACCOUNT_DISABLED');

    // Overview reflects 1 disabled user
    const overviewAfterDisable = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(overviewAfterDisable.body.disabledUsers).toBe(1);

    // 4. Re-enable target account -> target can call /api/me again
    const unlockRes = await request(app)
      .patch(`/api/admin/users/${targetUid}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ disabled: false });
    expect(unlockRes.status).toBe(200);
    expect(unlockRes.body.user.disabled).toBe(false);

    const okMeRes = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${targetToken}`);
    expect(okMeRes.status).toBe(200);

    // 5. Audit logs contain all 3 mutations
    const auditRes = await request(app)
      .get('/api/admin/audit-logs?limit=50')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.count).toBe(3);
    expect(auditRes.body.items[0]).toMatchObject({
      adminEmail: 'admin@toorex.com.au',
      targetUid,
      targetEmail: 'creator@example.com'
    });
  });
});
