import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createVoiceScriptApp } from '../app';
import { loadConfig } from '../config/env';
import { GeminiGenerator } from '../services/geminiService';

function createTestHarness(overrides?: {
  nodeEnv?: string;
  geminiService?: GeminiGenerator;
  startIso?: string;
  adminTestEmails?: string;
}) {
  let currentMs = new Date(
    overrides?.startIso ?? '2026-12-10T00:00:00.000Z'
  ).getTime();

  const nodeEnv = overrides?.nodeEnv ?? 'test';
  const config = loadConfig({
    NODE_ENV: nodeEnv,
    GOOGLE_CLOUD_PROJECT: 'project-06e7aa23-67ed-4e16-802',
    GEMINI_MODEL: 'gemini-3.5-flash',
    AI_MODE: 'mock',
    STORAGE_MODE: 'memory',
    AUTH_MODE: 'local',
    LOCAL_AUTH_SECRET:
      nodeEnv === 'production'
        ? 'unit-test-production-local-auth-secret-32chars'
        : undefined,
    TWO_FACTOR_ENCRYPTION_KEY:
      nodeEnv === 'production'
        ? 'unit-test-production-two-factor-key-32chars'
        : undefined,
    GEMINI_API_KEY: 'test-secret-do-not-leak',
    ADMIN_TEST_EMAILS: overrides?.adminTestEmails
  });

  const bundle = createVoiceScriptApp({
    config,
    geminiService: overrides?.geminiService,
    nowFn: () => new Date(currentMs),
    nowMsFn: () => currentMs
  });

  return {
    ...bundle,
    advanceSeconds: (sec: number) => {
      currentMs += sec * 1000;
    },
    setDateIso: (iso: string) => {
      currentMs = new Date(iso).getTime();
    }
  };
}

