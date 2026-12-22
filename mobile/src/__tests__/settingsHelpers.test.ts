import { describe, expect, it } from 'vitest';
import {
  buildAccountTwoFactorStorageKey,
  DEFAULT_TWO_FACTOR_ACCOUNT_STATUS,
  DEFAULT_TWO_FACTOR_SETTINGS,
  isValidLanguageMode,
  matchesSettingsSearch,
  normalizeTwoFactorAccountStatus,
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

  describe('normalizeTwoFactorSettings & per-account 2FA isolation', () => {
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

    it('builds isolated SecureStore-safe keys for distinct user accounts', () => {
      const keyA = buildAccountTwoFactorStorageKey({
        uid: 'usr_alice_123',
        email: 'Alice@Toorex.app'
      });
      const keyB = buildAccountTwoFactorStorageKey({
        uid: 'usr_bob_456',
        email: 'bob@toorex.app'
      });
      const emailOnly = buildAccountTwoFactorStorageKey({
        email: 'User+Test@Gmail.com'
      });

      expect(keyA).not.toBe(keyB);
      expect(keyA).toMatch(/^[A-Za-z0-9._-]+$/);
      expect(emailOnly).toBe('toorex_2fa_status_user_test_gmail.com');
    });

    it('normalizes server TwoFactorAccountStatus safely', () => {
      expect(normalizeTwoFactorAccountStatus(null)).toEqual(
        DEFAULT_TWO_FACTOR_ACCOUNT_STATUS
      );
      expect(
        normalizeTwoFactorAccountStatus({
          enabled: true,
          status: 'enabled',
          recoveryCodesRemaining: 7,
          authMode: 'local',
          appleSignInReady: false
        })
      ).toEqual({
        enabled: true,
        status: 'enabled',
        method: 'totp',
        recoveryCodesRemaining: 7,
        enrolledAt: null,
        updatedAt: null,
        authMode: 'local',
        appleSignInReady: false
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
