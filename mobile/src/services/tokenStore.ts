import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import {
  LanguagePreferenceMode,
  TwoFactorAccountStatus,
  VoicePreference,
  WritingStyle
} from '../types/models';
import {
  buildAccountTwoFactorStorageKey,
  isValidLanguageMode,
  normalizeTwoFactorAccountStatus
} from './settingsHelpers';
import { isValidWritingStyle } from './writingStyleHelpers';

const TOKEN_KEY = 'voicescript_auth_token';
const API_URL_KEY = 'voicescript_api_base_url';
const VOICE_PREF_KEY = 'voicescript_voice_preference';
const WRITING_STYLE_KEY = 'voicescript_writing_style';
const LANGUAGE_MODE_KEY = 'toorex_language_mode';
const LEGACY_TWO_FACTOR_KEY = 'toorex_two_factor_settings';

export async function saveAuthToken(token: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TOKEN_KEY, token);
    }
    return;
  }
  await SecureStore.setItemAsync(TOKEN_KEY, token);
}

export async function loadAuthToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(TOKEN_KEY);
    }
    return null;
  }
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export async function clearAuthToken(): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(TOKEN_KEY);
    }
    return;
  }
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

export async function saveApiBaseUrl(url: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(API_URL_KEY, url);
    }
    return;
  }
  await SecureStore.setItemAsync(API_URL_KEY, url);
}

export async function loadApiBaseUrl(): Promise<string | null> {
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(API_URL_KEY);
    }
    return null;
  }
  return SecureStore.getItemAsync(API_URL_KEY);
}

export async function saveVoicePreference(
  pref: VoicePreference
): Promise<void> {
  const serialized = JSON.stringify(pref);
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(VOICE_PREF_KEY, serialized);
    }
    return;
  }
  await SecureStore.setItemAsync(VOICE_PREF_KEY, serialized);
}

export async function loadVoicePreference(): Promise<VoicePreference | null> {
  try {
    let raw: string | null = null;
    if (Platform.OS === 'web') {
      raw =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem(VOICE_PREF_KEY)
          : null;
    } else {
      raw = await SecureStore.getItemAsync(VOICE_PREF_KEY);
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VoicePreference>;
    const tier = parsed.tier === 'pro' ? 'pro' : 'standard';
    const gender = parsed.gender === 'male' ? 'male' : 'female';
    const region = parsed.region === 'south' ? 'south' : 'north';
    return { tier, gender, region };
  } catch {
    return null;
  }
}

export async function saveWritingStyle(style: WritingStyle): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(WRITING_STYLE_KEY, style);
    }
    return;
  }
  await SecureStore.setItemAsync(WRITING_STYLE_KEY, style);
}

export async function loadWritingStyle(): Promise<WritingStyle | null> {
  try {
    let raw: string | null = null;
    if (Platform.OS === 'web') {
      raw =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem(WRITING_STYLE_KEY)
          : null;
    } else {
      raw = await SecureStore.getItemAsync(WRITING_STYLE_KEY);
    }
    return isValidWritingStyle(raw) ? raw : null;
  } catch {
    return null;
  }
}

export async function saveLanguageMode(
  mode: LanguagePreferenceMode
): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LANGUAGE_MODE_KEY, mode);
    }
    return;
  }
  await SecureStore.setItemAsync(LANGUAGE_MODE_KEY, mode);
}

export async function loadLanguageMode(): Promise<LanguagePreferenceMode | null> {
  try {
    let raw: string | null = null;
    if (Platform.OS === 'web') {
      raw =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem(LANGUAGE_MODE_KEY)
          : null;
    } else {
      raw = await SecureStore.getItemAsync(LANGUAGE_MODE_KEY);
    }
    return isValidLanguageMode(raw) ? raw : null;
  } catch {
    return null;
  }
}

export async function saveAccountTwoFactorStatus(
  account: { uid?: string | null; email?: string | null },
  status: TwoFactorAccountStatus
): Promise<void> {
  const key = buildAccountTwoFactorStorageKey(account);
  const serialized = JSON.stringify(normalizeTwoFactorAccountStatus(status));
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, serialized);
    }
    return;
  }
  await SecureStore.setItemAsync(key, serialized);
}

export async function loadAccountTwoFactorStatus(account: {
  uid?: string | null;
  email?: string | null;
}): Promise<TwoFactorAccountStatus | null> {
  try {
    const key = buildAccountTwoFactorStorageKey(account);
    let raw: string | null = null;
    if (Platform.OS === 'web') {
      raw =
        typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    } else {
      raw = await SecureStore.getItemAsync(key);
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TwoFactorAccountStatus>;
    return normalizeTwoFactorAccountStatus(parsed);
  } catch {
    return null;
  }
}

export async function clearAccountTwoFactorStatus(account?: {
  uid?: string | null;
  email?: string | null;
}): Promise<void> {
  const keysToClear = [LEGACY_TWO_FACTOR_KEY];
  if (account?.uid || account?.email) {
    keysToClear.push(buildAccountTwoFactorStorageKey(account));
  }
  for (const key of keysToClear) {
    try {
      if (Platform.OS === 'web') {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(key);
        }
      } else {
        await SecureStore.deleteItemAsync(key);
      }
    } catch {
      // Ignore cleanup errors for absent keys
    }
  }
}
