import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createVoiceScriptApp } from '../app';
import { loadConfig } from '../config/env';
import {
  buildContentSystemPrompt,
  detectEngagementBait
} from '../services/geminiService';
import { resolveFfmpegBinaryPath } from '../services/ttsVideoService';
import {
  adjustScriptLengthDeterministically,
  calculateVideoWordBudget,
  countSpokenScriptWords,
  evaluateWordCountDeviation,
  parseFfprobeDuration,
  probeVideoDuration,
  stripStageDirectionsFromScript
} from '../services/videoDurationService';

const execFileAsync = promisify(execFile);

async function createRealTestMp4Buffer(durationSeconds: number): Promise<Buffer> {
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'toorex-test-mp4-'));
  const outPath = path.join(tempDir, 'sample.mp4');
  try {
    await execFileAsync(
      resolveFfmpegBinaryPath(),
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        `color=c=0x2563EB:s=160x160:d=${durationSeconds}`,
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=44100:cl=mono',
        '-t',
        String(durationSeconds),
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        outPath
      ],
      { timeout: 20_000 }
    );
    return await fsp.readFile(outPath);
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

describe('videoDurationService — ffprobe parsing, word count budget & ±20% calibration', () => {
  it('parses ffprobe JSON, plain float stdout, and ffmpeg stderr duration formats accurately', () => {
    expect(
      parseFfprobeDuration(
        JSON.stringify({ format: { duration: '42.567000' } })
      )
    ).toBe(42.57);

    expect(
      parseFfprobeDuration(
        JSON.stringify({
          format: { duration: 'N/A' },
          streams: [{ duration: '18.2' }, { duration: '19.75' }]
        })
      )
    ).toBe(19.75);

    expect(parseFfprobeDuration('125.4\n')).toBe(125.4);

    expect(
      parseFfprobeDuration(
        'Input #0, mov,mp4,m4a:\n  Duration: 00:01:25.40, start: 0.000000, bitrate: 812 kb/s'
      )
    ).toBe(85.4);

    expect(parseFfprobeDuration('')).toBeNull();
    expect(parseFfprobeDuration('N/A')).toBeNull();
    expect(parseFfprobeDuration('0')).toBeNull();
    expect(parseFfprobeDuration('-5')).toBeNull();
  });

  it('probes real MP4 duration via ffprobe and via bundled ffmpeg fallback', async () => {
    const mp4Buf = await createRealTestMp4Buffer(3);

    const viaPrimary = await probeVideoDuration(mp4Buf, 'video/mp4');
    expect(viaPrimary).not.toBeNull();
    expect(Math.round(viaPrimary!)).toBe(3);

    const viaFfmpegFallback = await probeVideoDuration(mp4Buf, 'video/mp4', {
      ffprobePath: '/nonexistent/ffprobe-binary'
    });
    expect(viaFfmpegFallback).not.toBeNull();
    expect(Math.round(viaFfmpegFallback!)).toBe(3);
  });

  it('calculates target word counts with 5–10% TTS pause buffer for VI (~2.4 w/s) and EN (~2.3 w/s)', () => {
    const vi60 = calculateVideoWordBudget(60, 'vi');
    expect(vi60.baseWordsPerSecond).toBe(2.4);
    expect(vi60.targetWordCount).toBe(132); // 60 * 2.4 * 0.92 = 132.48
    expect(vi60.minWordCount).toBe(Math.round(132 * 0.8));
    expect(vi60.maxWordCount).toBe(Math.round(132 * 1.2));

    const en60 = calculateVideoWordBudget(60, 'en');
    expect(en60.baseWordsPerSecond).toBe(2.3);
    expect(en60.targetWordCount).toBe(127); // 60 * 2.3 * 0.92 = 126.96
    expect(en60.minWordCount).toBe(Math.round(127 * 0.8));
    expect(en60.maxWordCount).toBe(Math.round(127 * 1.2));

    // Short 15s clip produces proportional section timestamps
    const vi15 = calculateVideoWordBudget(15, 'vi');
    expect(vi15.durationSeconds).toBe(15);
    expect(vi15.hookEndSecond).toBeLessThan(vi15.closingStartSecond);
    expect(vi15.closingStartSecond).toBeLessThan(15);
  });

  it('strips inline stage directions while counting only spoken TTS words', () => {
    const raw = [
      '[HOOK 0–3s] (cười nhẹ) Khoảnh khắc này sẽ khiến bạn suy nghĩ lại (nhạc nổi lên).',
      '',
      '[NỘI DUNG CHÍNH 4–24s] *nhấn giọng* Mọi chi tiết trong khung hình [cận cảnh] đều kể một câu chuyện rõ ràng.',
      '',
      '[KẾT MỞ 25–30s] (ngừng 2 giây) Sự giản dị luôn ở lại lâu nhất.'
    ].join('\n');

    const cleaned = stripStageDirectionsFromScript(raw);
    expect(cleaned).toContain('[HOOK 0–3s]');
    expect(cleaned).toContain('[NỘI DUNG CHÍNH 4–24s]');
    expect(cleaned).toContain('[KẾT MỞ 25–30s]');
    expect(cleaned).not.toContain('(cười nhẹ)');
    expect(cleaned).not.toContain('(nhạc nổi lên)');
    expect(cleaned).not.toContain('*nhấn giọng*');
    expect(cleaned).not.toContain('[cận cảnh]');
    expect(cleaned).not.toContain('(ngừng 2 giây)');

    const words = countSpokenScriptWords(cleaned);
    expect(words).toBeGreaterThan(20);
    expect(words).toBeLessThan(35);
  });

  it('detects ±20% length deviation and adjusts scripts deterministically without engagement bait', () => {
    const budget15 = calculateVideoWordBudget(15, 'vi'); // target ~33 words (26–40)

    const tooLongScript = [
      '[HOOK 0–3s] Đôi khi ý tưởng đắt giá nhất lại xuất hiện ngay khi bạn quan sát kỹ những điều nhỏ bé xung quanh mỗi ngày.',
      '',
      '[NỘI DUNG CHÍNH 4–12s] Nhiều người làm nội dung bị kẹt ở trang giấy trắng vì cố gắng viết thật hoàn hảo ngay từ đầu. Thay vào đó hãy bám sát từng khung hình thực tế để kể câu chuyện mạch lạc. Khi chia thành ba điểm rõ ràng gồm vấn đề, góc nhìn và ví dụ đời thường thì thông điệp trở nên gần gũi và thuyết phục hơn rất nhiều trong từng giây phát sóng.',
      '',
      '[KẾT MỞ 13–15s] Sự chân thật và đều đặn mỗi ngày luôn tạo ra sức lan tỏa bền bỉ.'
    ].join('\n');

    expect(
      evaluateWordCountDeviation(countSpokenScriptWords(tooLongScript), budget15)
        .status
    ).toBe('too_long');

    const trimmed = adjustScriptLengthDeterministically(tooLongScript, budget15);
    const trimmedWords = countSpokenScriptWords(trimmed);
    expect(trimmedWords).toBeGreaterThanOrEqual(budget15.minWordCount);
    expect(trimmedWords).toBeLessThanOrEqual(budget15.maxWordCount);
    expect(detectEngagementBait(trimmed)).toEqual([]);

    const budget45 = calculateVideoWordBudget(45, 'en'); // target ~95 words (76–114)
    const tooShortScript = [
      '[HOOK 0–5s] Good stories start small.',
      '',
      '[MAIN BODY 6–36s] Watch how one clear scene explains the idea.',
      '',
      '[SOFT CLOSING 37–45s] Clarity always stays.'
    ].join('\n');

    expect(
      evaluateWordCountDeviation(countSpokenScriptWords(tooShortScript), budget45)
        .status
    ).toBe('too_short');

    const expanded = adjustScriptLengthDeterministically(
      tooShortScript,
      budget45
    );
    const expandedWords = countSpokenScriptWords(expanded);
    expect(expandedWords).toBeGreaterThanOrEqual(budget45.minWordCount);
    expect(expandedWords).toBeLessThanOrEqual(budget45.maxWordCount);
    expect(detectEngagementBait(expanded)).toEqual([]);
  });

  it('injects exact video duration, min-max word range, and clean TTS rules into video prompts', () => {
    const viPrompt = buildContentSystemPrompt('vi', 'video', 'natural', 45);
    expect(viPrompt).toContain('45 giây');
    expect(viPrompt).toContain('00:45');
    expect(viPrompt).toContain('chỉ dẫn sân khấu');
    expect(viPrompt).toContain('2.4 từ/giây');

    const enPrompt = buildContentSystemPrompt('en', 'video', 'professional', 90);
    expect(enPrompt).toContain('90 seconds');
    expect(enPrompt).toContain('01:30');
    expect(enPrompt).toContain('stage directions');
    expect(enPrompt).toContain('2.3 words/sec');
  });

  it('probes real uploaded MP4 duration on POST /api/video/process and persists videoDurationSeconds & wordCount', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      GOOGLE_CLOUD_PROJECT: 'project-06e7aa23-67ed-4e16-802',
      AI_MODE: 'mock',
      STORAGE_MODE: 'memory',
      AUTH_MODE: 'local'
    });
    const { app } = createVoiceScriptApp({ config });

    const authRes = await request(app)
      .post('/api/auth/session')
      .send({ email: 'probed-video@example.com' });
    const token = authRes.body.token as string;

    const realMp4 = await createRealTestMp4Buffer(4);

    // Do NOT send durationSeconds from client — backend must probe real 4s duration
    const res = await request(app)
      .post('/api/video/process')
      .set('Authorization', `Bearer ${token}`)
      .field('outputLanguage', 'vi')
      .field('writingStyle', 'natural')
      .attach('video', realMp4, {
        filename: 'real-4s.mp4',
        contentType: 'video/mp4'
      });

    expect(res.status).toBe(200);
    expect(res.body.videoDurationSeconds).toBe(4);
    expect(res.body.script.videoDurationSeconds).toBe(4);
    expect(res.body.script.durationSeconds).toBe(4);
    expect(typeof res.body.wordCount).toBe('number');
    expect(res.body.wordCount).toBeGreaterThan(0);
    expect(res.body.script.wordCount).toBe(res.body.wordCount);

    const budget4 = calculateVideoWordBudget(4, 'vi');
    expect(res.body.wordCount).toBeGreaterThanOrEqual(budget4.minWordCount);
    expect(res.body.wordCount).toBeLessThanOrEqual(budget4.maxWordCount);

    const historyRes = await request(app)
      .get('/api/history')
      .set('Authorization', `Bearer ${token}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.items[0].videoDurationSeconds).toBe(4);
    expect(historyRes.body.items[0].wordCount).toBe(res.body.wordCount);
  });
});
