import * as Localization from 'expo-localization';
import { Linking, Platform } from 'react-native';
import { UiLanguage } from '../types/models';
import { resolveUiLanguageFromLocaleTag } from './settingsHelpers';

/**
 * Reads the device/app locale from expo-localization (with Intl fallback)
 * and maps it to a supported Toorex UI language ('vi' | 'en').
 */
export function detectSystemUiLanguage(): UiLanguage {
  try {
    const locales = Localization.getLocales();
    const first = locales?.[0];
    const tag = first?.languageTag ?? first?.languageCode ?? null;
    if (tag) {
      return resolveUiLanguageFromLocaleTag(tag);
    }
  } catch {
    // Fallback to Intl below when running in environments without native module
  }

  try {
    const intlLocale = Intl.DateTimeFormat().resolvedOptions().locale;
    return resolveUiLanguageFromLocaleTag(intlLocale);
  } catch {
    return 'vi';
  }
}

/**
 * Opens iPhone / Android System App Settings so users can change Toorex's
 * system language directly. Returns false cleanly when unsupported (e.g. Web
 * or restricted runtime), allowing the UI to point to the in-app fallback.
 */
export async function openSystemLanguageSettings(): Promise<boolean> {
  if (Platform.OS === 'web') {
    return false;
  }

  if (Platform.OS === 'ios') {
    try {
      const canOpen = await Linking.canOpenURL('app-settings:');
      if (canOpen) {
        await Linking.openURL('app-settings:');
        return true;
      }
    } catch {
      // Fall through to Linking.openSettings()
    }
  }

  try {
    await Linking.openSettings();
    return true;
  } catch {
    return false;
  }
}
