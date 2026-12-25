import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HISTORY_FILTERS,
  filterHistoryItems
} from '../services/historySearch';
import {
  formatVideoFileSize,
  MAX_VIDEO_UPLOAD_BYTES,
  normalizeVideoDurationSeconds,
  resolveVideoDisplayName,
  resolveVideoMimeType,
  validateSelectedVideo
} from '../services/videoUploadHelpers';
import { GeneratedScriptItem } from '../types/models';

describe('Video upload helpers & History video filtering', () => {
  it('normalizes millisecond durations from expo-image-picker to whole seconds', () => {
    expect(normalizeVideoDurationSeconds(42400)).toBe(42);
    expect(normalizeVideoDurationSeconds(300)).toBe(1);
    expect(normalizeVideoDurationSeconds(0)).toBe(0);
    expect(normalizeVideoDurationSeconds(null)).toBe(0);
  });

  it('formats video byte sizes cleanly in KB and MB', () => {
    expect(formatVideoFileSize(12.4 * 1024 * 1024)).toBe('12.4 MB');
    expect(formatVideoFileSize(850 * 1024)).toBe('850 KB');
    expect(formatVideoFileSize(0)).toBeNull();
    expect(formatVideoFileSize(undefined)).toBeNull();
  });

  it('resolves display filenames and MIME types for MP4, MOV, M4V, and WebM', () => {
    expect(
      resolveVideoDisplayName(null, 'file:///var/tmp/IMG_1024.MOV?v=1')
    ).toBe('IMG_1024.MOV');
    expect(resolveVideoMimeType('video/quicktime', 'clip.mov')).toBe(
      'video/quicktime'
    );
    expect(resolveVideoMimeType('video/x-m4v', 'clip.m4v')).toBe('video/mp4');
    expect(resolveVideoMimeType(null, 'clip.webm')).toBe('video/webm');
    expect(resolveVideoMimeType('application/pdf', 'doc.pdf')).toBeNull();
  });

  it('validates size, duration, and format ceilings cleanly', () => {
    expect(
      validateSelectedVideo({
        fileSize: 8 * 1024 * 1024,
        durationSeconds: 45,
        maxDurationSeconds: 120,
        mimeType: 'video/mp4',
        fileName: 'reel.mp4'
      })
    ).toEqual({ valid: true });

    expect(
      validateSelectedVideo({
        fileSize: MAX_VIDEO_UPLOAD_BYTES + 1,
        durationSeconds: 45,
        maxDurationSeconds: 120,
        mimeType: 'video/mp4'
      })
    ).toEqual({ valid: false, reason: 'too_large' });

    expect(
      validateSelectedVideo({
        fileSize: 5 * 1024 * 1024,
        durationSeconds: 180,
        maxDurationSeconds: 120,
        mimeType: 'video/mp4'
      })
    ).toEqual({ valid: false, reason: 'too_long' });

    expect(
      validateSelectedVideo({
        fileSize: 2 * 1024 * 1024,
        durationSeconds: 30,
        maxDurationSeconds: 120,
        mimeType: 'application/pdf',
        fileName: 'notes.pdf'
      })
    ).toEqual({ valid: false, reason: 'unsupported_format' });
  });

  it('filters History records by inputType="video"', () => {
    const items: GeneratedScriptItem[] = [
      {
        id: '1',
        uid: 'u1',
        inputType: 'audio',
        outputLanguage: 'vi',
        writingStyle: 'natural',
        durationSeconds: 20,
        transcript: 'Audio note',
        videoScript60s: '[HOOK 0–3s] Ghi âm nhanh',
        socialPost: 'Bài đăng ghi âm.',
        modelUsed: 'mock',
        createdAt: '2026-12-25T05:00:00.000Z'
      },
      {
        id: '2',
        uid: 'u1',
        inputType: 'video',
        outputLanguage: 'vi',
        writingStyle: 'storytelling',
        durationSeconds: 45,
        transcript: 'Video clip transcript',
        videoScript60s: '[HOOK 0–3s] Kịch bản từ video tải lên',
        socialPost: 'Bài đăng từ video.',
        modelUsed: 'mock',
        createdAt: '2026-12-25T06:00:00.000Z'
      }
    ];

    const onlyVideo = filterHistoryItems(items, {
      ...DEFAULT_HISTORY_FILTERS,
      inputType: 'video'
    });
    expect(onlyVideo).toHaveLength(1);
    expect(onlyVideo[0].id).toBe('2');
    expect(onlyVideo[0].inputType).toBe('video');
  });
});
