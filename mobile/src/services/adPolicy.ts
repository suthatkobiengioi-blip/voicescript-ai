import { QuotaSnapshot } from '../types/models';

export type AdSlotType = 'banner' | 'inline' | 'interstitial';

/**
 * Minimum cooldown between Interstitial ads after content generation: 3 minutes.
 */
export const INTERSTITIAL_COOLDOWN_MS = 3 * 60 * 1000;

/**
 * Inline history ad card appears only when the user has at least 2 saved items.
 */
export const INLINE_HISTORY_MIN_ITEMS = 2;

/**
 * Safe privacy-first AdMob request defaults: non-personalized ads only.
 */
export const DEFAULT_AD_REQUEST_OPTIONS = {
  requestNonPersonalizedAdsOnly: true
} as const;

/**
 * Official Google AdMob Test Ad Unit IDs (safe for Expo Go, dev, and QA builds).
 * Production IDs can be supplied via EXPO_PUBLIC_ADMOB_* environment variables.
 */
export const GOOGLE_ADMOB_TEST_UNIT_IDS = {
  ios: {
    banner: 'ca-app-pub-3940256099942544/2934735716',
    inline: 'ca-app-pub-3940256099942544/2934735716',
    interstitial: 'ca-app-pub-3940256099942544/4411468910'
  },
  android: {
    banner: 'ca-app-pub-3940256099942544/6300978111',
    inline: 'ca-app-pub-3940256099942544/6300978111',
    interstitial: 'ca-app-pub-3940256099942544/1033173712'
  }
} as const;

export type AdEntitlementSnapshot = Pick<QuotaSnapshot, 'plan' | 'isUnlimited'>;

/**
 * Ad visibility rule:
 * - Free accounts (`plan === 'free'` and not unlimited): ads enabled.
 * - Pro, Unlimited, and ADMIN_TEST_EMAILS accounts: 100% ad-free.
 */
export function shouldShowAds(
  quota: AdEntitlementSnapshot | null | undefined
): boolean {
  if (!quota) return false;
  if (quota.isUnlimited) return false;
  return quota.plan === 'free';
}

/**
 * Position 2 rule: show inline ad card in HistoryScreen only for Free accounts
 * when there are at least 2 saved scripts in the list.
 */
export function shouldShowInlineHistoryAd(
  quota: AdEntitlementSnapshot | null | undefined,
  historyCount: number
): boolean {
  return shouldShowAds(quota) && historyCount >= INLINE_HISTORY_MIN_ITEMS;
}

/**
 * Resolves the AdMob Ad Unit ID for the requested placement and OS, reading
 * EXPO_PUBLIC_ADMOB_* env vars when configured and falling back to Google's
 * official Test Ad Unit IDs.
 */
export function resolveAdUnitId(
  slot: AdSlotType,
  platformOs: string,
  env: Record<string, string | undefined> = typeof process !== 'undefined'
    ? process.env
    : {}
): string {
  const isIos = platformOs === 'ios';

  if (slot === 'banner') {
    const configured = isIos
      ? env.EXPO_PUBLIC_ADMOB_BANNER_IOS
      : env.EXPO_PUBLIC_ADMOB_BANNER_ANDROID;
    return (
      configured?.trim() ||
      (isIos
        ? GOOGLE_ADMOB_TEST_UNIT_IDS.ios.banner
        : GOOGLE_ADMOB_TEST_UNIT_IDS.android.banner)
    );
  }

  if (slot === 'inline') {
    const configured = isIos
      ? env.EXPO_PUBLIC_ADMOB_INLINE_IOS || env.EXPO_PUBLIC_ADMOB_BANNER_IOS
      : env.EXPO_PUBLIC_ADMOB_INLINE_ANDROID ||
        env.EXPO_PUBLIC_ADMOB_BANNER_ANDROID;
    return (
      configured?.trim() ||
      (isIos
        ? GOOGLE_ADMOB_TEST_UNIT_IDS.ios.inline
        : GOOGLE_ADMOB_TEST_UNIT_IDS.android.inline)
    );
  }

  const configured = isIos
    ? env.EXPO_PUBLIC_ADMOB_INTERSTITIAL_IOS
    : env.EXPO_PUBLIC_ADMOB_INTERSTITIAL_ANDROID;
  return (
    configured?.trim() ||
    (isIos
      ? GOOGLE_ADMOB_TEST_UNIT_IDS.ios.interstitial
      : GOOGLE_ADMOB_TEST_UNIT_IDS.android.interstitial)
  );
}

/**
 * Frequency cap controller for Position 3 (Interstitial after content generation).
 * Guarantees at most 1 interstitial every `cooldownMs` (default: 3 minutes),
 * and strictly never triggers for Pro / Unlimited / Admin accounts.
 */
export class InterstitialFrequencyController {
  private lastShownAtMs: number | null = null;

  constructor(private readonly cooldownMs: number = INTERSTITIAL_COOLDOWN_MS) {}

  canShow(
    quota: AdEntitlementSnapshot | null | undefined,
    nowMs: number = Date.now()
  ): boolean {
    if (!shouldShowAds(quota)) {
      return false;
    }
    if (this.lastShownAtMs === null) {
      return true;
    }
    return nowMs - this.lastShownAtMs >= this.cooldownMs;
  }

  markShown(nowMs: number = Date.now()): void {
    this.lastShownAtMs = nowMs;
  }

  getRemainingCooldownSeconds(nowMs: number = Date.now()): number {
    if (this.lastShownAtMs === null) return 0;
    const remainingMs = this.cooldownMs - (nowMs - this.lastShownAtMs);
    if (remainingMs <= 0) return 0;
    return Math.ceil(remainingMs / 1000);
  }

  reset(): void {
    this.lastShownAtMs = null;
  }
}
