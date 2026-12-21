import { describe, expect, it } from 'vitest';
import {
  buildExportAudioFilename,
  buildExportVideoFilename,
  buildLocalTtsCacheFilename,
  buildLocalTtsVideoCacheFilename,
  prepareTextForSpeech,
  prepareTextForTts,
  resolveEffectiveVoicePreference,
  resolveSpeechLanguage,
  stripScriptSectionHeaders,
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
    const raw =
      '## **Hook**\n\nXin chào   __mọi người__!\n\n\n\nDùng `VoiceScript AI`.';
    expect(prepareTextForSpeech(raw)).toBe(
      'Xin chào mọi người!\n\nDùng VoiceScript AI.'
    );

    const longText = 'a'.repeat(120);
    const truncated = prepareTextForSpeech(longText, 50);
    expect(truncated.length).toBeLessThanOrEqual(50);
    expect(truncated.endsWith('…')).toBe(true);
  });

  it('strips Vietnamese structural headers, timestamps, and inline prefixes for natural TTS', () => {
    const viScript = [
      '[HOOK 0-5s] Đôi khi ý tưởng hay nhất lại nằm ngay trong vài dòng ghi chú ngắn.',
      '',
      '[NỘI DUNG CHÍNH 6-48s] Nhiều người bị kẹt trước trang giấy trắng vì muốn viết quá hoàn hảo.',
      'Nội dung chính: Hãy đi thẳng vào một góc nhìn chân thật và dễ hiểu.',
      '',
      '[KẾT MỞ 49-60s] Sự đều đặn mỗi ngày luôn bền bỉ hơn mọi công thức cầu kỳ.',
      'Kết: Một thay đổi nhỏ hôm nay tạo nên khác biệt lớn ngày mai'
    ].join('\n');

    const cleaned = prepareTextForTts(viScript);

    expect(cleaned).not.toMatch(/\[.*\]/);
    expect(cleaned).not.toMatch(/hook/i);
    expect(cleaned).not.toMatch(/nội dung chính/i);
    expect(cleaned).not.toMatch(/kết mở/i);
    expect(cleaned).not.toMatch(/^kết:/im);
    expect(cleaned).toBe(
      [
        'Đôi khi ý tưởng hay nhất lại nằm ngay trong vài dòng ghi chú ngắn.',
        'Nhiều người bị kẹt trước trang giấy trắng vì muốn viết quá hoàn hảo.',
        'Hãy đi thẳng vào một góc nhìn chân thật và dễ hiểu.',
        'Sự đều đặn mỗi ngày luôn bền bỉ hơn mọi công thức cầu kỳ.',
        'Một thay đổi nhỏ hôm nay tạo nên khác biệt lớn ngày mai.'
      ].join('\n\n')
    );
  });

  it('strips English structural headers, timestamps, [CTA], and inline prefixes for natural TTS', () => {
    const enScript = [
      '[00:00 - 00:03] [HOOK 0–3s] Sometimes the clearest story starts as a rough note.',
      'Main body: Focus on one relatable problem and one practical insight.',
      '[SOFT CLOSING 49-60s] Clarity always outlasts perfection.',
      '[CTA] Closing: Protecting quiet mornings changes your entire day'
    ].join('\n');

    const cleaned = stripScriptSectionHeaders(enScript);

    expect(cleaned).not.toMatch(/\[.*\]/);
    expect(cleaned).not.toMatch(/hook/i);
    expect(cleaned).not.toMatch(/main body/i);
    expect(cleaned).not.toMatch(/soft closing/i);
    expect(cleaned).not.toMatch(/closing:/i);
    expect(cleaned).not.toMatch(/cta/i);
    expect(cleaned).toBe(
      [
        'Sometimes the clearest story starts as a rough note.',
        'Focus on one relatable problem and one practical insight.',
        'Clarity always outlasts perfection.',
        'Protecting quiet mornings changes your entire day.'
      ].join('\n\n')
    );
  });

  it('builds deterministic .mp3 cache filenames keyed by tier, language, gender, region, and text', () => {
    const fStandard = buildLocalTtsCacheFilename('Xin chào', 'vi', 'female', 'standard');
    const fStandardDup = buildLocalTtsCacheFilename('Xin chào', 'vi', 'female', 'standard');
    const fProFemaleNorth = buildLocalTtsCacheFilename('Xin chào', 'vi', 'female', 'pro', 'north');
    const fProFemaleSouth = buildLocalTtsCacheFilename('Xin chào', 'vi', 'female', 'pro', 'south');
    const fProMaleNorth = buildLocalTtsCacheFilename('Xin chào', 'vi', 'male', 'pro', 'north');
    const fProMaleSouth = buildLocalTtsCacheFilename('Xin chào', 'vi', 'male', 'pro', 'south');
    const fEn = buildLocalTtsCacheFilename('Hello', 'en', 'female', 'standard');

    expect(fStandard).toBe(fStandardDup);
    expect(fStandard.endsWith('.mp3')).toBe(true);

    const uniqueNames = new Set([
      fStandard,
      fProFemaleNorth,
      fProFemaleSouth,
      fProMaleNorth,
      fProMaleSouth,
      fEn
    ]);
    expect(uniqueNames.size).toBe(6);
  });

  it('resolves effective voice preference strictly by subscription tier', () => {
    const savedSouthMale = {
      tier: 'pro' as const,
      gender: 'male' as const,
      region: 'south' as const
    };

    // Free account is forced to standard voice even if local storage had a Pro preference
    expect(resolveEffectiveVoicePreference(savedSouthMale, false)).toEqual({
      tier: 'standard',
      gender: 'female',
      region: 'north'
    });

    // Pro / Unlimited account preserves selected regional Pro voice
    expect(resolveEffectiveVoicePreference(savedSouthMale, true)).toEqual({
      tier: 'pro',
      gender: 'male',
      region: 'south'
    });

    // Pro account with no saved preference defaults to Pro Female North
    expect(resolveEffectiveVoicePreference(null, true)).toEqual({
      tier: 'pro',
      gender: 'female',
      region: 'north'
    });
  });

  it('builds human-friendly MP3 and MP4 export filenames for script and social sections', () => {
    expect(buildExportAudioFilename('script', 'vi')).toBe(
      'voicescript-script-vi.mp3'
    );
    expect(buildExportAudioFilename('social', 'en')).toBe(
      'voicescript-social-en.mp3'
    );
    expect(buildExportVideoFilename('script', 'vi')).toBe(
      'voicescript-script-vi.mp4'
    );
    expect(buildExportVideoFilename('social', 'en')).toBe(
      'voicescript-social-en.mp4'
    );

    const vNorth = buildLocalTtsVideoCacheFilename('Xin chào', 'vi', 'female', 'pro', 'north');
    const vSouth = buildLocalTtsVideoCacheFilename('Xin chào', 'vi', 'female', 'pro', 'south');
    expect(vNorth.endsWith('.mp4')).toBe(true);
    expect(vSouth.endsWith('.mp4')).toBe(true);
    expect(vNorth).not.toBe(vSouth);
  });
});
