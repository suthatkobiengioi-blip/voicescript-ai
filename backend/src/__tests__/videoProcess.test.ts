import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createVoiceScriptApp } from '../app';
import { loadConfig, MAX_VIDEO_FILE_BYTES } from '../config/env';
import {
  buildContentSystemPrompt,
  detectEngagementBait
} from '../services/geminiService';

function createVideoHarness() {
  let currentMs = new Date('2026-12-25T07:00:00.000Z').getTime();

  const config = loadConfig({
    NODE_ENV: 'test',
    GOOGLE_CLOUD_PROJECT: 'project-06e7aa23-67ed-4e16-802',
    AI_MODE: 'mock',
    STORAGE_MODE: 'memory',
    AUTH_MODE: 'local',
    ADMIN_TEST_EMAILS: 'admin-video@example.com'
  });

  const bundle = createVoiceScriptApp({
    config,
    nowFn: () => new Date(currentMs),
    nowMsFn: () => currentMs
  });

  return {
    ...bundle,
    advanceSeconds: (sec: number) => {
      currentMs += sec * 1000;
    }
  };
}

describe('POST /api/video/process — Video Upload & Multimodal Script Generation', () => {
  it('processes an uploaded MP4 video, saves inputType="video", and complies with Meta policies', async () => {
    const { app } = createVideoHarness();
    const authRes = await request(app)
      .post('/api/auth/session')
      .send({ email: 'video-creator@example.com' });
    expect(authRes.status).toBe(200);
    const token = authRes.body.token as string;

    const fakeMp4 = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
      0x00, 0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31
    ]);

    const res = await request(app)
      .post('/api/video/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('writingStyle', 'storytelling')
      .field('durationSeconds', '42')
      .attach('video', fakeMp4, {
        filename: 'demo-clip.mp4',
        contentType: 'video/mp4'
      });

    expect(res.status).toBe(200);
    expect(res.body.script.inputType).toBe('video');
    expect(res.body.script.outputLanguage).toBe('vi');
    expect(res.body.script.writingStyle).toBe('storytelling');
    expect(res.body.script.durationSeconds).toBe(42);
    expect(detectEngagementBait(res.body.script.videoScript60s)).toEqual([]);
    expect(detectEngagementBait(res.body.script.socialPost)).toEqual([]);
    expect(res.body.quota.used).toBe(1);

    const historyRes = await request(app)
      .get('/api/history')
      .set('Authorization', `Bearer ${token}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.items[0].inputType).toBe('video');
  });

  it('returns HTTP 400 when no video file is attached', async () => {
    const { app } = createVideoHarness();
    const authRes = await request(app)
      .post('/api/auth/session')
      .send({ email: 'missing-video@example.com' });
    const token = authRes.body.token as string;

    const res = await request(app)
      .post('/api/video/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'en');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_INPUT');
  });

  it('returns HTTP 415 when an unsupported file MIME type is uploaded', async () => {
    const { app } = createVideoHarness();
    const authRes = await request(app)
      .post('/api/auth/session')
      .send({ email: 'bad-mime@example.com' });
    const token = authRes.body.token as string;

    const res = await request(app)
      .post('/api/video/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'en')
      .attach('video', Buffer.from('%PDF-1.4 sample'), {
        filename: 'document.pdf',
        contentType: 'application/pdf'
      });

    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('returns HTTP 413 when uploaded video exceeds the 25 MB limit', async () => {
    const { app } = createVideoHarness();
    const authRes = await request(app)
      .post('/api/auth/session')
      .send({ email: 'oversized-video@example.com' });
    const token = authRes.body.token as string;

    const oversized = Buffer.alloc(MAX_VIDEO_FILE_BYTES + 1024, 0x01);
    const res = await request(app)
      .post('/api/video/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .attach('video', oversized, {
        filename: 'huge.mp4',
        contentType: 'video/mp4'
      });

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('FILE_TOO_LARGE');
  });

  it('returns HTTP 400 DURATION_EXCEEDED when Free user uploads a video longer than 120s', async () => {
    const { app } = createVideoHarness();
    const authRes = await request(app)
      .post('/api/auth/session')
      .send({ email: 'long-video-free@example.com' });
    const token = authRes.body.token as string;

    const res = await request(app)
      .post('/api/video/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('durationSeconds', '185')
      .attach('video', Buffer.from('00000018ftypisom'), {
        filename: 'long-clip.mov',
        contentType: 'video/quicktime'
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('DURATION_EXCEEDED');
  });

  it('builds Meta-compliant video prompts for both VI and EN', () => {
    const viPrompt = buildContentSystemPrompt('vi', 'video', 'professional');
    const enPrompt = buildContentSystemPrompt('en', 'video', 'natural');

    expect(viPrompt).toContain('uploaded video');
    expect(viPrompt).toContain('STRICTLY FORBIDDEN');
    expect(enPrompt).toContain('uploaded video');
    expect(enPrompt).toContain('TWO distinct short paragraphs');
  });
});

describe('POST /api/video/render-with-voiceover — Dubbed MP4 Voiceover Merging', () => {
  const sampleMp4 = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
    0x00, 0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31
  ]);

  it('synthesizes TTS audio, merges with source MP4, returns video/mp4, and reuses TTS cache', async () => {
    const { app } = createVideoHarness();
    const authRes = await request(app)
      .post('/api/auth/session')
      .send({ email: 'dub-creator@example.com' });
    const token = authRes.body.token as string;

    const firstRes = await request(app)
      .post('/api/video/render-with-voiceover')
      .set('Authorization', `Bearer ${token}`)
      .field('text', 'Xin chào, đây là kịch bản lồng tiếng tự động bằng AI.')
      .field('language', 'vi')
      .field('voiceGender', 'female')
      .attach('video', sampleMp4, {
        filename: 'source.mp4',
        contentType: 'video/mp4'
      });

    expect(firstRes.status).toBe(200);
    expect(firstRes.headers['content-type']).toContain('video/mp4');
    expect(firstRes.headers['x-tts-cache']).toBe('MISS');
    expect(Buffer.isBuffer(firstRes.body)).toBe(true);
    expect(firstRes.body.subarray(4, 8).toString('ascii')).toBe('ftyp');

    const secondRes = await request(app)
      .post('/api/video/render-with-voiceover')
      .set('Authorization', `Bearer ${token}`)
      .field('text', 'Xin chào, đây là kịch bản lồng tiếng tự động bằng AI.')
      .field('language', 'vi')
      .field('voiceGender', 'female')
      .attach('video', sampleMp4, {
        filename: 'source.mp4',
        contentType: 'video/mp4'
      });

    expect(secondRes.status).toBe(200);
    expect(secondRes.headers['x-tts-cache']).toBe('HIT');
  });

  it('resolves script text automatically when scriptId is provided', async () => {
    const { app } = createVideoHarness();
    const authRes = await request(app)
      .post('/api/auth/session')
      .send({ email: 'dub-scriptid@example.com' });
    const token = authRes.body.token as string;

    const createdRes = await request(app)
      .post('/api/video/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'en')
      .field('durationSeconds', '15')
      .attach('video', sampleMp4, {
        filename: 'clip.mp4',
        contentType: 'video/mp4'
      });
    expect(createdRes.status).toBe(200);
    const scriptId = createdRes.body.script.id as string;

    const dubRes = await request(app)
      .post('/api/video/render-with-voiceover')
      .set('Authorization', `Bearer ${token}`)
      .field('scriptId', scriptId)
      .attach('video', sampleMp4, {
        filename: 'clip.mp4',
        contentType: 'video/mp4'
      });

    expect(dubRes.status).toBe(200);
    expect(dubRes.headers['content-type']).toContain('video/mp4');
  });

  it('enforces HTTP 403 PRO_REQUIRED when a Free user requests a Pro voice', async () => {
    const { app } = createVideoHarness();
    const authRes = await request(app)
      .post('/api/auth/session')
      .send({ email: 'free-dub@example.com' });
    const token = authRes.body.token as string;

    const res = await request(app)
      .post('/api/video/render-with-voiceover')
      .set('Authorization', `Bearer ${token}`)
      .field('text', 'Thử giọng đọc cao cấp trên tài khoản miễn phí.')
      .field('language', 'vi')
      .field('voiceTier', 'pro')
      .field('voiceRegion', 'south')
      .attach('video', sampleMp4, {
        filename: 'source.mp4',
        contentType: 'video/mp4'
      });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PRO_REQUIRED');
  });

  it('rejects missing video (400), unsupported format (415), and oversized video (413)', async () => {
    const { app } = createVideoHarness();
    const authRes = await request(app)
      .post('/api/auth/session')
      .send({ email: 'validate-dub@example.com' });
    const token = authRes.body.token as string;

    const missingRes = await request(app)
      .post('/api/video/render-with-voiceover')
      .set('Authorization', `Bearer ${token}`)
      .field('text', 'Hello world');
    expect(missingRes.status).toBe(400);

    const badMimeRes = await request(app)
      .post('/api/video/render-with-voiceover')
      .set('Authorization', `Bearer ${token}`)
      .field('text', 'Hello world')
      .attach('video', Buffer.from('not a video'), {
        filename: 'notes.txt',
        contentType: 'text/plain'
      });
    expect(badMimeRes.status).toBe(415);
    expect(badMimeRes.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    const tooLargeRes = await request(app)
      .post('/api/video/render-with-voiceover')
      .set('Authorization', `Bearer ${token}`)
      .field('text', 'Hello world')
      .attach('video', Buffer.alloc(MAX_VIDEO_FILE_BYTES + 512, 0x01), {
        filename: 'huge.mp4',
        contentType: 'video/mp4'
      });
    expect(tooLargeRes.status).toBe(413);
    expect(tooLargeRes.body.error.code).toBe('FILE_TOO_LARGE');
  });
});
