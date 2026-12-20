import { describe, expect, it } from 'vitest';
import {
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
});
