import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createVoiceScriptApp } from '../app';
import { loadCostBudgetConfig } from '../config/creditPolicy';
import { AppConfig, loadConfig } from '../config/env';

function createIncidentHarness(overrides: Partial<AppConfig> = {}) {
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
    twoFactorEncryptionKey: 'incident-readiness-test-2fa-key',
    appleSignInEnabled: false,
    appleServiceId: '',
    googleSignInEnabled: false,
    googleOAuthClientId: '',
    resendApiKey: '',
    emailFrom: 'Toorex <no-reply@toorex.com.au>',
    privacyPolicyUrl: 'https://toorex.com.au/privacy',
    termsOfUseUrl: 'https://toorex.com.au/terms',
    revenueCatWebhookSecret: '',
    adminTestEmails: ['admin1@toorex.com.au'],
    costBudget: loadCostBudgetConfig({}),
    maintenanceMode: false,
    adminAiAssistantEnabled: true,
    ...overrides
  };

  return createVoiceScriptApp({ config });
}

describe('Incident Readiness Kill Switches (MAINTENANCE_MODE & ADMIN_AI_ASSISTANT_ENABLED)', () => {
  it('defaults MAINTENANCE_MODE=false and ADMIN_AI_ASSISTANT_ENABLED=true in loadConfig()', () => {
    const defCfg = loadConfig({});
    expect(defCfg.maintenanceMode).toBe(false);
    expect(defCfg.adminAiAssistantEnabled).toBe(true);

    const incCfg = loadConfig({
      MAINTENANCE_MODE: 'true',
      ADMIN_AI_ASSISTANT_ENABLED: 'false'
    });
    expect(incCfg.maintenanceMode).toBe(true);
    expect(incCfg.adminAiAssistantEnabled).toBe(false);
  });

  it('blocks costly AI/TTS/video endpoints and new signups with HTTP 503 MAINTENANCE_MODE while keeping /health and /api/admin/* operational', async () => {
    const { app } = createIncidentHarness({ maintenanceMode: true });

    // 1. /health stays HTTP 200 and reports maintenanceMode=true
    const health = await request(app).get('/health');
    expect(health.status).toBe(200);
    expect(health.body.maintenanceMode).toBe(true);
    expect(health.body.adminAiAssistantEnabled).toBe(true);

    // 2. Admin can still sign in & operate /api/admin/* during maintenance
    const adminSess = await request(app)
      .post('/api/auth/session')
      .send({ email: 'admin1@toorex.com.au', displayName: 'Admin' });
    expect(adminSess.status).toBe(200);
    const adminToken = adminSess.body.token as string;

    const overview = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(overview.status).toBe(200);

    const alerts = await request(app)
      .get('/api/admin/alerts')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(alerts.status).toBe(200);

    const assistant = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ mode: 'plan', lang: 'vi', message: 'Thống kê tổng quan' });
    expect(assistant.status).toBe(200);

    // 3. New registrations are blocked with 503 MAINTENANCE_MODE (VI & EN messages)
    const regApi = await request(app)
      .post('/api/auth/register')
      .send({ email: 'newuser@toorex.test', password: 'Password123!' });
    expect(regApi.status).toBe(503);
    expect(regApi.body.error.code).toBe('MAINTENANCE_MODE');
    expect(regApi.body.error.message).toContain('bảo trì');
    expect(regApi.body.error.messageEn).toContain('maintenance mode');

    const regDirect = await request(app)
      .post('/auth/register')
      .send({ email: 'newuser2@toorex.test', password: 'Password123!' });
    expect(regDirect.status).toBe(503);
    expect(regDirect.body.error.code).toBe('MAINTENANCE_MODE');

    const newLocalSess = await request(app)
      .post('/api/auth/session')
      .send({ email: 'brandnew@toorex.test', displayName: 'Brand New' });
    expect(newLocalSess.status).toBe(503);
    expect(newLocalSess.body.error.code).toBe('MAINTENANCE_MODE');

    // 4. Costly AI / TTS / Video write endpoints return 503 MAINTENANCE_MODE
    const blockedPaths = [
      '/api/content/process',
      '/api/voice/process',
      '/api/video/process',
      '/api/video/render-with-voiceover',
      '/api/tts',
      '/api/tts/video'
    ];
    for (const path of blockedPaths) {
      const res = await request(app)
        .post(path)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('MAINTENANCE_MODE');
      expect(res.headers['retry-after']).toBe('300');
    }
  });

  it('disables only POST /api/admin/assistant (503 ADMIN_AI_DISABLED) when ADMIN_AI_ASSISTANT_ENABLED=false without impacting /admin', async () => {
    const { app } = createIncidentHarness({
      maintenanceMode: false,
      adminAiAssistantEnabled: false
    });

    const health = await request(app).get('/health');
    expect(health.status).toBe(200);
    expect(health.body.maintenanceMode).toBe(false);
    expect(health.body.adminAiAssistantEnabled).toBe(false);

    const adminSess = await request(app)
      .post('/api/auth/session')
      .send({ email: 'admin1@toorex.com.au', displayName: 'Admin' });
    expect(adminSess.status).toBe(200);
    const adminToken = adminSess.body.token as string;

    // /api/admin/assistant returns 503 ADMIN_AI_DISABLED
    const aiRes = await request(app)
      .post('/api/admin/assistant')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ mode: 'plan', lang: 'vi', message: 'Thống kê tổng quan' });
    expect(aiRes.status).toBe(503);
    expect(aiRes.body.error.code).toBe('ADMIN_AI_DISABLED');
    expect(aiRes.body.error.message).toContain('ADMIN_AI_ASSISTANT_ENABLED=false');
    expect(aiRes.body.error.messageEn).toContain('ADMIN_AI_ASSISTANT_ENABLED=false');

    // Other /api/admin/* endpoints remain 100% operational
    const overview = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(overview.status).toBe(200);

    const alerts = await request(app)
      .get('/api/admin/alerts')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(alerts.status).toBe(200);

    const users = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(users.status).toBe(200);
  });
});
