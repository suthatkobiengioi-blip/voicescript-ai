import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createVoiceScriptApp } from '../app';
import {
  AUDIO_EXTENDED_CREDIT_COST,
  CostBudgetConfig,
  CREDIT_COSTS,
  loadCostBudgetConfig,
  MONTHLY_CREDIT_ALLOWANCE
} from '../config/creditPolicy';
import { AppConfig } from '../config/env';
import { GeminiGenerator } from '../services/geminiService';
import { TtsGenerator } from '../services/ttsService';
import { VideoVoiceoverRenderer } from '../services/videoVoiceoverService';

function createCreditHarness(overrides?: {
  geminiService?: GeminiGenerator;
  ttsService?: TtsGenerator;
  videoVoiceoverService?: VideoVoiceoverRenderer;
  adminTestEmails?: string[];
  startIso?: string;
  costBudget?: CostBudgetConfig;
}) {
  let nowMs = new Date(
    overrides?.startIso ?? '2026-12-26T05:00:00.000Z'
  ).getTime();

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
    twoFactorEncryptionKey: 'credit-wallet-test-2fa-key',
    appleSignInEnabled: false,
    appleServiceId: '',
    googleSignInEnabled: false,
    googleOAuthClientId: '',
    resendApiKey: '',
    emailFrom: 'Toorex <no-reply@toorex.com.au>',
    privacyPolicyUrl: 'https://toorex.com.au/privacy',
    termsOfUseUrl: 'https://toorex.com.au/terms',
    revenueCatWebhookSecret: '',
    adminTestEmails: overrides?.adminTestEmails ?? ['admin@toorex.com.au'],
    costBudget: overrides?.costBudget ?? loadCostBudgetConfig({})
  };

  const bundle = createVoiceScriptApp({
    config,
    geminiService: overrides?.geminiService,
    ttsService: overrides?.ttsService,
    videoVoiceoverService: overrides?.videoVoiceoverService,
    nowFn: () => new Date(nowMs),
    nowMsFn: () => nowMs
  });

  return {
    ...bundle,
    advanceSeconds(secs: number) {
      nowMs += secs * 1000;
    },
    setDateIso(iso: string) {
      nowMs = new Date(iso).getTime();
    }
  };
}

async function loginSession(
  app: ReturnType<typeof createCreditHarness>['app'],
  email: string
) {
  const res = await request(app)
    .post('/api/auth/session')
    .send({ email, displayName: email.split('@')[0] });
  expect(res.status).toBe(200);
  return {
    token: res.body.token as string,
    uid: res.body.user.uid as string,
    body: res.body
  };
}

