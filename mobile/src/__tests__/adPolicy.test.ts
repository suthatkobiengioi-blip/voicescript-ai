import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AD_REQUEST_OPTIONS,
  GOOGLE_ADMOB_TEST_UNIT_IDS,
  INTERSTITIAL_COOLDOWN_MS,
  InterstitialFrequencyController,
  resolveAdUnitId,
  shouldShowAds,
  shouldShowInlineHistoryAd
} from '../services/adPolicy';

describe('Google AdMob adPolicy — plan entitlement, inline rules, and Interstitial cooldown', () => {
  it('shows ads ONLY for Free accounts and hides 100% of ads for Pro, Unlimited, and Admin accounts', () => {
    expect(shouldShowAds({ plan: 'free', isUnlimited: false })).toBe(true);
    expect(shouldShowAds({ plan: 'free' })).toBe(true);

    // Pro, Unlimited, ADMIN_TEST_EMAILS (isUnlimited: true), and null MUST be 100% ad-free
    expect(shouldShowAds({ plan: 'pro', isUnlimited: false })).toBe(false);
    expect(shouldShowAds({ plan: 'unlimited', isUnlimited: true })).toBe(false);
    expect(shouldShowAds({ plan: 'free', isUnlimited: true })).toBe(false);
    expect(shouldShowAds(null)).toBe(false);
    expect(shouldShowAds(undefined)).toBe(false);
  });

  it('shows History inline ad card ONLY for Free accounts with >= 2 history items', () => {
    const freeQuota = { plan: 'free' as const, isUnlimited: false };
    const proQuota = { plan: 'pro' as const, isUnlimited: false };
    const unlimitedQuota = { plan: 'unlimited' as const, isUnlimited: true };

    expect(shouldShowInlineHistoryAd(freeQuota, 0)).toBe(false);
    expect(shouldShowInlineHistoryAd(freeQuota, 1)).toBe(false);
    expect(shouldShowInlineHistoryAd(freeQuota, 2)).toBe(true);
    expect(shouldShowInlineHistoryAd(freeQuota, 10)).toBe(true);

    expect(shouldShowInlineHistoryAd(proQuota, 5)).toBe(false);
    expect(shouldShowInlineHistoryAd(unlimitedQuota, 5)).toBe(false);
  });

  it('enforces minimum 3-minute cooldown between Interstitial ads and blocks Pro/Unlimited completely', () => {
    const controller = new InterstitialFrequencyController();
    const freeQuota = { plan: 'free' as const, isUnlimited: false };
    const proQuota = { plan: 'pro' as const, isUnlimited: false };
    const adminQuota = { plan: 'unlimited' as const, isUnlimited: true };

    const t0 = 1_700_000_000_000;

    // Pro and Admin/Unlimited can NEVER trigger Interstitial
    expect(controller.canShow(proQuota, t0)).toBe(false);
    expect(controller.canShow(adminQuota, t0)).toBe(false);

    // 1st generation for Free user is eligible
    expect(controller.canShow(freeQuota, t0)).toBe(true);
    controller.markShown(t0);

    // Immediately after and up to 2m59s later -> blocked by 3-minute cooldown
    expect(controller.canShow(freeQuota, t0 + 1000)).toBe(false);
    expect(controller.canShow(freeQuota, t0 + INTERSTITIAL_COOLDOWN_MS - 1)).toBe(
      false
    );
    expect(controller.getRemainingCooldownSeconds(t0 + 60_000)).toBe(120);

    // Exactly at 3 minutes -> eligible again for Free user, still blocked for Pro
    const tAfter = t0 + INTERSTITIAL_COOLDOWN_MS;
    expect(controller.getRemainingCooldownSeconds(tAfter)).toBe(0);
    expect(controller.canShow(freeQuota, tAfter)).toBe(true);
    expect(controller.canShow(proQuota, tAfter)).toBe(false);
  });

  it('resolves official Google Test Ad Unit IDs by default and supports EXPO_PUBLIC_ADMOB_* overrides with non-personalized ads default', () => {
    expect(DEFAULT_AD_REQUEST_OPTIONS.requestNonPersonalizedAdsOnly).toBe(true);

    expect(resolveAdUnitId('banner', 'ios', {})).toBe(
      GOOGLE_ADMOB_TEST_UNIT_IDS.ios.banner
    );
    expect(resolveAdUnitId('banner', 'android', {})).toBe(
      GOOGLE_ADMOB_TEST_UNIT_IDS.android.banner
    );
    expect(resolveAdUnitId('interstitial', 'ios', {})).toBe(
      GOOGLE_ADMOB_TEST_UNIT_IDS.ios.interstitial
    );
    expect(resolveAdUnitId('interstitial', 'android', {})).toBe(
      GOOGLE_ADMOB_TEST_UNIT_IDS.android.interstitial
    );

    const prodEnv = {
      EXPO_PUBLIC_ADMOB_BANNER_IOS: 'ca-app-pub-1111111111111111/2222222222',
      EXPO_PUBLIC_ADMOB_INLINE_IOS: 'ca-app-pub-1111111111111111/3333333333',
      EXPO_PUBLIC_ADMOB_INTERSTITIAL_ANDROID:
        'ca-app-pub-1111111111111111/4444444444'
    };

    expect(resolveAdUnitId('banner', 'ios', prodEnv)).toBe(
      'ca-app-pub-1111111111111111/2222222222'
    );
    expect(resolveAdUnitId('inline', 'ios', prodEnv)).toBe(
      'ca-app-pub-1111111111111111/3333333333'
    );
    expect(resolveAdUnitId('interstitial', 'android', prodEnv)).toBe(
      'ca-app-pub-1111111111111111/4444444444'
    );
  });
});
