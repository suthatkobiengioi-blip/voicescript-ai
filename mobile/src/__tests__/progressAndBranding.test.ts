import { describe, expect, it } from 'vitest';
import { STRINGS } from '../i18n/strings';
import {
  advanceProcessingProgress,
  computeUploadProgressPercent,
  PROCESSING_PROGRESS_CAP,
  UPLOAD_PROGRESS_END,
  UPLOAD_PROGRESS_START
} from '../services/progressHelpers';

function collectAllStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value);
  } else if (typeof value === 'function') {
    out.push(String((value as (n: number) => string)(5)));
  } else if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      collectAllStrings(child, out);
    }
  }
  return out;
}

describe('Progress helpers & white-label UI strings', () => {
  it('hides Gemini, Vertex AI, and legacy VoiceScript branding from all user-facing strings', () => {
    const allTexts = [
      ...collectAllStrings(STRINGS.vi),
      ...collectAllStrings(STRINGS.en)
    ];

    expect(allTexts.length).toBeGreaterThan(40);
    for (const text of allTexts) {
      expect(text).not.toMatch(/gemini|vertex\s*ai/i);
      expect(text).not.toMatch(/voicescript/i);
    }

    expect(STRINGS.vi.appTitle).toBe('Toorex');
    expect(STRINGS.en.appTitle).toBe('Toorex');
    expect(STRINGS.vi.home.processingTitle).toBe('Đang tạo nội dung...');
    expect(STRINGS.en.home.processingTitle).toBe('Creating your content...');
  });

  it('maps real XHR upload bytes smoothly into the 5%–35% range', () => {
    expect(computeUploadProgressPercent(0, 1000)).toBe(UPLOAD_PROGRESS_START);
    expect(computeUploadProgressPercent(500, 1000)).toBe(20);
    expect(computeUploadProgressPercent(1000, 1000)).toBe(UPLOAD_PROGRESS_END);
    expect(computeUploadProgressPercent(1500, 1000)).toBe(UPLOAD_PROGRESS_END);
    expect(computeUploadProgressPercent(0, 0)).toBe(UPLOAD_PROGRESS_START);
  });

  it('advances processing progress smoothly and caps at 95% until HTTP 200', () => {
    let progress = UPLOAD_PROGRESS_START;
    for (let tick = 1; tick <= 80; tick += 1) {
      const next = advanceProcessingProgress(progress, tick);
      expect(next).toBeGreaterThanOrEqual(progress);
      expect(next).toBeLessThanOrEqual(PROCESSING_PROGRESS_CAP);
      progress = next;
    }
    expect(progress).toBe(PROCESSING_PROGRESS_CAP);
  });
});
