import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TWO_FACTOR_SETTINGS,
  isValidLanguageMode,
  matchesSettingsSearch,
  normalizeTwoFactorSettings,
  resolveEffectiveUiLanguage,
  resolveUiLanguageFromLocaleTag
} from '../services/settingsHelpers';

describe('settingsHelpers', () => {
  describe('resolveUiLanguageFromLocaleTag', () => {
    it('maps Vietnamese locale tags to vi', () => {
      expect(resolveUiLanguageFromLocaleTag('vi')).toBe('vi');
      expect(resolveUiLanguageFromLocaleTag('vi-VN')).toBe('vi');
      expect(resolveUiLanguageFromLocaleTag('vi_VN')).toBe('vi');
      expect(resolveUiLanguageFromLocaleTag('VI-AU')).toBe('vi');
    });

    it('maps English and other non-Vietnamese locale tags to en', () => {
      expect(resolveUiLanguageFromLocaleTag('en')).toBe('en');
      expect(resolveUiLanguageFromLocaleTag('en-AU')).toBe('en');
      expect(resolveUiLanguageFromLocaleTag('en-US')).toBe('en');
      expect(resolveUiLanguageFromLocaleTag('en_GB')).toBe('en');
      expect(resolveUiLanguageFromLocaleTag('fr-FR')).toBe('en');
    });

    it('falls back safely to vi when tag is missing or blank', () => {
      expect(resolveUiLanguageFromLocaleTag(null)).toBe('vi');
      expect(resolveUiLanguageFromLocaleTag(undefined)).toBe('vi');
      expect(resolveUiLanguageFromLocaleTag('   ')).toBe('vi');
    });
  });

  describe('resolveEffectiveUiLanguage & isValidLanguageMode', () => {
    it('respects explicit in-app overrides and syncs system mode automatically', () => {
      expect(resolveEffectiveUiLanguage('system', 'en')).toBe('en');
      expect(resolveEffectiveUiLanguage('system', 'vi')).toBe('vi');
      expect(resolveEffectiveUiLanguage('vi', 'en')).toBe('vi');
      expect(resolveEffectiveUiLanguage('en', 'vi')).toBe('en');
    });

    it('validates persisted language preference mode values', () => {
      expect(isValidLanguageMode('system')).toBe(true);
      expect(isValidLanguageMode('vi')).toBe(true);
      expect(isValidLanguageMode('en')).toBe(true);
      expect(isValidLanguageMode('fr')).toBe(false);
      expect(isValidLanguageMode(null)).toBe(false);
    });
  });

  describe('normalizeTwoFactorSettings', () => {
    it('returns disabled TOTP default for empty or malformed inputs', () => {
      expect(normalizeTwoFactorSettings(null)).toEqual(
        DEFAULT_TWO_FACTOR_SETTINGS
      );
      expect(
        normalizeTwoFactorSettings({
          enabled: true,
          method: 'invalid' as 'totp'
        })
      ).toEqual({ enabled: true, method: 'totp' });
    });

    it('preserves valid enabled status, method, and updatedAt timestamp', () => {
      expect(
        normalizeTwoFactorSettings({
          enabled: true,
          method: 'passkey',
          updatedAt: '2026-12-22T07:00:00.000Z'
        })
      ).toEqual({
        enabled: true,
        method: 'passkey',
        updatedAt: '2026-12-22T07:00:00.000Z'
      });
    });
  });

  describe('matchesSettingsSearch', () => {
    it('matches everything when query is empty', () => {
      expect(matchesSettingsSearch('', ['Bảo mật'])).toBe(true);
      expect(matchesSettingsSearch('   ', ['Ngôn ngữ'])).toBe(true);
    });

    it('matches Vietnamese keywords without diacritics and mixed English terms', () => {
      const securityKeywords = [
        'Bảo mật',
        'Xác thực hai yếu tố (Two-Factor Authentication)',
        '2FA',
        'TOTP',
        'Passkey'
      ];
      expect(matchesSettingsSearch('bao mat', securityKeywords)).toBe(true);
      expect(matchesSettingsSearch('xac thuc hai yeu to', securityKeywords)).toBe(
        true
      );
      expect(matchesSettingsSearch('2fa', securityKeywords)).toBe(true);
      expect(matchesSettingsSearch('ngon ngu', securityKeywords)).toBe(false);
    });

    it('matches language settings keywords and exact quoted phrases', () => {
      const langKeywords = [
        'Ngôn ngữ',
        'Mở Cài đặt Ngôn ngữ iPhone',
        'Tiếng Việt',
        'English'
      ];
      expect(matchesSettingsSearch('ngon ngu iphone', langKeywords)).toBe(true);
      expect(matchesSettingsSearch('"ngon ngu"', langKeywords)).toBe(true);
      expect(matchesSettingsSearch('"xoa tai khoan"', langKeywords)).toBe(
        false
      );
    });
  });
});
