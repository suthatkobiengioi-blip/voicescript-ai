import { describe, expect, it } from 'vitest';
import {
  buildExportAudioFilename,
  buildLocalTtsCacheFilename,
  prepareTextForSpeech,
  resolveSpeechLanguage,
  supportsSpeechPause
} from '../services/speechHelpers';

describe('Text-to-Speech helpers', () => {
  it('maps output language to native speech locale', () => {
    expect(resolveSpeechLanguage('vi')).toBe('vi-VN');
    expect(resolveSpeechLanguage('en')).toBe('en-AU');
  });

  it('detects native pause/resume support per platform', () => {
    expect(supportsSpeechPause('ios')).toBe(true);
    expect(supportsSpeechPause('web')).toBe(true);
    expect(supportsSpeechPause('android')).toBe(false);
  });

  it('cleans markdown formatting and truncates overly long scripts safely', () => {
    const raw = '## **Hook**\n\nXin chào   __mọi người__!\n\n\n\nDùng `VoiceScript AI`.';
    expect(prepareTextForSpeech(raw)).toBe(
      'Hook\n\nXin chào mọi người!\n\nDùng VoiceScript AI.'
    );

    const longText = 'a'.repeat(120);
    const truncated = prepareTextForSpeech(longText, 50);
    expect(truncated.length).toBeLessThanOrEqual(50);
    expect(truncated.endsWith('…')).toBe(true);
  });

  it('builds deterministic .mp3 cache filenames keyed by text, language, and gender', () => {
    const f1 = buildLocalTtsCacheFilename('Xin chào', 'vi', 'female');
    const f2 = buildLocalTtsCacheFilename('Xin chào', 'vi', 'female');
    const f3 = buildLocalTtsCacheFilename('Xin chào', 'vi', 'male');
    const f4 = buildLocalTtsCacheFilename('Hello', 'en', 'female');

    expect(f1).toBe(f2);
    expect(f1.endsWith('.mp3')).toBe(true);
    expect(f1).not.toBe(f3);
    expect(f1).not.toBe(f4);
  });

  it('builds human-friendly MP3 export filenames for script and social sections', () => {
    expect(buildExportAudioFilename('script', 'vi')).toBe(
      'voicescript-script-vi.mp3'
    );
    expect(buildExportAudioFilename('social', 'en')).toBe(
      'voicescript-social-en.mp3'
    );
  });
});