async function loginTestUser(
  app: ReturnType<typeof createTestHarness>['app'],
  email = 'owner@voicescript.au'
) {
  const res = await request(app)
    .post('/api/auth/session')
    .send({ email, displayName: 'Project Owner' });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

describe('VoiceScript AI — QA Automated Suite', () => {
  it('enforces Free Credit Wallet allowance (15 credits = 7 standard audio recordings) and returns HTTP 402 INSUFFICIENT_CREDITS while preserving legacy quota.used', async () => {
    const { app, advanceSeconds } = createTestHarness();
    const token = await loginTestUser(app);

    // 7 Free audio recordings (2 credits each = 14 credits -> balance 1)
    for (let i = 1; i <= 7; i += 1) {
      if (i > 1) advanceSeconds(61);
      const res = await request(app)
        .post('/api/voice/process')
        .set('Authorization', `Bearer ${token}`)
        .field('outputLanguage', i % 2 === 0 ? 'en' : 'vi')
        .field('durationSeconds', i === 2 ? '120' : '45')
        .attach('audio', Buffer.from(`fake-audio-${i}`), `clip${i}.m4a`);

      expect(res.status).toBe(200);
      expect(res.body.quota.used).toBe(i);
      expect(res.body.credits.balance).toBe(15 - i * 2);
      if (i === 1) {
        expect(res.body.script.outputLanguage).toBe('vi');
        expect(res.body.script.videoScript60s).toContain('HOOK');
        expect(res.body.script.socialPost.length).toBeGreaterThan(20);
      }
    }

    // 8th Free recording (needs 2 credits, balance 1) MUST be blocked with HTTP 402 INSUFFICIENT_CREDITS + upgradeRequired
    advanceSeconds(61);
    const exhausted = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .attach('audio', Buffer.from('fake-audio-8'), 'clip8.m4a');

    expect(exhausted.status).toBe(402);
    expect(exhausted.body.error.code).toBe('INSUFFICIENT_CREDITS');
    expect(exhausted.body.error.details.upgradeRequired).toBe(true);
    expect(exhausted.body.error.details.balance).toBe(1);
    expect(exhausted.body.error.details.required).toBe(2);
  });

  it('rejects Free recordings exceeding 2 minutes (120s) without consuming quota', async () => {
    const { app } = createTestHarness();
    const token = await loginTestUser(app, 'duration@voicescript.au');

    const tooLong = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '121')
      .attach('audio', Buffer.from('fake-audio'), 'long.m4a');

    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.code).toBe('DURATION_EXCEEDED');

    const me = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${token}`);
    expect(me.body.quota.used).toBe(0);
    expect(me.body.credits.balance).toBe(15);
  });

  it('enforces anti-spam Rate Limit of 1 AI request per minute per account', async () => {
    const { app, advanceSeconds } = createTestHarness();
    const token = await loginTestUser(app, 'ratelimit@voicescript.au');

    const first = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .attach('audio', Buffer.from('audio-1'), 'a1.m4a');
    expect(first.status).toBe(200);

    // Only 10 seconds later -> MUST be HTTP 429 RATE_LIMITED
    advanceSeconds(10);
    const spam = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .attach('audio', Buffer.from('audio-2'), 'a2.m4a');

    expect(spam.status).toBe(429);
    expect(spam.body.error.code).toBe('RATE_LIMITED');
    expect(spam.body.error.retryAfterSeconds).toBe(50);
    expect(spam.headers['retry-after']).toBe('50');

    // After full 60s window elapsed -> succeeds
    advanceSeconds(51);
    const allowed = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'en')
      .field('durationSeconds', '30')
      .attach('audio', Buffer.from('audio-3'), 'a3.m4a');
    expect(allowed.status).toBe(200);
  });

  it('enforces Pro Credit Wallet cap (250 credits = 83 extended 5-min audio recordings at 3 cr each, max 5 minutes/recording)', async () => {
    const { app, advanceSeconds } = createTestHarness();
    const token = await loginTestUser(app, 'prouser@voicescript.au');

    // Upgrade via Apple In-App Purchase sync -> grants 250 credits
    const upgraded = await request(app)
      .post('/api/subscription/sync')
      .set('Authorization', `Bearer ${token}`)
      .send({ provider: 'apple', plan: 'pro' });
    expect(upgraded.status).toBe(200);
    expect(upgraded.body.quota.limit).toBe(100);
    expect(upgraded.body.quota.maxDurationSeconds).toBe(300);
    expect(upgraded.body.credits.balance).toBe(250);

    // > 5 minutes (301s) MUST be rejected without deducting credits
    const overFiveMin = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '301')
      .attach('audio', Buffer.from('too-long'), 'over5m.m4a');
    expect(overFiveMin.status).toBe(400);
    expect(overFiveMin.body.error.code).toBe('DURATION_EXCEEDED');

    // Process 83 extended (300s -> 3 credits each) recordings = 249 credits -> balance 1
    for (let i = 1; i <= 83; i += 1) {
      advanceSeconds(61);
      const res = await request(app)
        .post('/api/voice/process')
        .set('Authorization', `Bearer ${token}`)
        .field('outputLanguage', i % 2 === 0 ? 'en' : 'vi')
        .field('durationSeconds', '300')
        .attach('audio', Buffer.from(`pro-audio-${i}`), `p${i}.m4a`);
      expect(res.status).toBe(200);
      expect(res.body.quota.used).toBe(i);
      expect(res.body.credits.balance).toBe(250 - i * 3);
    }

    // 84th recording (60s -> needs 2 credits, balance 1) MUST be rejected with HTTP 402 INSUFFICIENT_CREDITS
    advanceSeconds(61);
    const overCredits = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '60')
      .attach('audio', Buffer.from('pro-audio-84'), 'p84.m4a');

    expect(overCredits.status).toBe(402);
    expect(overCredits.body.error.code).toBe('INSUFFICIENT_CREDITS');
    expect(overCredits.body.error.details.upgradeRequired).toBe(false);
    expect(overCredits.body.error.details.balance).toBe(1);
    expect(overCredits.body.error.details.required).toBe(2);
  });

  it('resets monthly quota automatically on new calendar month rollover', async () => {
    const { app, advanceSeconds, setDateIso } = createTestHarness({
      startIso: '2026-12-31T23:50:00.000Z'
    });
    const token = await loginTestUser(app, 'rollover@voicescript.au');

    // Exhaust both Free recordings in December 2026
    for (let i = 0; i < 2; i += 1) {
      advanceSeconds(61);
      const res = await request(app)
        .post('/api/voice/process')
        .set('Authorization', `Bearer ${token}`)
        .field('outputLanguage', 'vi')
        .field('durationSeconds', '30')
        .attach('audio', Buffer.from(`dec-${i}`), `d${i}.m4a`);
      expect(res.status).toBe(200);
    }

    // Move to January 2027 -> quota resets to 0
    setDateIso('2027-01-01T00:05:00.000Z');
    const janRes = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .attach('audio', Buffer.from('jan-1'), 'jan1.m4a');

    expect(janRes.status).toBe(200);
    expect(janRes.body.quota.monthKey).toBe('2027-01');
    expect(janRes.body.quota.used).toBe(1);
    expect(janRes.body.quota.remaining).toBe(1);
  });

  it('rolls back reserved quota if Gemini Flash fails mid-request', async () => {
    const failingGemini: GeminiGenerator = {
      async generateFromAudio() {
        throw new Error('Simulated transient Gemini error');
      }
    };
    const { app } = createTestHarness({ geminiService: failingGemini });
    const token = await loginTestUser(app, 'rollback@voicescript.au');

    const failed = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .attach('audio', Buffer.from('audio'), 'clip.m4a');

    expect(failed.status).toBe(502);
    expect(failed.body.error.code).toBe('AI_PROCESSING_FAILED');

    const me = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${token}`);
    expect(me.body.quota.used).toBe(0);
  });

  it('enforces Store IAP compliance, History retrieval, and full permanent Account Deletion', async () => {
    const { app } = createTestHarness({ nodeEnv: 'production' });
    const token = await loginTestUser(app, 'compliance@voicescript.au');

    // External payment provider like Stripe MUST be rejected
    const stripeAttempt = await request(app)
      .post('/api/subscription/sync')
      .set('Authorization', `Bearer ${token}`)
      .send({ provider: 'stripe', plan: 'pro' });
    expect(stripeAttempt.status).toBe(400);

    // Sandbox provider MUST be blocked in production
    const sandboxInProd = await request(app)
      .post('/api/subscription/sync')
      .set('Authorization', `Bearer ${token}`)
      .send({ provider: 'sandbox', plan: 'pro' });
    expect(sandboxInProd.status).toBe(403);

    // Generate 1 script and verify History
    const created = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '40')
      .attach('audio', Buffer.from('voice'), 'v1.m4a');
    expect(created.status).toBe(200);

    const history = await request(app)
      .get('/api/history')
      .set('Authorization', `Bearer ${token}`);
    expect(history.status).toBe(200);
    expect(history.body.items).toHaveLength(1);

    // Permanent Account Deletion (Apple Guideline 5.1.1(v))
    const deleted = await request(app)
      .delete('/api/account')
      .set('Authorization', `Bearer ${token}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);

    // Subsequent authenticated request MUST be rejected with ACCOUNT_DELETED
    const afterDelete = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${token}`);
    expect(afterDelete.status).toBe(401);
    expect(afterDelete.body.error.code).toBe('ACCOUNT_DELETED');
  });

  it('passes API Key Security Audit: zero Gemini keys in mobile codebase and no secrets leaked on /health', async () => {
    const { app } = createTestHarness();
    const health = await request(app).get('/health');
    expect(health.status).toBe(200);
    expect(health.body.gcpProjectId).toBe('project-06e7aa23-67ed-4e16-802');
    expect(health.body.geminiModel).toContain('gemini');
    expect(JSON.stringify(health.body)).not.toContain('test-secret-do-not-leak');

    // Recursively inspect mobile source files for accidental secret leakage
    const mobileRoot = path.resolve(__dirname, '../../../mobile');
    const filesToScan: string[] = [];

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (
          entry.name === 'node_modules' ||
          entry.name === '.expo' ||
          entry.name === 'assets'
        ) {
          continue;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (/\.(ts|tsx|js|jsx|json|env)$/.test(entry.name)) {
          filesToScan.push(full);
        }
      }
    };

    walk(mobileRoot);
    expect(filesToScan.length).toBeGreaterThan(5);

    for (const file of filesToScan) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
      expect(content).not.toMatch(/EXPO_PUBLIC_GEMINI_API_KEY/);
    }
  });

  it('grants unlimited quota and bypasses rate limit for ADMIN_TEST_EMAILS while keeping Free limits for other users', async () => {
    const { app, advanceSeconds } = createTestHarness({
      adminTestEmails: 'Admin.Tester@Example.com, second@example.com'
    });

    // 1. Admin test account signs in (case-insensitive match)
    const adminLogin = await request(app)
      .post('/api/auth/session')
      .send({ email: 'admin.tester@example.com', displayName: 'Admin Tester' });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.plan).toBe('unlimited');
    expect(adminLogin.body.quota.plan).toBe('unlimited');
    expect(adminLogin.body.quota.isUnlimited).toBe(true);
    expect(adminLogin.body.quota.isExhausted).toBe(false);
    expect(adminLogin.body.quota.rateLimitWindowSeconds).toBe(0);
    const adminToken = adminLogin.body.token as string;

    // 2. Admin can make 5 consecutive recordings back-to-back (no 60s wait, >2/mo, >120s)
    for (let i = 1; i <= 5; i++) {
      const res = await request(app)
        .post('/api/voice/process')
        .set('Authorization', `Bearer ${adminToken}`)
        .field('outputLanguage', 'vi')
        .field('durationSeconds', '180')
        .attach('audio', Buffer.from(`admin-audio-${i}`), `admin-${i}.m4a`);

      expect(res.status).toBe(200);
      expect(res.body.quota.plan).toBe('unlimited');
      expect(res.body.quota.isUnlimited).toBe(true);
      expect(res.body.quota.isExhausted).toBe(false);
      expect(res.body.quota.used).toBe(i);
    }

    // 3. Regular user in the SAME app still hits Free 2/month cap and 60s rate limit
    const regularToken = await loginTestUser(app, 'regular.user@example.com');

    const first = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${regularToken}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .attach('audio', Buffer.from('user-1'), 'u1.m4a');
    expect(first.status).toBe(200);
    expect(first.body.quota.plan).toBe('free');
    expect(first.body.quota.limit).toBe(2);

    // Immediate 2nd request from regular user MUST hit 429 RATE_LIMITED
    const rateLimited = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${regularToken}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .attach('audio', Buffer.from('user-2'), 'u2.m4a');
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.body.error.code).toBe('RATE_LIMITED');

    // After 61s, remaining 6 audio recordings spend 12 credits (7 x 2 = 14 -> balance 1)
    for (let i = 2; i <= 7; i += 1) {
      advanceSeconds(61);
      const nextRec = await request(app)
        .post('/api/voice/process')
        .set('Authorization', `Bearer ${regularToken}`)
        .field('outputLanguage', 'vi')
        .field('durationSeconds', '30')
        .attach('audio', Buffer.from(`user-${i}`), `u${i}.m4a`);
      expect(nextRec.status).toBe(200);
      expect(nextRec.body.credits.balance).toBe(15 - i * 2);
    }

    // After 61s, 8th recording (needs 2, balance 1) from regular user MUST hit 402 INSUFFICIENT_CREDITS
    advanceSeconds(61);
    const exhausted = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${regularToken}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .attach('audio', Buffer.from('user-8'), 'u8.m4a');
    expect(exhausted.status).toBe(402);
    expect(exhausted.body.error.code).toBe('INSUFFICIENT_CREDITS');
  });

  it('supports POST /api/content/process for raw text & OCR images with 5 MB cap, MIME validation, shared Credit Wallet & rate limit, and Admin bypass', async () => {
    const { app, advanceSeconds } = createTestHarness({
      adminTestEmails: 'admin.ocr@example.com'
    });

    const userToken = await loginTestUser(app, 'content.free@example.com');

    // 1. Reject too-short text
    const shortRes = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ text: 'ab', outputLanguage: 'vi' });
    expect(shortRes.status).toBe(400);
    expect(shortRes.body.error.code).toBe('INVALID_INPUT');

    // Advance past rate limit window after the 400 request
    advanceSeconds(61);

    // 2. Valid text submission charges 1 credit (15 -> 14) and increments legacy quota.used
    const textRes = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        text: '3 mẹo giúp quay video ngắn tự nhiên mà không cần học thuộc kịch bản.',
        outputLanguage: 'vi'
      });
    expect(textRes.status).toBe(200);
    expect(textRes.body.script.inputType).toBe('text');
    expect(textRes.body.script.durationSeconds).toBe(0);
    expect(textRes.body.script.videoScript60s).toContain('HOOK');
    expect(textRes.body.quota.used).toBe(1);
    expect(textRes.body.credits.balance).toBe(14);

    // 3. Immediate follow-up image request hits 429 RATE_LIMITED
    const rateLimited = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${userToken}`)
      .field('outputLanguage', 'en')
      .attach('image', Buffer.from('fake-png-bytes'), {
        filename: 'note.png',
        contentType: 'image/png'
      });
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.body.error.code).toBe('RATE_LIMITED');

    // 4. Reject unsupported MIME type (image/gif)
    advanceSeconds(61);
    const badMime = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${userToken}`)
      .field('outputLanguage', 'en')
      .attach('image', Buffer.from('GIF89a'), {
        filename: 'anim.gif',
        contentType: 'image/gif'
      });
    expect(badMime.status).toBe(400);
    expect(badMime.body.error.code).toBe('INVALID_INPUT');

    // 5. Reject image > 5 MB with 413 FILE_TOO_LARGE
    advanceSeconds(61);
    const oversized = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${userToken}`)
      .field('outputLanguage', 'en')
      .attach('image', Buffer.alloc(5 * 1024 * 1024 + 128, 1), {
        filename: 'huge.jpg',
        contentType: 'image/jpeg'
      });
    expect(oversized.status).toBe(413);
    expect(oversized.body.error.code).toBe('FILE_TOO_LARGE');

    // 6. Valid image upload charges 2 credits (14 -> 12)
    advanceSeconds(61);
    const imageRes = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${userToken}`)
      .field('outputLanguage', 'en')
      .attach('image', Buffer.from('fake-jpeg-bytes'), {
        filename: 'whiteboard.jpg',
        contentType: 'image/jpeg'
      });
    expect(imageRes.status).toBe(200);
    expect(imageRes.body.script.inputType).toBe('image');
    expect(imageRes.body.script.outputLanguage).toBe('en');
    expect(imageRes.body.quota.used).toBe(2);
    expect(imageRes.body.credits.balance).toBe(12);

    // 7. Spend remaining 12 credits (6 images = 12 -> 0), then next text hits 402 INSUFFICIENT_CREDITS
    for (let i = 0; i < 6; i += 1) {
      advanceSeconds(61);
      const r = await request(app)
        .post('/api/content/process')
        .set('Authorization', `Bearer ${userToken}`)
        .field('outputLanguage', 'en')
        .attach('image', Buffer.from(`img-${i}`), {
          filename: `img-${i}.jpg`,
          contentType: 'image/jpeg'
        });
      expect(r.status).toBe(200);
    }

    advanceSeconds(61);
    const overCredits = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ text: 'Another note after credits exhausted', outputLanguage: 'en' });
    expect(overCredits.status).toBe(402);
    expect(overCredits.body.error.code).toBe('INSUFFICIENT_CREDITS');

    // 8. Admin test email can call text + image back-to-back with no rate limit or quota cap
    const adminToken = await loginTestUser(app, 'admin.ocr@example.com');
    const adminText = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ text: 'Admin test note 1', outputLanguage: 'vi' });
    expect(adminText.status).toBe(200);
    expect(adminText.body.quota.isUnlimited).toBe(true);

    const adminImage = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('outputLanguage', 'vi')
      .attach('image', Buffer.from('fake-webp-bytes'), {
        filename: 'slide.webp',
        contentType: 'image/webp'
      });
    expect(adminImage.status).toBe(200);
    expect(adminImage.body.script.inputType).toBe('image');
    expect(adminImage.body.quota.used).toBe(2);
    expect(adminImage.body.quota.isExhausted).toBe(false);
  });

  it('serves MP3 audio via POST /api/tts with auth, 3000-char limit, Neural2 voices, LRU cache hits, TTS rate limit, and Admin bypass', async () => {
    const { app, advanceSeconds } = createTestHarness({
      adminTestEmails: 'admin.tts@example.com'
    });

    // 1. Unauthenticated request MUST be rejected
    const unauth = await request(app)
      .post('/api/tts')
      .send({ text: 'Xin chào VoiceScript AI', language: 'vi' });
    expect(unauth.status).toBe(401);

    const userToken = await loginTestUser(app, 'tts.user@example.com');

    // 2. Reject empty or > 3000-char text
    const emptyRes = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ text: '   ', language: 'vi' });
    expect(emptyRes.status).toBe(400);

    const tooLongRes = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ text: 'a'.repeat(3001), language: 'vi' });
    expect(tooLongRes.status).toBe(400);

    // 3. Valid Vietnamese synthesis -> MP3 + Neural2 voice + cache MISS
    const viFirst = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        text: '**[HOOK]** Xin chào! Đây là kịch bản video 60 giây thử nghiệm.',
        language: 'vi',
        voiceGender: 'female'
      });
    expect(viFirst.status).toBe(200);
    expect(viFirst.headers['content-type']).toContain('audio/mpeg');
    expect(viFirst.headers['x-tts-cache']).toBe('MISS');
    expect(viFirst.headers['x-tts-voice']).toContain('vi-VN-Neural2-A');
    expect(viFirst.headers['x-tts-language']).toBe('vi-VN');
    expect(Buffer.isBuffer(viFirst.body)).toBe(true);
    expect((viFirst.body as Buffer).subarray(0, 3).toString('ascii')).toBe('ID3');

    // 4. Replaying identical normalized text hits cache (X-TTS-Cache: HIT)
    const viCached = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        text: '[HOOK] Xin chào! Đây là kịch bản video 60 giây thử nghiệm.',
        language: 'vi',
        voiceGender: 'female'
      });
    expect(viCached.status).toBe(200);
    expect(viCached.headers['x-tts-cache']).toBe('HIT');
    expect((viCached.body as Buffer).equals(viFirst.body as Buffer)).toBe(true);

    // 5. Valid English (en-AU) male voice -> en-AU-Neural2-B
    const enRes = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        text: 'Stop scrolling and try this 60 second video framework.',
        language: 'en',
        voiceGender: 'male'
      });
    expect(enRes.status).toBe(200);
    expect(enRes.headers['x-tts-voice']).toContain('en-AU-Neural2-B');
    expect(enRes.headers['x-tts-language']).toBe('en-AU');
    expect(enRes.headers['x-tts-cache']).toBe('MISS');

    // 6. Trigger sliding-window TTS rate limit (already used 2 uncached; next 8 succeed, 11th hits 429)
    for (let i = 3; i <= 10; i += 1) {
      const okRes = await request(app)
        .post('/api/tts')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ text: `Unique TTS phrase number ${i}`, language: 'en' });
      expect(okRes.status).toBe(200);
    }

    const rateLimited = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ text: 'Unique TTS phrase number 11', language: 'en' });
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.body.error.code).toBe('TTS_RATE_LIMITED');
    expect(Number(rateLimited.headers['retry-after'])).toBeGreaterThan(0);

    // Cached replay STILL works even while uncached rate limit is active!
    const stillCached = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        text: '[HOOK] Xin chào! Đây là kịch bản video 60 giây thử nghiệm.',
        language: 'vi',
        voiceGender: 'female'
      });
    expect(stillCached.status).toBe(200);
    expect(stillCached.headers['x-tts-cache']).toBe('HIT');

    // After 61 seconds window clears
    advanceSeconds(61);
    const afterWait = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ text: 'Unique TTS phrase after cooldown', language: 'en' });
    expect(afterWait.status).toBe(200);

    // 7. Admin test email bypasses TTS rate limit completely
    const adminToken = await loginTestUser(app, 'admin.tts@example.com');
    for (let i = 1; i <= 12; i += 1) {
      const adminRes = await request(app)
        .post('/api/tts')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ text: `Admin TTS unlimited test ${i}`, language: 'vi' });
      expect(adminRes.status).toBe(200);
    }
  });

  it('enforces PRO_REQUIRED (HTTP 403) on Free accounts and unlocks 4 Vietnamese Pro Gemini-TTS voices with distinct cache keys for Pro & Admin accounts', async () => {
    const { app } = createTestHarness({
      adminTestEmails: 'admin.provoice@example.com'
    });

    const freeToken = await loginTestUser(app, 'free.voice@example.com');

    // 1. Free user requesting voiceTier: 'pro' -> MUST return HTTP 403 PRO_REQUIRED
    const freeProTier = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${freeToken}`)
      .send({
        text: 'Xin chào từ VoiceScript AI.',
        language: 'vi',
        voiceTier: 'pro',
        voiceGender: 'female',
        voiceRegion: 'north'
      });
    expect(freeProTier.status).toBe(403);
    expect(freeProTier.body.error.code).toBe('PRO_REQUIRED');
    expect(freeProTier.body.error.details.upgradeRequired).toBe(true);

    // 2. Free user requesting regional accent without explicit voiceTier -> STILL blocked with 403 PRO_REQUIRED
    const freeRegionOnly = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${freeToken}`)
      .send({
        text: 'Xin chào từ VoiceScript AI.',
        language: 'vi',
        voiceRegion: 'south'
      });
    expect(freeRegionOnly.status).toBe(403);
    expect(freeRegionOnly.body.error.code).toBe('PRO_REQUIRED');

    // 3. Free user using default standard voice -> HTTP 200 standard Neural2
    const freeStandard = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${freeToken}`)
      .send({
        text: 'Xin chào từ VoiceScript AI.',
        language: 'vi'
      });
    expect(freeStandard.status).toBe(200);
    expect(freeStandard.headers['x-tts-tier']).toBe('standard');
    expect(freeStandard.headers['x-tts-voice']).toContain('vi-VN-Neural2-A');

    // 4. Upgrade user to Pro via Apple IAP -> unlocks all 4 Vietnamese combinations with unique cache keys
    const upgraded = await request(app)
      .post('/api/subscription/sync')
      .set('Authorization', `Bearer ${freeToken}`)
      .send({ provider: 'apple', plan: 'pro' });
    expect(upgraded.status).toBe(200);

    const combos = [
      { gender: 'female', region: 'north', expectedVoice: 'Kore' },
      { gender: 'female', region: 'south', expectedVoice: 'Aoede' },
      { gender: 'male', region: 'north', expectedVoice: 'Charon' },
      { gender: 'male', region: 'south', expectedVoice: 'Puck' }
    ] as const;

    const seenKeys = new Set<string>([String(freeStandard.headers['x-tts-key'])]);
    const southFemaleBuffers: Buffer[] = [];

    for (const combo of combos) {
      const res = await request(app)
        .post('/api/tts')
        .set('Authorization', `Bearer ${freeToken}`)
        .send({
          text: 'Xin chào từ VoiceScript AI.',
          language: 'vi',
          voiceTier: 'pro',
          voiceGender: combo.gender,
          voiceRegion: combo.region
        });

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('audio/mpeg');
      expect(res.headers['x-tts-tier']).toBe('pro');
      expect(res.headers['x-tts-voice']).toBe(combo.expectedVoice);
      expect(res.headers['x-tts-region']).toBe(combo.region);
      expect(res.headers['x-tts-model']).toContain('gemini-2.5-flash-tts');
      expect(res.headers['x-tts-cache']).toBe('MISS');
      expect(seenKeys.has(String(res.headers['x-tts-key']))).toBe(false);
      seenKeys.add(String(res.headers['x-tts-key']));

      if (combo.gender === 'female' && combo.region === 'south') {
        southFemaleBuffers.push(res.body as Buffer);
      }
    }

    // 5. Replaying Female + South hits exact LRU cache entry (X-TTS-Cache: HIT)
    const replaySouthFemale = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${freeToken}`)
      .send({
        text: 'Xin chào từ VoiceScript AI.',
        language: 'vi',
        voiceTier: 'pro',
        voiceGender: 'female',
        voiceRegion: 'south'
      });
    expect(replaySouthFemale.status).toBe(200);
    expect(replaySouthFemale.headers['x-tts-cache']).toBe('HIT');
    expect(replaySouthFemale.headers['x-tts-voice']).toBe('Aoede');
    expect((replaySouthFemale.body as Buffer).equals(southFemaleBuffers[0])).toBe(
      true
    );

    // 6. ADMIN_TEST_EMAILS account also unlocks Pro voices directly (and hits shared cache for identical text+voice)
    const adminToken = await loginTestUser(app, 'admin.provoice@example.com');
    const adminPro = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        text: 'Welcome to VoiceScript AI studio voices.',
        language: 'en',
        voiceTier: 'pro',
        voiceGender: 'female'
      });
    expect(adminPro.status).toBe(200);
    expect(adminPro.headers['x-tts-tier']).toBe('pro');
    expect(adminPro.headers['x-tts-voice']).toBe('Zephyr');
    expect(adminPro.headers['x-tts-language']).toBe('en-AU');
  });

  it('validates writingStyle whitelist on /api/voice/process and /api/content/process, defaults to natural, and persists style in history', async () => {
    const { app } = createTestHarness({
      adminTestEmails: 'admin.style@example.com'
    });
    const token = await loginTestUser(app, 'admin.style@example.com');

    // 1. Invalid writingStyle on /api/content/process -> HTTP 400 INVALID_INPUT
    const badText = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${token}`)
      .send({
        text: 'Thử nghiệm phong cách không hợp lệ.',
        outputLanguage: 'vi',
        writingStyle: 'aggressive_clickbait'
      });
    expect(badText.status).toBe(400);
    expect(badText.body.error.code).toBe('INVALID_INPUT');

    // 2. Invalid writingStyle on /api/voice/process -> HTTP 400 INVALID_INPUT
    const badVoice = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '30')
      .field('writingStyle', 'unknown_style')
      .attach('audio', Buffer.from('fake-audio'), 'badstyle.m4a');
    expect(badVoice.status).toBe(400);
    expect(badVoice.body.error.code).toBe('INVALID_INPUT');

    // 3. Omitting writingStyle defaults cleanly to 'natural'
    const defaultRes = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${token}`)
      .send({
        text: 'Ghi chú mặc định không truyền writingStyle.',
        outputLanguage: 'vi'
      });
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.body.script.writingStyle).toBe('natural');

    // 4. Valid writingStyle on audio, text, and image persists accurately
    const audioRes = await request(app)
      .post('/api/voice/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '35')
      .field('writingStyle', 'storytelling')
      .attach('audio', Buffer.from('story-audio'), 'story.m4a');
    expect(audioRes.status).toBe(200);
    expect(audioRes.body.script.writingStyle).toBe('storytelling');

    const softSellRes = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${token}`)
      .send({
        text: 'Giải pháp ghi chép nhanh cho người bận rộn.',
        outputLanguage: 'vi',
        writingStyle: 'soft_sell'
      });
    expect(softSellRes.status).toBe(200);
    expect(softSellRes.body.script.writingStyle).toBe('soft_sell');

    const imgRes = await request(app)
      .post('/api/content/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'en')
      .field('writingStyle', 'humorous')
      .attach('image', Buffer.from('fake-img'), {
        filename: 'note.png',
        contentType: 'image/png'
      });
    expect(imgRes.status).toBe(200);
    expect(imgRes.body.script.writingStyle).toBe('humorous');

    const history = await request(app)
      .get('/api/history')
      .set('Authorization', `Bearer ${token}`);
    expect(history.status).toBe(200);
    const savedStyles = (history.body.items as Array<{ writingStyle?: string }>).map(
      (item) => item.writingStyle
    );
    expect(savedStyles).toContain('natural');
    expect(savedStyles).toContain('storytelling');
    expect(savedStyles).toContain('soft_sell');
    expect(savedStyles).toContain('humorous');
  });

  it('serves Photos-ready MP4 via POST /api/tts/video reusing cached TTS MP3, enforcing PRO_REQUIRED, and caching rendered MP4', async () => {
    const { app } = createTestHarness({
      adminTestEmails: 'admin.video@example.com'
    });

    const freeToken = await loginTestUser(app, 'free.video@example.com');

    // 1. Free user requesting Pro voice on /api/tts/video -> HTTP 403 PRO_REQUIRED
    const freeProVideo = await request(app)
      .post('/api/tts/video')
      .set('Authorization', `Bearer ${freeToken}`)
      .send({
        text: 'Xin chào từ VoiceScript AI.',
        language: 'vi',
        voiceTier: 'pro',
        voiceGender: 'female',
        voiceRegion: 'south'
      });
    expect(freeProVideo.status).toBe(403);
    expect(freeProVideo.body.error.code).toBe('PRO_REQUIRED');

    // 2. Warm TTS MP3 cache via POST /api/tts first
    const audioRes = await request(app)
      .post('/api/tts')
      .set('Authorization', `Bearer ${freeToken}`)
      .send({
        text: 'Đây là đoạn audio đã nghe trước đó.',
        language: 'vi'
      });
    expect(audioRes.status).toBe(200);
    expect(audioRes.headers['x-tts-cache']).toBe('MISS');

    // 3. POST /api/tts/video reuses cached MP3 (X-TTS-Cache: HIT) and renders MP4 (X-TTS-Video-Cache: MISS)
    const videoFirst = await request(app)
      .post('/api/tts/video')
      .set('Authorization', `Bearer ${freeToken}`)
      .send({
        text: 'Đây là đoạn audio đã nghe trước đó.',
        language: 'vi'
      });
    expect(videoFirst.status).toBe(200);
    expect(videoFirst.headers['content-type']).toContain('video/mp4');
    expect(videoFirst.headers['x-tts-cache']).toBe('HIT');
    expect(videoFirst.headers['x-tts-video-cache']).toBe('MISS');
    expect(Buffer.isBuffer(videoFirst.body)).toBe(true);
    expect((videoFirst.body as Buffer).subarray(4, 8).toString('ascii')).toBe(
      'ftyp'
    );

    // 4. Repeat POST /api/tts/video hits both TTS cache and Video LRU cache
    const videoSecond = await request(app)
      .post('/api/tts/video')
      .set('Authorization', `Bearer ${freeToken}`)
      .send({
        text: 'Đây là đoạn audio đã nghe trước đó.',
        language: 'vi'
      });
    expect(videoSecond.status).toBe(200);
    expect(videoSecond.headers['x-tts-cache']).toBe('HIT');
    expect(videoSecond.headers['x-tts-video-cache']).toBe('HIT');
    expect((videoSecond.body as Buffer).equals(videoFirst.body as Buffer)).toBe(
      true
    );

    // 5. Real FFmpeg muxing smoke test with bundled static ffmpeg & cover PNG
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const os = await import('node:os');
    const {
      FfmpegTtsVideoService,
      resolveFfmpegBinaryPath
    } = await import('../services/ttsVideoService');

    const ffmpegBin = resolveFfmpegBinaryPath();
    const tmpMp3 = path.join(os.tmpdir(), `vs-test-tone-${Date.now()}.mp3`);
    try {
      await promisify(execFile)(ffmpegBin, [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '64k',
        '-y',
        tmpMp3
      ]);
      const realMp3Buf = fs.readFileSync(tmpMp3);
      const liveConfig = loadConfig({ NODE_ENV: 'test', AI_MODE: 'live' });
      const videoSvc = new FfmpegTtsVideoService(liveConfig);
      const rendered = await videoSvc.renderMp4FromAudio({
        audioBuffer: realMp3Buf,
        cacheKey: 'real-ffmpeg-smoke'
      });
      expect(rendered.contentType).toBe('video/mp4');
      expect(rendered.cacheHit).toBe(false);
      expect(rendered.videoBuffer.length).toBeGreaterThan(5000);
      expect(rendered.videoBuffer.subarray(4, 8).toString('ascii')).toBe('ftyp');
    } finally {
      if (fs.existsSync(tmpMp3)) fs.unlinkSync(tmpMp3);
    }
  });
});
