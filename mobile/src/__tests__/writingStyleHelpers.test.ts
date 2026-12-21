import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WRITING_STYLE,
  getWritingStyleLabel,
  isValidWritingStyle,
  normalizeWritingStyle,
  WRITING_STYLE_OPTIONS
} from '../services/writingStyleHelpers';

describe('writingStyleHelpers', () => {
  it('exposes all 6 supported writing styles with natural as default', () => {
    expect(DEFAULT_WRITING_STYLE).toBe('natural');
    expect(WRITING_STYLE_OPTIONS.map((o) => o.key)).toEqual([
      'natural',
      'professional',
      'humorous',
      'inspiring',
      'storytelling',
      'soft_sell'
    ]);
  });

  it('validates and normalizes writingStyle whitelist safely', () => {
    for (const opt of WRITING_STYLE_OPTIONS) {
      expect(isValidWritingStyle(opt.key)).toBe(true);
      expect(normalizeWritingStyle(opt.key)).toBe(opt.key);
    }

    expect(isValidWritingStyle('clickbait')).toBe(false);
    expect(isValidWritingStyle('')).toBe(false);
    expect(isValidWritingStyle(null)).toBe(false);
    expect(normalizeWritingStyle('clickbait')).toBe('natural');
    expect(normalizeWritingStyle(undefined)).toBe('natural');
  });

  it('returns localized Vietnamese and English badge labels without AI vendor branding', () => {
    expect(getWritingStyleLabel('natural', 'vi')).toBe('Tự nhiên');
    expect(getWritingStyleLabel('professional', 'vi')).toBe('Chuyên gia');
    expect(getWritingStyleLabel('humorous', 'vi')).toBe('Hài hước');
    expect(getWritingStyleLabel('inspiring', 'vi')).toBe('Truyền cảm hứng');
    expect(getWritingStyleLabel('storytelling', 'vi')).toBe('Kể chuyện');
    expect(getWritingStyleLabel('soft_sell', 'vi')).toBe('Bán hàng tinh tế');

    expect(getWritingStyleLabel('natural', 'en')).toBe('Natural');
    expect(getWritingStyleLabel('professional', 'en')).toBe('Professional');
    expect(getWritingStyleLabel('humorous', 'en')).toBe('Humorous');
    expect(getWritingStyleLabel('inspiring', 'en')).toBe('Inspiring');
    expect(getWritingStyleLabel('storytelling', 'en')).toBe('Storytelling');
    expect(getWritingStyleLabel('soft_sell', 'en')).toBe('Soft-sell');

    // Backward compatibility for older scripts missing writingStyle
    expect(getWritingStyleLabel(undefined, 'vi')).toBe('Tự nhiên');
    expect(getWritingStyleLabel(undefined, 'en')).toBe('Natural');
  });
});
