import Constants from 'expo-constants';
import { LegalLinks } from '../types/models';

/**
 * Public, non-secret runtime configuration for Toorex mobile app.
 * SECURITY INVARIANT: NEVER place GEMINI_API_KEY or any private cloud credentials here.
 * All AI calls are proxied securely through Google Cloud backend (project-06e7aa23-67ed-4e16-802).
 */
const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, string | undefined>;

export const DEFAULT_PRIVACY_POLICY_URL = 'https://toorex.com.au/privacy';
export const DEFAULT_TERMS_OF_USE_URL = 'https://toorex.com.au/terms';
export const DEFAULT_SUPPORT_URL = 'https://toorex.com.au/support';

export function isPlaceholderLegalUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return true;
  const trimmed = url.trim().toLowerCase();
  if (!trimmed.startsWith('https://') && !trimmed.startsWith('http://')) {
    return true;
  }
  return trimmed.includes('example.com');
}

function pickLiveUrl(
  candidate: string | undefined | null,
  fallback: string
): string {
  return !isPlaceholderLegalUrl(candidate) ? candidate!.trim() : fallback;
}

export const APP_CONFIG = {
  appName: 'Toorex',
  gcpProjectId: extra.gcpProjectId || 'project-06e7aa23-67ed-4e16-802',
  defaultApiBaseUrl:
    process.env.EXPO_PUBLIC_API_BASE_URL || 'https://voicescript-ai.cloud.run',
  privacyPolicyUrl: pickLiveUrl(
    process.env.EXPO_PUBLIC_PRIVACY_POLICY_URL || extra.privacyPolicyUrl,
    DEFAULT_PRIVACY_POLICY_URL
  ),
  termsOfUseUrl: pickLiveUrl(
    process.env.EXPO_PUBLIC_TERMS_OF_USE_URL || extra.termsOfUseUrl,
    DEFAULT_TERMS_OF_USE_URL
  ),
  supportUrl: pickLiveUrl(
    process.env.EXPO_PUBLIC_SUPPORT_URL || extra.supportUrl,
    DEFAULT_SUPPORT_URL
  ),
  iapProducts: {
    proMonthlyApple: 'com.voicescriptai.pro.monthly',
    proMonthlyGoogle: 'com.voicescriptai.pro.monthly',
    displayPriceAud: '$9.99 AUD/tháng',
    displayPriceAudEn: '$9.99 AUD/month'
  }
} as const;

/**
 * Merges server-provided legal links with live Toorex defaults, ignoring any
 * legacy `example.com` placeholder values so the app always opens live pages.
 */
export function resolveLegalLinks(
  serverLegal?: Partial<LegalLinks> | null
): LegalLinks {
  return {
    privacyPolicyUrl: pickLiveUrl(
      serverLegal?.privacyPolicyUrl,
      APP_CONFIG.privacyPolicyUrl
    ),
    termsOfUseUrl: pickLiveUrl(
      serverLegal?.termsOfUseUrl,
      APP_CONFIG.termsOfUseUrl
    ),
    supportUrl: pickLiveUrl(serverLegal?.supportUrl, APP_CONFIG.supportUrl)
  };
}
