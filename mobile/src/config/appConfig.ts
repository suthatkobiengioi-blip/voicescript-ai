import Constants from 'expo-constants';

/**
 * Public, non-secret runtime configuration for VoiceScript AI mobile app.
 * SECURITY INVARIANT: NEVER place GEMINI_API_KEY or any private cloud credentials here.
 * All Gemini Flash calls are proxied securely through Google Cloud backend (project-06e7aa23-67ed-4e16-802).
 */
const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, string | undefined>;

export const APP_CONFIG = {
  appName: 'VoiceScript AI',
  gcpProjectId: extra.gcpProjectId || 'project-06e7aa23-67ed-4e16-802',
  defaultApiBaseUrl:
    process.env.EXPO_PUBLIC_API_BASE_URL || 'https://voicescript-ai.cloud.run',
  privacyPolicyUrl:
    process.env.EXPO_PUBLIC_PRIVACY_POLICY_URL ||
    extra.privacyPolicyUrl ||
    'https://voicescript-ai.example.com/privacy',
  termsOfUseUrl:
    process.env.EXPO_PUBLIC_TERMS_OF_USE_URL ||
    extra.termsOfUseUrl ||
    'https://voicescript-ai.example.com/terms',
  iapProducts: {
    proMonthlyApple: 'com.voicescriptai.pro.monthly',
    proMonthlyGoogle: 'com.voicescriptai.pro.monthly',
    displayPriceAud: '$9.99 AUD/tháng',
    displayPriceAudEn: '$9.99 AUD/month'
  }
} as const;
