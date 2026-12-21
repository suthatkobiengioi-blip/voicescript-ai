import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { VoicePreference } from '../types/models';

const TOKEN_KEY = 'voicescript_auth_token';
const API_URL_KEY = 'voicescript_api_base_url';
const VOICE_PREF_KEY = 'voicescript_voice_preference';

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
