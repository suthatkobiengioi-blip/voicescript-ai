import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createVoiceScriptApp } from '../app';
import {
  CostBudgetConfig,
  CREDIT_COSTS,
  loadCostBudgetConfig
} from '../config/creditPolicy';
import { AppConfig } from '../config/env';
import { GeminiGenerator } from '../services/geminiService';
import { InMemoryVideoObjectStorage } from '../services/gcsVideoStorageService';
import { splitTextIntoTtsChunks } from '../services/ttsService';
import {
  canUseFastH264StreamCopy,
  parseFfmpegStreamInfo,
  VideoVoiceoverRenderer
} from '../services/videoVoiceoverService';

function createPhaseBHarness(overrides?: {
  videoStorage?: InMemoryVideoObjectStorage;
  videoTempBucket?: string;
  geminiService?: GeminiGenerator;
  videoVoiceoverService?: VideoVoiceoverRenderer;
  maintenanceMode?: boolean;
  costBudget?: CostBudgetConfig;
  staleVideoJobTimeoutMs?: number;
}) {
  let nowMs = new Date('2026-12-26T08:00:00.000Z').getTime();
  const videoStorage =
    overrides?.videoStorage ??
    new InMemoryVideoObjectStorage(
      overrides?.videoTempBucket ?? 'toorex-video-temp-test'
    );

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
    twoFactorEncryptionKey: 'phase-b-test-2fa-encryption-key',
    appleSignInEnabled: false,
    appleServiceId: '',
    googleSignInEnabled: false,
    googleOAuthClientId: '',
    resendApiKey: '',
    emailFrom: 'Toorex <no-reply@toorex.com.au>',
    privacyPolicyUrl: 'https://toorex.com.au/privacy',
    termsOfUseUrl: 'https://toorex.com.au/terms',
    revenueCatWebhookSecret: '',
    adminTestEmails: ['admin@toorex.com.au'],
    costBudget: overrides?.costBudget ?? loadCostBudgetConfig({}),
    maintenanceMode: overrides?.maintenanceMode ?? false,
    videoTempBucket: overrides?.videoTempBucket ?? 'toorex-video-temp-test'
  };

  const bundle = createVoiceScriptApp({
    config,
    videoStorage,
    geminiService: overrides?.geminiService,
    videoVoiceoverService: overrides?.videoVoiceoverService,
    nowFn: () => new Date(nowMs),
    nowMsFn: () => nowMs,
    staleVideoJobTimeoutMs: overrides?.staleVideoJobTimeoutMs
  });

  return {
    ...bundle,
    inMemoryVideoStorage: videoStorage,
    advanceSeconds(secs: number) {
      nowMs += secs * 1000;
    }
  };
}

async function createSession(
  app: ReturnType<typeof createPhaseBHarness>['app'],
  email: string
): Promise<{ token: string; uid: string }> {
  const res = await request(app)
    .post('/api/auth/session')
    .send({ email, displayName: email.split('@')[0] });
  expect(res.status).toBe(200);
  return { token: res.body.token as string, uid: res.body.user.uid as string };
}

const FAKE_MP4_BYTES = Buffer.from([
  0x00, 0x00, 0x00, 0x18,
  0x66, 0x74, 0x79, 0x70, // ftyp
  0x69, 0x73, 0x6f, 0x6d, // isom
  0x00, 0x00, 0x02, 0x00,
  0x69, 0x73, 0x6f, 0x6d,
  0x6d, 0x70, 0x34, 0x31
]);

