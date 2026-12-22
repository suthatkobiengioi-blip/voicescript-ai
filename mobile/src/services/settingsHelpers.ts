import {
  LanguagePreferenceMode,
  TwoFactorAccountStatus,
  TwoFactorMethod,
  TwoFactorSettings,
  UiLanguage
} from '../types/models';
import { normalizeSearchText, parseSearchQuery } from './historySearch';

export const DEFAULT_LANGUAGE_MODE: LanguagePreferenceMode = 'vi';

export const DEFAULT_TWO_FACTOR_SETTINGS: TwoFactorSettings = {
  enabled: false,
  method: 'totp'
};

export const DEFAULT_TWO_FACTOR_ACCOUNT_STATUS: TwoFactorAccountStatus = {
  enabled: false,
  status: 'disabled',
  method: 'totp',
  recoveryCodesRemaining: 0,
  enrolledAt: null,
  updatedAt: null,
  authMode: 'local',
  appleSignInReady: false
};

const VALID_TWO_FACTOR_METHODS: readonly TwoFactorMethod[] = [
  'totp',
  'passkey',
  'sms'
];

/**
 * Validates persisted language preference mode ('system' | 'vi' | 'en').
 */
export function isValidLanguageMode(
  raw: unknown
): raw is LanguagePreferenceMode {
  return raw === 'system' || raw === 'vi' || raw === 'en';
}

/**
 * Maps a BCP-47 locale tag (e.g. "vi-VN", "vi_VN", "en-AU", "en-US")
 * to a supported Toorex UI language. Defaults to 'vi' when empty/unknown.
 */
export function resolveUiLanguageFromLocaleTag(
  localeTag?: string | null
): UiLanguage {
  if (!localeTag || typeof localeTag !== 'string') {
    return 'vi';
  }
  const normalized = localeTag.trim().toLowerCase().replace(/_/g, '-');
  if (!normalized) {
    return 'vi';
  }
  if (normalized === 'vi' || normalized.startsWith('vi-')) {
    return 'vi';
  }
  return 'en';
}

/**
 * Resolves the active UI language from the user's preference mode and
 * the current iOS/Android system language.
 */
export function resolveEffectiveUiLanguage(
  mode: LanguagePreferenceMode,
  systemLang: UiLanguage
): UiLanguage {
  if (mode === 'vi' || mode === 'en') {
    return mode;
  }
  return systemLang;
}

/**
 * Builds an isolated, SecureStore-safe key per account (uid + normalized email)
 * so cached 2FA status metadata is strictly isolated across accounts on the same device.
 */
export function buildAccountTwoFactorStorageKey(account: {
  uid?: string | null;
  email?: string | null;
}): string {
  const uidPart = (account.uid ?? '').trim();
  const emailPart = (account.email ?? '').trim().toLowerCase();
  const rawIdentity = uidPart || emailPart || 'anonymous';
  const sanitized = rawIdentity
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 64);
  return `toorex_2fa_status_${sanitized}`;
}

/**
 * Safely normalizes server-backed TwoFactorAccountStatus metadata.
 */
export function normalizeTwoFactorAccountStatus(
  raw?: Partial<TwoFactorAccountStatus> | null
): TwoFactorAccountStatus {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_TWO_FACTOR_ACCOUNT_STATUS };
  }
  const status =
    raw.status === 'enabled' || raw.status === 'pending'
      ? raw.status
      : raw.enabled
        ? 'enabled'
        : 'disabled';
  return {
    enabled: status === 'enabled',
    status,
    method: 'totp',
    recoveryCodesRemaining:
      typeof raw.recoveryCodesRemaining === 'number' &&
      raw.recoveryCodesRemaining >= 0
        ? Math.floor(raw.recoveryCodesRemaining)
        : 0,
    enrolledAt: typeof raw.enrolledAt === 'string' ? raw.enrolledAt : null,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    authMode: raw.authMode === 'firebase' ? 'firebase' : 'local',
    appleSignInReady: Boolean(raw.appleSignInReady)
  };
}

/**
 * Safely normalizes persisted Two-Factor Authentication settings.
 */
export function normalizeTwoFactorSettings(
  raw?: Partial<TwoFactorSettings> | null
): TwoFactorSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_TWO_FACTOR_SETTINGS };
  }
  const method: TwoFactorMethod = VALID_TWO_FACTOR_METHODS.includes(
    raw.method as TwoFactorMethod
  )
    ? (raw.method as TwoFactorMethod)
    : 'totp';
  return {
    enabled: Boolean(raw.enabled),
    method,
    ...(typeof raw.updatedAt === 'string' && raw.updatedAt.length > 0
      ? { updatedAt: raw.updatedAt }
      : {})
  };
}

/**
 * Case-insensitive and Vietnamese diacritic-insensitive search matcher
 * for Settings groups and rows (supports exact phrases in quotes too).
 */
export function matchesSettingsSearch(
  query: string,
  keywords: readonly (string | null | undefined)[]
): boolean {
  const parsed = parseSearchQuery(query);
  if (parsed.phrases.length === 0 && parsed.tokens.length === 0) {
    return true;
  }

  const haystack = normalizeSearchText(
    keywords.filter((item): item is string => Boolean(item)).join(' ')
  );

  for (const phrase of parsed.phrases) {
    if (!haystack.includes(phrase)) {
      return false;
    }
  }
  for (const token of parsed.tokens) {
    if (!haystack.includes(token)) {
      return false;
    }
  }
  return true;
}