describe('Toorex Credit Wallet v2 — Calibrated Pricing, Telemetry, Rollover, Refunds & Admin Adjustments', () => {
  it('grants 15 credits to FREE accounts, charges exact calibrated prices across Text/Image/Audio (2 & 3 cr)/Video, enforces HTTP 402 INSUFFICIENT_CREDITS, and records standardized credit_ledger entries', async () => {
    const { app, advanceSeconds } = createCreditHarness();
    const { token, body } = await loginSession(app, 'wallet-free@toorex.test');

    expect(CREDIT_COSTS).toEqual({
      text_script: 1,
      image_script: 2,
      audio_script: 2,
      video_script: 5,
      tts_studio: 1,
      dubbed_video: 5
    });
    expect(AUDIO_EXTENDED_CREDIT_COST).toBe(3);
    expect(MONTHLY_CREDIT_ALLOWANCE.free).toBe(15);
    expect(MONTHLY_CREDIT_ALLOWANCE.pro).toBe(250);

    expect(body.credits.balance).toBe(15);
    expect(body.credits.planCredits).toBe(15);
    expect(body.credits.bonusCredits).toBe(0);
    expect(body.credits.monthlyAllowance).toBe(15);
    expect(body.credits.monthlyCreditAllowance).toBe(15);
    expect(body.credits.isUnlimited).toBe(false);

    // 1. Text generation -> -1 credit (15 -> 14)
    const textRes = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${token}`)
      .send({
        text: 'Ba mẹo giữ tập trung khi làm việc từ xa hiệu quả.',
        outputLanguage: 'vi',
        writingStyle: 'natural'
      });
    expect(textRes.status).toBe(200);
    expect(textRes.body.credits.balance).toBe(14);
    expect(textRes.body.quota.used).toBe(1);

    // 2. Image OCR -> -2 credits (14 -> 12)
    advanceSeconds(61);
    const imgRes = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .attach('image', Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), {
        filename: 'note.png',
        contentType: 'image/png'
      });
    expect(imgRes.status).toBe(200);
    expect(imgRes.body.credits.balance).toBe(12);

    // 3. Standard Audio (<= 120s & <= 5 MB) -> -2 credits (12 -> 10)
    advanceSeconds(61);
    const audioRes = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .attach('audio', Buffer.from('audio-bytes'), 'clip.m4a');
    expect(audioRes.status).toBe(200);
    expect(audioRes.body.credits.balance).toBe(10);

    // 4. Extended Audio (> 5 MB, still <= 10 MB) -> -3 credits (10 -> 7)
    advanceSeconds(61);
    const largeAudioRes = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '110')
      .attach('audio', Buffer.alloc(5 * 1024 * 1024 + 512, 1), 'large-clip.m4a');
    expect(largeAudioRes.status).toBe(200);
    expect(largeAudioRes.body.credits.balance).toBe(7);

    // 5. Video script -> -5 credits (7 -> 2)
    advanceSeconds(61);
    const videoRes = await request(app)
      .post('/api/video/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '45')
      .attach('video', Buffer.from('00000018667479706d703432', 'hex'), {
        filename: 'clip.mp4',
        contentType: 'video/mp4'
      });
    expect(videoRes.status).toBe(200);
    expect(videoRes.body.credits.balance).toBe(2);

    // 6. Another Video script (needs 5 credits, only 2 left) -> MUST return HTTP 402 INSUFFICIENT_CREDITS
    advanceSeconds(61);
    const blockedRes = await request(app)
      .post('/api/video/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .attach('video', Buffer.from('00000018667479706d703432', 'hex'), {
        filename: 'clip2.mp4',
        contentType: 'video/mp4'
      });
    expect(blockedRes.status).toBe(402);
    expect(blockedRes.body.error.code).toBe('INSUFFICIENT_CREDITS');
    expect(blockedRes.body.error.details.required).toBe(5);
    expect(blockedRes.body.error.details.balance).toBe(2);
    expect(blockedRes.body.error.details.shortfall).toBe(3);

    // 7. GET /api/credits/ledger lists standardized reasons & telemetry fields, balance remains 2
    const ledgerRes = await request(app)
      .get('/api/credits/ledger?limit=20')
      .set('Authorization', `Bearer ${token}`);
    expect(ledgerRes.status).toBe(200);
    expect(ledgerRes.body.credits.balance).toBe(2);
    const items = ledgerRes.body.items as Array<{
      delta: number;
      reason: string;
      estimatedCostUsd?: number;
      inputBytes?: number;
      durationMs?: number;
    }>;
    expect(items.length).toBeGreaterThanOrEqual(6);
    const reasons = items.map((e) => e.reason);
    expect(reasons).toContain('monthly_reset');
    expect(reasons).toContain('text_script');
    expect(reasons).toContain('image_script');
    expect(reasons).toContain('audio_script');
    expect(reasons).toContain('video_script');

    const deltas = items.map((e) => e.delta);
    expect(deltas).toContain(-1);
    expect(deltas).toContain(-2);
    expect(deltas).toContain(-3);
    expect(deltas).toContain(-5);
    expect(deltas).toContain(15);

    const videoEntry = items.find((e) => e.reason === 'video_script');
    expect(videoEntry?.estimatedCostUsd).toBeGreaterThan(0);
    expect(videoEntry?.durationMs).toBe(45000);
    expect(videoEntry?.inputBytes).toBeGreaterThan(0);
  });

  it('auto-refunds credits atomically with reason=refund_ai_error when AI, TTS, or ffmpeg voiceover rendering fails', async () => {
    const failingGemini: GeminiGenerator = {
      async generateFromAudio() {
        throw new Error('Simulated Vertex AI outage');
      },
      async generateFromText() {
        throw new Error('Simulated Text AI outage');
      },
      async generateFromImage() {
        throw new Error('Simulated OCR outage');
      },
      async generateFromVideo() {
        throw new Error('Simulated Video AI outage');
      }
    };

    const failingVoiceover: VideoVoiceoverRenderer = {
      async renderVideoWithVoiceover() {
        throw new Error('Simulated ffmpeg crash');
      }
    };

    const { app, advanceSeconds } = createCreditHarness({
      geminiService: failingGemini,
      videoVoiceoverService: failingVoiceover
    });

    const { token } = await loginSession(app, 'refund-user@toorex.test');

    // 1. Failing Audio AI -> charges 2 then refunds 2 -> balance stays 15
    const failAudio = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '20')
      .attach('audio', Buffer.from('audio-fail'), 'fail.m4a');
    expect(failAudio.status).toBe(502);

    // 2. Failing Video Voiceover Render -> charges 5 then refunds 5 -> balance stays 15
    advanceSeconds(61);
    const failDub = await request(app)
      .post('/api/video/render-with-voiceover')
      .set('Authorization', `Bearer ${token}`)
      .field('text', 'Xin chào Toorex kiểm tra hoàn tiền credit khi ffmpeg lỗi.')
      .field('language', 'vi')
      .attach('video', Buffer.from('00000018667479706d703432', 'hex'), {
        filename: 'source.mp4',
        contentType: 'video/mp4'
      });
    expect(failDub.status).toBe(502);

    const ledgerRes = await request(app)
      .get('/api/credits/ledger')
      .set('Authorization', `Bearer ${token}`);
    expect(ledgerRes.status).toBe(200);
    expect(ledgerRes.body.credits.balance).toBe(15);

    const items = ledgerRes.body.items as Array<{
      reason: string;
      delta: number;
    }>;
    const reasons = items.map((e) => e.reason);
    expect(reasons).toContain('audio_script');
    expect(reasons).toContain('dubbed_video');
    const refunds = items.filter((e) => e.reason === 'refund_ai_error');
    expect(refunds).toHaveLength(2);
    expect(refunds.map((r) => r.delta).sort()).toEqual([2, 5]);
  });

  it('grants 250 credits to PRO, charges 1 credit for uncached Studio TTS (0 on HIT), 5 credits for dubbed_video, and logs delta=0 cost-telemetry for UNLIMITED / ADMIN_TEST_EMAILS', async () => {
    const mockVoiceover: VideoVoiceoverRenderer = {
      async renderVideoWithVoiceover() {
        return {
          videoBuffer: Buffer.from('fake-dubbed-mp4-bytes'),
          contentType: 'video/mp4',
          durationSeconds: 10
        };
      }
    };

    const { app } = createCreditHarness({
      videoVoiceoverService: mockVoiceover,
      adminTestEmails: ['admin@toorex.com.au']
    });

    // Pro user receives 250 credits upon upgrade
    const pro = await loginSession(app, 'pro-wallet@toorex.test');
    const syncRes = await request(app)
      .post('/api/subscription/sync')
      .set('Authorization', `Bearer ${pro.token}`)
      .send({ provider: 'apple', plan: 'pro' });
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.credits.balance).toBe(250);
    expect(syncRes.body.credits.monthlyCreditAllowance).toBe(250);

    // 1. Uncached Pro Studio TTS -> charges 1 credit (250 -> 249)
    const ttsMiss = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${pro.token}`)
      .send({
        text: 'Giọng đọc phòng thu AI Toorex chuẩn miền Nam.',
        language: 'vi',
        voiceGender: 'male',
        voiceTier: 'pro',
        voiceRegion: 'south'
      });
    expect(ttsMiss.status).toBe(200);
    expect(ttsMiss.headers['x-tts-cache']).toBe('MISS');
    expect(ttsMiss.headers['x-credits-charged']).toBe('1');
    expect(ttsMiss.headers['x-credits-balance']).toBe('249');

    // 2. Repeat identical Pro TTS -> cache HIT -> 0 credits! (stays 249)
    const ttsHit = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${pro.token}`)
      .send({
        text: 'Giọng đọc phòng thu AI Toorex chuẩn miền Nam.',
        language: 'vi',
        voiceGender: 'male',
        voiceTier: 'pro',
        voiceRegion: 'south'
      });
    expect(ttsHit.status).toBe(200);
    expect(ttsHit.headers['x-tts-cache']).toBe('HIT');
    expect(ttsHit.headers['x-credits-charged']).toBe('0');
    expect(ttsHit.headers['x-credits-balance']).toBe('249');

    // 3. Video voiceover render -> charges 5 credits (249 -> 244)
    const dubRes = await request(app)
      .post('/api/video/render-with-voiceover')
      .set('Authorization', `Bearer ${pro.token}`)
      .field('text', 'Giọng đọc phòng thu AI Toorex chuẩn miền Nam.')
      .field('language', 'vi')
      .field('voiceGender', 'male')
      .field('voiceTier', 'pro')
      .field('voiceRegion', 'south')
      .attach('video', Buffer.from('00000018667479706d703432', 'hex'), {
        filename: 'source.mp4',
        contentType: 'video/mp4'
      });
    expect(dubRes.status).toBe(200);
    expect(dubRes.headers['x-credits-charged']).toBe('5');
    expect(dubRes.headers['x-credits-balance']).toBe('244');

    // 4. ADMIN_TEST_EMAILS / UNLIMITED account is exempt from deduction (delta=0)
    //    AND STILL records cost-telemetry in credit_ledger!
    const admin = await loginSession(app, 'admin@toorex.com.au');
    expect(admin.body.credits.isUnlimited).toBe(true);

    const adminText = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        text: 'Admin test không bị trừ credit nhưng vẫn ghi log chi phí.',
        outputLanguage: 'vi'
      });
    expect(adminText.status).toBe(200);
    expect(adminText.body.credits.isUnlimited).toBe(true);

    const adminLedger = await request(app)
      .get('/api/credits/ledger')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(adminLedger.status).toBe(200);
    expect(adminLedger.body.items).toHaveLength(1);
    expect(adminLedger.body.items[0]).toMatchObject({
      delta: 0,
      reason: 'text_script'
    });
    expect(adminLedger.body.items[0].estimatedCostUsd).toBeGreaterThan(0);
    expect(adminLedger.body.items[0].inputBytes).toBeGreaterThan(0);
  });

  it('supports Admin add / subtract / set / reset creditBalance, preserves bonusCredits across monthly rollover, blocks negative subtract, and writes BOTH credit_ledger and admin_audit_logs', async () => {
    const { app, setDateIso } = createCreditHarness({
      adminTestEmails: ['admin@toorex.com.au'],
      startIso: '2026-12-26T05:00:00.000Z'
    });
    const admin = await loginSession(app, 'admin@toorex.com.au');
    const target = await loginSession(app, 'member@toorex.test');

    // 1. Add +25 bonus credits (15 plan + 25 bonus = 40)
    const addRes = await request(app)
      .patch(`/api/admin/users/${target.uid}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        creditAction: 'add',
        creditAmount: 25,
        creditNote: 'Bonus welcome pack'
      });
    expect(addRes.status).toBe(200);
    expect(addRes.body.user.creditBalance).toBe(40);
    expect(addRes.body.auditLog.changes.creditBalance).toMatchObject({
      mode: 'add',
      from: 15,
      to: 40,
      delta: 25
    });

    // 2. Spend 1 credit in Dec -> consumes planCredits first (plan 14, bonus 25, total 39)
    const spendDec = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${target.token}`)
      .send({ text: 'Kiểm tra tách credit gói và credit nạp thêm.', outputLanguage: 'vi' });
    expect(spendDec.status).toBe(200);
    expect(spendDec.body.credits.balance).toBe(39);
    expect(spendDec.body.credits.planCredits).toBe(14);
    expect(spendDec.body.credits.bonusCredits).toBe(25);

    // 3. Roll over to January 2027 -> planCredits resets to 15, bonusCredits (25) stays intact -> 40!
    setDateIso('2027-01-02T05:00:00.000Z');
    const janMe = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${target.token}`);
    expect(janMe.status).toBe(200);
    expect(janMe.body.credits.planCredits).toBe(15);
    expect(janMe.body.credits.bonusCredits).toBe(25);
    expect(janMe.body.credits.balance).toBe(40);

    // 4. Subtract 15 credits (40 -> 25)
    const subRes = await request(app)
      .patch(`/api/admin/users/${target.uid}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ creditAction: 'subtract', creditAmount: 15 });
    expect(subRes.status).toBe(200);
    expect(subRes.body.user.creditBalance).toBe(25);

    // 5. Subtracting more than balance (99 > 25) MUST be blocked with HTTP 400 (no negative balance)
    const negRes = await request(app)
      .patch(`/api/admin/users/${target.uid}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ creditAction: 'subtract', creditAmount: 99 });
    expect(negRes.status).toBe(400);

    // 6. Reset to plan default (FREE -> 15)
    const resetRes = await request(app)
      .patch(`/api/admin/users/${target.uid}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ creditAction: 'reset' });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.user.creditBalance).toBe(15);

    // Verify both credit_ledger (standardized admin_adjust + monthly_reset) and admin_audit_logs
    const targetLedger = await request(app)
      .get('/api/credits/ledger')
      .set('Authorization', `Bearer ${target.token}`);
    expect(targetLedger.status).toBe(200);
    expect(targetLedger.body.credits.balance).toBe(15);
    const ledgerReasons = targetLedger.body.items.map(
      (e: { reason: string }) => e.reason
    );
    expect(ledgerReasons).toContain('admin_adjust');
    expect(ledgerReasons).toContain('monthly_reset');

    const auditLogs = await request(app)
      .get('/api/admin/audit-logs?limit=10')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(auditLogs.status).toBe(200);
    expect(auditLogs.body.items.length).toBeGreaterThanOrEqual(3);
  });

  it('enforces PRO Hard Cost Cap (HTTP 402 COST_CAP_EXCEEDED before AI call), supports env overrides, and resets periodSpendUsd on calendar month rollover', async () => {
    const defaultBudget = loadCostBudgetConfig({});
    expect(defaultBudget.proSubscriptionPriceAud).toBe(9.99);
    expect(defaultBudget.proHardCostCapRatio).toBe(0.35);
    expect(defaultBudget.audToUsdRate).toBe(0.65);
    expect(defaultBudget.proHardCostCapAud).toBe(3.5);
    expect(defaultBudget.proHardCostCapUsd).toBe(2.27);

    // Override via env vars: tight cap $0.03 USD (allows 2 video_script calls @ $0.015 = $0.03, blocks 3rd!)
    const tightBudget = loadCostBudgetConfig({
      PRO_HARD_COST_CAP_USD: '0.03'
    });
    expect(tightBudget.proHardCostCapUsd).toBe(0.03);

    let aiInvocationCount = 0;
    const countingGemini: GeminiGenerator = {
      async generateFromAudio() {
        aiInvocationCount += 1;
        return {
          transcript: 't',
          videoScript60s: '[HOOK 0-3s] Test',
          socialPost: 'Post 1.\n\nPost 2.',
          modelUsed: 'mock-counting'
        };
      },
      async generateFromText() {
        aiInvocationCount += 1;
        return {
          transcript: 't',
          videoScript60s: '[HOOK 0-3s] Test text',
          socialPost: 'Post 1.\n\nPost 2.',
          modelUsed: 'mock-counting'
        };
      },
      async generateFromVideo() {
        aiInvocationCount += 1;
        return {
          transcript: 't',
          videoScript60s: '[HOOK 0-3s] Test video',
          socialPost: 'Post 1.\n\nPost 2.',
          modelUsed: 'mock-counting',
          wordCount: 10
        };
      }
    };

    const { app, advanceSeconds, setDateIso } = createCreditHarness({
      geminiService: countingGemini,
      costBudget: tightBudget,
      startIso: '2026-12-26T05:00:00.000Z'
    });

    const pro = await loginSession(app, 'pro-cap@toorex.test');
    const upg = await request(app)
      .post('/api/subscription/sync')
      .set('Authorization', `Bearer ${pro.token}`)
      .send({ provider: 'apple', plan: 'pro' });
    expect(upg.status).toBe(200);
    expect(upg.body.credits.balance).toBe(250);
    expect(upg.body.credits.periodCostCapUsd).toBe(0.03);
    expect(upg.body.credits.periodSpendUsd).toBe(0);

    // Call 1: video_script ($0.015) -> spend = 0.015, balance = 245
    const v1 = await request(app)
      .post('/api/video/process')
      .set('Authorization', `Bearer ${pro.token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .attach('video', Buffer.from('00000018667479706d703432', 'hex'), {
        filename: 'v1.mp4',
        contentType: 'video/mp4'
      });
    expect(v1.status).toBe(200);
    expect(v1.body.credits.periodSpendUsd).toBe(0.015);
    expect(v1.body.credits.periodCostUsagePercent).toBe(50);

    // Call 2: video_script ($0.015) -> spend = 0.030 (100% of cap), balance = 240
    advanceSeconds(61);
    const v2 = await request(app)
      .post('/api/video/process')
      .set('Authorization', `Bearer ${pro.token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .attach('video', Buffer.from('00000018667479706d703432', 'hex'), {
        filename: 'v2.mp4',
        contentType: 'video/mp4'
      });
    expect(v2.status).toBe(200);
    expect(v2.body.credits.periodSpendUsd).toBe(0.03);
    expect(v2.body.credits.balance).toBe(240);
    expect(aiInvocationCount).toBe(2);

    // Call 3: text_script ($0.001) even though user still has 240 credits -> MUST return 402 COST_CAP_EXCEEDED BEFORE calling Gemini!
    advanceSeconds(61);
    const blocked = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${pro.token}`)
      .send({
        text: 'Yêu cầu vượt trần chi phí chu kỳ PRO.',
        outputLanguage: 'vi'
      });
    expect(blocked.status).toBe(402);
    expect(blocked.body.error.code).toBe('COST_CAP_EXCEEDED');
    expect(blocked.body.error.details.periodSpendUsd).toBe(0.03);
    expect(blocked.body.error.details.periodCostCapUsd).toBe(0.03);
    expect(blocked.body.error.details.estimatedTaskCostUsd).toBe(0.001);
    expect(aiInvocationCount).toBe(2); // AI was NEVER invoked!

    // Verify credit balance stayed intact at 240
    const meStill = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${pro.token}`);
    expect(meStill.body.credits.balance).toBe(240);
    expect(meStill.body.credits.periodSpendUsd).toBe(0.03);

    // Roll over to next calendar month (2027-01) -> periodSpendUsd resets to 0 & requests succeed again!
    setDateIso('2027-01-02T05:00:00.000Z');
    const janText = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${pro.token}`)
      .send({
        text: 'Chu kỳ tháng mới đã reset ngân sách chi phí.',
        outputLanguage: 'vi'
      });
    expect(janText.status).toBe(200);
    expect(janText.body.credits.periodSpendUsd).toBe(0.001);
    expect(janText.body.credits.monthKey).toBe('2027-01');
    expect(aiInvocationCount).toBe(3);
  });

  it('refunds BOTH creditBalance and periodSpendUsd atomically on PRO AI/ffmpeg failure, and exempts UNLIMITED/ADMIN_TEST_EMAILS while tracking spend', async () => {
    const tightBudget = loadCostBudgetConfig({
      PRO_HARD_COST_CAP_USD: '0.02'
    });

    const failingGemini: GeminiGenerator = {
      async generateFromAudio() {
        throw new Error('Vertex AI transient failure');
      },
      async generateFromText() {
        return {
          transcript: 'ok',
          videoScript60s: '[HOOK 0-3s] Admin ok',
          socialPost: 'A.\n\nB.',
          modelUsed: 'mock-ok'
        };
      },
      async generateFromVideo() {
        throw new Error('Video AI failure');
      }
    };

    const { app, advanceSeconds } = createCreditHarness({
      geminiService: failingGemini,
      costBudget: tightBudget,
      adminTestEmails: ['admin@toorex.com.au']
    });

    // 1. PRO user tries video_script ($0.015) which fails -> BOTH 5 credits AND $0.015 spend are refunded!
    const pro = await loginSession(app, 'pro-refund-cap@toorex.test');
    await request(app)
      .post('/api/subscription/sync')
      .set('Authorization', `Bearer ${pro.token}`)
      .send({ provider: 'apple', plan: 'pro' });

    const failVideo = await request(app)
      .post('/api/video/process')
      .set('Authorization', `Bearer ${pro.token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .attach('video', Buffer.from('00000018667479706d703432', 'hex'), {
        filename: 'fail.mp4',
        contentType: 'video/mp4'
      });
    expect(failVideo.status).toBe(502);

    const meAfterRefund = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${pro.token}`);
    expect(meAfterRefund.status).toBe(200);
    expect(meAfterRefund.body.credits.balance).toBe(250);
    expect(meAfterRefund.body.credits.periodSpendUsd).toBe(0);

    // 2. UNLIMITED / ADMIN_TEST_EMAILS can exceed the $0.02 cap freely AND still records periodSpendUsd + credit_ledger!
    const admin = await loginSession(app, 'admin@toorex.com.au');
    for (let i = 0; i < 25; i += 1) {
      advanceSeconds(1);
      const ok = await request(app)
        .post('/api/content/process')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ text: `Admin unlimited billing telemetry ${i}`, outputLanguage: 'vi' });
      expect(ok.status).toBe(200);
    }

    const adminMe = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(adminMe.status).toBe(200);
    expect(adminMe.body.credits.isUnlimited).toBe(true);
    expect(adminMe.body.credits.periodCostCapUsd).toBeNull();
    expect(adminMe.body.credits.periodSpendUsd).toBe(0.025);

    // Verify Admin Users API also exposes periodSpendUsd & periodCostCapUsd
    const adminUsers = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(adminUsers.status).toBe(200);
    const proRow = adminUsers.body.users.find(
      (u: { email: string }) => u.email === 'pro-refund-cap@toorex.test'
    );
    const adminRow = adminUsers.body.users.find(
      (u: { email: string }) => u.email === 'admin@toorex.com.au'
    );
    expect(proRow.periodCostCapUsd).toBe(0.02);
    expect(proRow.periodSpendUsd).toBe(0);
    expect(adminRow.periodCostCapUsd).toBeNull();
    expect(adminRow.periodSpendUsd).toBe(0.025);
  });
});