describe('Phase B — Direct-to-GCS upload & Asynchronous Video Jobs', () => {
  it('exposes directVideoUploadEnabled on /health and tiered videoLimits on /api/me', async () => {
    const h = createPhaseBHarness();

    const health = await request(h.app).get('/health');
    expect(health.status).toBe(200);
    expect(health.body.directVideoUploadEnabled).toBe(true);

    const freeUser = await createSession(h.app, 'free-limits@example.com');
    const freeMe = await request(h.app)
      .get('/api/me')
      .set('Authorization', `Bearer ${freeUser.token}`);
    expect(freeMe.status).toBe(200);
    expect(freeMe.body.videoLimits).toMatchObject({
      plan: 'free',
      directUploadEnabled: true,
      maxFileMb: 50,
      maxDurationSeconds: 120
    });

    await h.storage.updateUserPlan(freeUser.uid, 'pro', 'sandbox', null);
    const proMe = await request(h.app)
      .get('/api/me')
      .set('Authorization', `Bearer ${freeUser.token}`);
    expect(proMe.status).toBe(200);
    expect(proMe.body.videoLimits).toMatchObject({
      plan: 'pro',
      directUploadEnabled: true,
      maxFileMb: 250,
      maxDurationSeconds: 300
    });

    const adminUser = await createSession(h.app, 'admin@toorex.com.au');
    const adminMe = await request(h.app)
      .get('/api/me')
      .set('Authorization', `Bearer ${adminUser.token}`);
    expect(adminMe.status).toBe(200);
    expect(adminMe.body.videoLimits).toMatchObject({
      plan: 'unlimited',
      directUploadEnabled: true,
      maxFileMb: 500,
      maxDurationSeconds: 600
    });
  });

  it('validates plan size ceilings (413), MIME types (415), duration (400), and maintenance mode (503) on /api/video/uploads/init', async () => {
    const h = createPhaseBHarness();
    const freeUser = await createSession(h.app, 'free-upload@example.com');

    // Valid FREE upload (40 MB, 90s)
    const okRes = await request(h.app)
      .post('/api/video/uploads/init')
      .set('Authorization', `Bearer ${freeUser.token}`)
      .set('Origin', 'https://toorex.com.au')
      .send({
        fileName: 'vlog.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: 40 * 1024 * 1024,
        durationSeconds: 90
      });
    expect(okRes.status).toBe(200);
    expect(okRes.body.uploadMethod).toBe('PUT');
    expect(okRes.body.objectPath).toMatch(
      new RegExp(`^uploads/${freeUser.uid}/.*\\.mp4$`)
    );
    expect(okRes.body.maxFileMb).toBe(50);

    // FREE > 50 MB -> 413 FILE_TOO_LARGE
    const tooLargeFree = await request(h.app)
      .post('/api/video/uploads/init')
      .set('Authorization', `Bearer ${freeUser.token}`)
      .send({
        fileName: 'big.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: 60 * 1024 * 1024
      });
    expect(tooLargeFree.status).toBe(413);
    expect(tooLargeFree.body.error.code).toBe('FILE_TOO_LARGE');

    // Unsupported MIME -> 415 UNSUPPORTED_MEDIA_TYPE
    const badMime = await request(h.app)
      .post('/api/video/uploads/init')
      .set('Authorization', `Bearer ${freeUser.token}`)
      .send({
        fileName: 'photo.png',
        mimeType: 'image/png',
        fileSizeBytes: 1024 * 1024
      });
    expect(badMime.status).toBe(415);
    expect(badMime.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    // FREE > 120s -> 400 DURATION_EXCEEDED
    const tooLongFree = await request(h.app)
      .post('/api/video/uploads/init')
      .set('Authorization', `Bearer ${freeUser.token}`)
      .send({
        fileName: 'long.mov',
        mimeType: 'video/quicktime',
        fileSizeBytes: 20 * 1024 * 1024,
        durationSeconds: 180
      });
    expect(tooLongFree.status).toBe(400);
    expect(tooLongFree.body.error.code).toBe('DURATION_EXCEEDED');

    // Upgrade to PRO -> allows 180 MB / 240s, rejects 300 MB
    await h.storage.updateUserPlan(freeUser.uid, 'pro', 'sandbox', null);
    const proOk = await request(h.app)
      .post('/api/video/uploads/init')
      .set('Authorization', `Bearer ${freeUser.token}`)
      .send({
        fileName: 'long-pro.mov',
        mimeType: 'video/quicktime',
        fileSizeBytes: 180 * 1024 * 1024,
        durationSeconds: 240
      });
    expect(proOk.status).toBe(200);
    expect(proOk.body.maxFileMb).toBe(250);

    const proTooBig = await request(h.app)
      .post('/api/video/uploads/init')
      .set('Authorization', `Bearer ${freeUser.token}`)
      .send({
        fileName: 'huge.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: 300 * 1024 * 1024
      });
    expect(proTooBig.status).toBe(413);

    // Maintenance mode blocks init with 503 (session created prior to enabling maintenance)
    const maint = createPhaseBHarness({ maintenanceMode: false });
    const mUser = await createSession(maint.app, 'maint@example.com');
    maint.config.maintenanceMode = true;
    const maintRes = await request(maint.app)
      .post('/api/video/uploads/init')
      .set('Authorization', `Bearer ${mUser.token}`)
      .send({
        fileName: 'clip.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: 1024 * 1024
      });
    expect(maintRes.status).toBe(503);
    expect(maintRes.body.error.code).toBe('MAINTENANCE_MODE');
  });

  it('runs end-to-end async script job (queued -> processing -> completed), enforces user isolation, and is idempotent', async () => {
    const h = createPhaseBHarness();
    const userA = await createSession(h.app, 'creator-a@example.com');
    const userB = await createSession(h.app, 'creator-b@example.com');

    // Init upload
    const initRes = await request(h.app)
      .post('/api/video/uploads/init')
      .set('Authorization', `Bearer ${userA.token}`)
      .send({
        fileName: 'melbourne-walk.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: FAKE_MP4_BYTES.length,
        durationSeconds: 75
      });
    expect(initRes.status).toBe(200);
    const objectPath = initRes.body.objectPath as string;

    // Simulate direct client PUT to GCS
    h.inMemoryVideoStorage.seedObject(objectPath, FAKE_MP4_BYTES, 'video/mp4');

    // Cross-user objectPath attempt is rejected with 403
    const hijackRes = await request(h.app)
      .post('/api/video/jobs')
      .set('Authorization', `Bearer ${userB.token}`)
      .send({
        jobType: 'script',
        objectPath,
        outputLanguage: 'vi',
        writingStyle: 'storytelling'
      });
    expect(hijackRes.status).toBe(403);
    expect(hijackRes.body.error.code).toBe('FORBIDDEN');

    // Create async script job -> 202 Accepted & deducts 8 credits from 15 -> 7
    const createRes = await request(h.app)
      .post('/api/video/jobs')
      .set('Authorization', `Bearer ${userA.token}`)
      .send({
        jobType: 'script',
        objectPath,
        fileName: 'melbourne-walk.mp4',
        mimeType: 'video/mp4',
        outputLanguage: 'vi',
        writingStyle: 'storytelling',
        durationSeconds: 75
      });
    expect(createRes.status).toBe(202);
    expect(createRes.body.status).toBe('queued');
    expect(createRes.body.credits.balance).toBe(15 - CREDIT_COSTS.video_script);
    const jobId = createRes.body.jobId as string;

    // Another user cannot poll this job
    const pollOther = await request(h.app)
      .get(`/api/video/jobs/${jobId}`)
      .set('Authorization', `Bearer ${userB.token}`);
    expect(pollOther.status).toBe(403);

    // Trigger worker execution
    const processRes = await request(h.app)
      .post(`/api/video/jobs/${jobId}/process`)
      .set('Authorization', `Bearer ${userA.token}`);
    expect(processRes.status).toBe(200);
    expect(processRes.body.status).toBe('completed');
    expect(processRes.body.alreadyHandled).toBe(false);
    expect(processRes.body.job.resultScript).toBeTruthy();
    expect(processRes.body.job.resultScript.inputType).toBe('video');
    expect(processRes.body.job.resultScript.writingStyle).toBe('storytelling');
    expect(processRes.body.job.progressPercent).toBe(100);

    // Second process call is idempotent & does not double-charge
    const replayRes = await request(h.app)
      .post(`/api/video/jobs/${jobId}/process`)
      .set('Authorization', `Bearer ${userA.token}`);
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.alreadyHandled).toBe(true);
    expect(replayRes.body.credits.balance).toBe(15 - CREDIT_COSTS.video_script);

    // Script is persisted in history
    const historyRes = await request(h.app)
      .get('/api/history')
      .set('Authorization', `Bearer ${userA.token}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.items.length).toBe(1);
    expect(historyRes.body.items[0].id).toBe(processRes.body.job.resultScript.id);
  });

  it('runs end-to-end async voiceover job and streams dubbed MP4 from /download', async () => {
    const h = createPhaseBHarness();
    const user = await createSession(h.app, 'pro-dub@example.com');
    await h.storage.updateUserPlan(user.uid, 'pro', 'sandbox', null);
    const userRecord = (await h.storage.getUser(user.uid))!;
    await h.creditService.grantOnPlanUpgrade(userRecord, 'pro');

    const initRes = await request(h.app)
      .post('/api/video/uploads/init')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        fileName: 'review.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: FAKE_MP4_BYTES.length,
        durationSeconds: 30
      });
    const objectPath = initRes.body.objectPath as string;
    h.inMemoryVideoStorage.seedObject(objectPath, FAKE_MP4_BYTES, 'video/mp4');

    const createRes = await request(h.app)
      .post('/api/video/jobs')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        jobType: 'voiceover',
        objectPath,
        outputLanguage: 'vi',
        text: 'Xin chào, đây là bản lồng tiếng tự động cho video dài trên Toorex.',
        voiceGender: 'male',
        voiceTier: 'pro',
        voiceRegion: 'south',
        durationSeconds: 30
      });
    expect(createRes.status).toBe(202);
    const jobId = createRes.body.jobId as string;

    // Before processing -> 409 JOB_NOT_READY
    const earlyDownload = await request(h.app)
      .get(`/api/video/jobs/${jobId}/download`)
      .set('Authorization', `Bearer ${user.token}`);
    expect(earlyDownload.status).toBe(409);
    expect(earlyDownload.body.error.code).toBe('JOB_NOT_READY');

    // Process job
    const procRes = await request(h.app)
      .post(`/api/video/jobs/${jobId}/process`)
      .set('Authorization', `Bearer ${user.token}`);
    expect(procRes.status).toBe(200);
    expect(procRes.body.status).toBe('completed');
    expect(procRes.body.job.outputObjectPath).toBe(
      `outputs/${user.uid}/${jobId}.mp4`
    );

    // Download streams valid MP4 bytes
    const downloadRes = await request(h.app)
      .get(`/api/video/jobs/${jobId}/download`)
      .set('Authorization', `Bearer ${user.token}`);
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers['content-type']).toContain('video/mp4');
    expect(Buffer.from(downloadRes.body).subarray(4, 8).toString('ascii')).toBe(
      'ftyp'
    );
  });

  it('enforces 402 INSUFFICIENT_CREDITS, PRO COST_CAP_EXCEEDED, and auto-refunds credits (refund_ai_error) on worker failure', async () => {
    // 1. Auto-refund on AI failure
    const failingGemini: GeminiGenerator = {
      generateFromAudio: async () => {
        throw new Error('fail');
      },
      generateFromText: async () => {
        throw new Error('fail');
      },
      generateFromImage: async () => {
        throw new Error('fail');
      },
      generateFromVideo: async () => {
        throw new Error('Simulated Vertex AI outage');
      }
    };
    const h = createPhaseBHarness({ geminiService: failingGemini });
    const user = await createSession(h.app, 'refund-check@example.com');

    const initRes = await request(h.app)
      .post('/api/video/uploads/init')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        fileName: 'clip.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: FAKE_MP4_BYTES.length,
        durationSeconds: 45
      });
    const objectPath = initRes.body.objectPath as string;
    h.inMemoryVideoStorage.seedObject(objectPath, FAKE_MP4_BYTES, 'video/mp4');

    const createRes = await request(h.app)
      .post('/api/video/jobs')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        jobType: 'script',
        objectPath,
        outputLanguage: 'en',
        durationSeconds: 45
      });
    expect(createRes.status).toBe(202);
    expect(createRes.body.credits.balance).toBe(15 - CREDIT_COSTS.video_script);

    const procRes = await request(h.app)
      .post(`/api/video/jobs/${createRes.body.jobId}/process`)
      .set('Authorization', `Bearer ${user.token}`);
    expect(procRes.status).toBe(200);
    expect(procRes.body.status).toBe('failed');
    expect(procRes.body.job.creditRefunded).toBe(true);
    expect(procRes.body.credits.balance).toBe(15); // Full refund!

    const ledgerRes = await request(h.app)
      .get('/api/credits/ledger')
      .set('Authorization', `Bearer ${user.token}`);
    expect(ledgerRes.status).toBe(200);
    expect(
      ledgerRes.body.items.some(
        (entry: { reason: string; delta: number }) =>
          entry.reason === 'refund_ai_error' &&
          entry.delta === CREDIT_COSTS.video_script
      )
    ).toBe(true);

    // 2. Insufficient credits -> 402
    await h.creditService.adminAdjustCredits({
      targetUser: (await h.storage.getUser(user.uid))!,
      mode: 'set',
      amount: 3,
      adminEmail: 'admin@toorex.com.au'
    });
    h.advanceSeconds(65);
    const lowBalRes = await request(h.app)
      .post('/api/video/jobs')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        jobType: 'script',
        objectPath,
        outputLanguage: 'vi',
        durationSeconds: 45
      });
    expect(lowBalRes.status).toBe(402);
    expect(lowBalRes.body.error.code).toBe('INSUFFICIENT_CREDITS');

    // 3. PRO Hard Cost Cap -> 402 COST_CAP_EXCEEDED
    const cappedHarness = createPhaseBHarness({
      costBudget: {
        proSubscriptionPriceAud: 9.99,
        proHardCostCapRatio: 0.35,
        audToUsdRate: 0.65,
        proHardCostCapAud: 0.02,
        proHardCostCapUsd: 0.01 // Tiny cap below video_script cost
      }
    });
    const proUser = await createSession(
      cappedHarness.app,
      'pro-capped@example.com'
    );
    await cappedHarness.storage.updateUserPlan(
      proUser.uid,
      'pro',
      'sandbox',
      null
    );
    await cappedHarness.creditService.grantOnPlanUpgrade(
      (await cappedHarness.storage.getUser(proUser.uid))!,
      'pro'
    );
    const capInit = await request(cappedHarness.app)
      .post('/api/video/uploads/init')
      .set('Authorization', `Bearer ${proUser.token}`)
      .send({
        fileName: 'cap.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: FAKE_MP4_BYTES.length,
        durationSeconds: 60
      });
    cappedHarness.inMemoryVideoStorage.seedObject(
      capInit.body.objectPath,
      FAKE_MP4_BYTES,
      'video/mp4'
    );
    const capRes = await request(cappedHarness.app)
      .post('/api/video/jobs')
      .set('Authorization', `Bearer ${proUser.token}`)
      .send({
        jobType: 'script',
        objectPath: capInit.body.objectPath,
        outputLanguage: 'vi',
        durationSeconds: 60
      });
    expect(capRes.status).toBe(402);
    expect(capRes.body.error.code).toBe('COST_CAP_EXCEEDED');
  });

  it('recovers stale stuck processing jobs via watchdog -> failed (JOB_TIMEOUT) with single atomic credit refund', async () => {
    const h = createPhaseBHarness({ staleVideoJobTimeoutMs: 60_000 });
    const user = await createSession(h.app, 'stale-watchdog@example.com');

    const initRes = await request(h.app)
      .post('/api/video/uploads/init')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        fileName: 'long-4min.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: FAKE_MP4_BYTES.length,
        durationSeconds: 110
      });
    const objectPath = initRes.body.objectPath as string;
    h.inMemoryVideoStorage.seedObject(objectPath, FAKE_MP4_BYTES, 'video/mp4');

    const createRes = await request(h.app)
      .post('/api/video/jobs')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        jobType: 'voiceover',
        objectPath,
        outputLanguage: 'vi',
        text: 'Lời thoại mẫu cho video dài bị gián đoạn giữa chừng.',
        voiceGender: 'female',
        voiceTier: 'standard'
      });
    expect(createRes.status).toBe(202);
    expect(createRes.body.credits.balance).toBe(15 - CREDIT_COSTS.dubbed_video);
    const jobId = createRes.body.jobId as string;

    // Simulate a worker crashing mid-ffmpeg while stuck at 60%
    await h.storage.updateVideoJob(jobId, {
      status: 'processing',
      stage: 'merging_video',
      progressPercent: 60,
      startedAt: '2026-12-26T08:00:00.000Z',
      updatedAt: '2026-12-26T08:00:00.000Z'
    });

    // Advance clock past staleVideoJobTimeoutMs (75s > 60s)
    h.advanceSeconds(75);

    const poll1 = await request(h.app)
      .get(`/api/video/jobs/${jobId}`)
      .set('Authorization', `Bearer ${user.token}`);
    expect(poll1.status).toBe(200);
    expect(poll1.headers['cache-control']).toBe('no-store');
    expect(poll1.body.job.status).toBe('failed');
    expect(poll1.body.job.errorCode).toBe('JOB_TIMEOUT');
    expect(poll1.body.job.creditRefunded).toBe(true);
    expect(poll1.body.credits.balance).toBe(15); // Restored!

    // Polling again MUST NOT double-refund credits
    const poll2 = await request(h.app)
      .get(`/api/video/jobs/${jobId}`)
      .set('Authorization', `Bearer ${user.token}`);
    expect(poll2.status).toBe(200);
    expect(poll2.body.credits.balance).toBe(15);
  });

  it('handles ffmpeg timeout during voiceover cleanly (-> failed + JOB_TIMEOUT + refund) and streams completed /download chunked without Content-Length', async () => {
    const timingOutRenderer: VideoVoiceoverRenderer = {
      renderVideoWithVoiceover: async () => {
        throw new Error('ffmpeg (reencode) timed out after 480s');
      },
      renderVideoWithVoiceoverFromFile: async () => {
        throw new Error('ffmpeg (reencode) timed out after 480s');
      }
    };

    const h = createPhaseBHarness({ videoVoiceoverService: timingOutRenderer });
    const user = await createSession(h.app, 'ffmpeg-timeout@example.com');
    const initRes = await request(h.app)
      .post('/api/video/uploads/init')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        fileName: 'clip.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: FAKE_MP4_BYTES.length,
        durationSeconds: 90
      });
    const objectPath = initRes.body.objectPath as string;
    h.inMemoryVideoStorage.seedObject(objectPath, FAKE_MP4_BYTES, 'video/mp4');

    const createRes = await request(h.app)
      .post('/api/video/jobs')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        jobType: 'voiceover',
        objectPath,
        outputLanguage: 'vi',
        text: 'Thử nghiệm timeout ffmpeg trên video dài.',
        voiceGender: 'female',
        voiceTier: 'standard'
      });
    expect(createRes.status).toBe(202);
    expect(createRes.body.credits.balance).toBe(15 - CREDIT_COSTS.dubbed_video);

    const procRes = await request(h.app)
      .post(`/api/video/jobs/${createRes.body.jobId}/process`)
      .set('Authorization', `Bearer ${user.token}`);
    expect(procRes.status).toBe(200);
    expect(procRes.body.status).toBe('failed');
    expect(procRes.body.job.errorCode).toBe('JOB_TIMEOUT');
    expect(procRes.body.job.creditRefunded).toBe(true);
    expect(procRes.body.credits.balance).toBe(15);

    // Verify chunked streaming download (omits Content-Length to bypass Cloud Run 32 MiB cap)
    const okHarness = createPhaseBHarness();
    const okUser = await createSession(okHarness.app, 'chunked-dl@example.com');
    const okInit = await request(okHarness.app)
      .post('/api/video/uploads/init')
      .set('Authorization', `Bearer ${okUser.token}`)
      .send({
        fileName: 'big.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: FAKE_MP4_BYTES.length
      });
    okHarness.inMemoryVideoStorage.seedObject(
      okInit.body.objectPath,
      FAKE_MP4_BYTES,
      'video/mp4'
    );
    const okCreate = await request(okHarness.app)
      .post('/api/video/jobs')
      .set('Authorization', `Bearer ${okUser.token}`)
      .send({
        jobType: 'voiceover',
        objectPath: okInit.body.objectPath,
        outputLanguage: 'vi',
        text: 'Kiểm tra header chunked streaming.',
        voiceGender: 'female',
        voiceTier: 'standard'
      });
    await request(okHarness.app)
      .post(`/api/video/jobs/${okCreate.body.jobId}/process`)
      .set('Authorization', `Bearer ${okUser.token}`);

    const dl = await request(okHarness.app)
      .get(`/api/video/jobs/${okCreate.body.jobId}/download`)
      .set('Authorization', `Bearer ${okUser.token}`);
    expect(dl.status).toBe(200);
    expect(dl.headers['content-length']).toBeUndefined();
    expect(Number(dl.headers['x-output-size-bytes'])).toBeGreaterThan(0);
    expect(dl.headers['x-video-encode-mode']).toBe('stream_copy');
  });

  it('splits long 4-5 minute Vietnamese scripts into safe TTS UTF-8 chunks and detects H.264 stream-copy eligibility', () => {
    const longVietnameseScript = Array.from(
      { length: 45 },
      (_, idx) =>
        `Đoạn ${idx + 1}: Hôm nay chúng ta cùng khám phá hành trình dài tại Melbourne với những góc quay tự nhiên và câu chuyện đầy cảm hứng.`
    ).join('\n\n');

    expect(Buffer.byteLength(longVietnameseScript, 'utf8')).toBeGreaterThan(5000);
    const chunks = splitTextIntoTtsChunks(longVietnameseScript, 2400);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const chunk of chunks) {
      expect(Buffer.byteLength(chunk, 'utf8')).toBeLessThanOrEqual(2400);
    }
    expect(chunks.join(' ')).toContain('Đoạn 45:');

    const h264Stderr =
      'Duration: 00:04:30.50, start: 0.000000\nStream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709), 1920x1080, 1450 kb/s, 30 fps';
    const h264Info = parseFfmpegStreamInfo(h264Stderr);
    expect(h264Info.videoCodec).toBe('h264');
    expect(h264Info.pixFmt).toBe('yuv420p');
    expect(Math.round(h264Info.durationSeconds ?? 0)).toBe(271);
    expect(canUseFastH264StreamCopy('video/mp4', h264Info)).toBe(true);
    expect(canUseFastH264StreamCopy('video/webm', h264Info)).toBe(false);

    const hevcStderr =
      'Duration: 00:02:10.00\nStream #0:0: Video: hevc (Main 10), yuv420p10le, 1920x1080';
    const hevcInfo = parseFfmpegStreamInfo(hevcStderr);
    expect(hevcInfo.videoCodec).toBe('hevc');
    expect(canUseFastH264StreamCopy('video/quicktime', hevcInfo)).toBe(false);
  });
});
