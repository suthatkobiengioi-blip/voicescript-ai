import Constants from 'expo-constants';
import { Platform, TurboModuleRegistry } from 'react-native';
import {
  AdEntitlementSnapshot,
  DEFAULT_AD_REQUEST_OPTIONS,
  InterstitialFrequencyController,
  resolveAdUnitId,
  shouldShowAds
} from './adPolicy';

export {
  DEFAULT_AD_REQUEST_OPTIONS,
  GOOGLE_ADMOB_TEST_UNIT_IDS,
  INLINE_HISTORY_MIN_ITEMS,
  INTERSTITIAL_COOLDOWN_MS,
  InterstitialFrequencyController,
  resolveAdUnitId,
  shouldShowAds,
  shouldShowInlineHistoryAd
} from './adPolicy';

export interface AdMobBannerProps {
  unitId: string;
  size: string;
  requestOptions?: { requestNonPersonalizedAdsOnly?: boolean };
  onAdLoaded?: () => void;
  onAdFailedToLoad?: (error: unknown) => void;
}

interface NativeInterstitialInstance {
  load: () => void;
  show: () => Promise<void>;
  addAdEventListener: (
    event: string,
    listener: (...args: unknown[]) => void
  ) => () => void;
}

export interface AdMobSdkModule {
  default: () => {
    initialize: () => Promise<unknown>;
  };
  BannerAd: React.ComponentType<AdMobBannerProps>;
  BannerAdSize: {
    ANCHORED_ADAPTIVE_BANNER: string;
    BANNER: string;
    MEDIUM_RECTANGLE: string;
  };
  InterstitialAd: {
    createForAdRequest: (
      unitId: string,
      requestOptions?: { requestNonPersonalizedAdsOnly?: boolean }
    ) => NativeInterstitialInstance;
  };
  AdEventType: {
    LOADED: string;
    CLOSED: string;
    ERROR: string;
  };
}

let cachedSdk: AdMobSdkModule | null | undefined;
let sdkInitialized = false;
let preloadedInterstitial: NativeInterstitialInstance | null = null;
let preloadedInterstitialReady = false;
let cleanupPreloadListeners: (() => void)[] = [];

export const interstitialController = new InterstitialFrequencyController();

/**
 * Safely detects whether the native Google Mobile Ads TurboModule is linked
 * (true in EAS Builds / prebuilt native apps; false in Expo Go and Web).
 * Never calls `getEnforcing` so Expo Go never crashes.
 */
export function isNativeAdMobAvailable(): boolean {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    return false;
  }

  // Expo Go (storeClient) does not bundle react-native-google-mobile-ads native code
  const execEnv = (Constants as { executionEnvironment?: string })
    ?.executionEnvironment;
  if (execEnv === 'storeClient') {
    return false;
  }

  try {
    const appMod = TurboModuleRegistry?.get?.('RNAppModule');
    return Boolean(appMod);
  } catch {
    return false;
  }
}

/**
 * Lazily loads `react-native-google-mobile-ads` ONLY when native modules exist.
 * Returns `null` cleanly in Expo Go, Web, and unit tests.
 */
export function getAdMobSdk(): AdMobSdkModule | null {
  if (cachedSdk !== undefined) {
    return cachedSdk;
  }

  if (!isNativeAdMobAvailable()) {
    cachedSdk = null;
    return null;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-google-mobile-ads') as AdMobSdkModule;
    if (mod?.BannerAd && mod?.InterstitialAd && mod?.BannerAdSize) {
      cachedSdk = mod;
      return cachedSdk;
    }
    cachedSdk = null;
    return null;
  } catch {
    cachedSdk = null;
    return null;
  }
}

/**
 * Initializes the native AdMob SDK once on EAS Builds. Safe no-op in Expo Go.
 */
export async function initializeAdMobIfAvailable(): Promise<boolean> {
  if (sdkInitialized) return true;
  const sdk = getAdMobSdk();
  if (!sdk) return false;

  try {
    await sdk.default().initialize();
    sdkInitialized = true;
    return true;
  } catch (err: unknown) {
    console.warn('[VoiceScript AI Ads] AdMob init failed:', err);
    return false;
  }
}

function disposePreloadedInterstitial(): void {
  for (const unsub of cleanupPreloadListeners) {
    try {
      unsub();
    } catch {
      // Ignore listener teardown errors
    }
  }
  cleanupPreloadListeners = [];
  preloadedInterstitial = null;
  preloadedInterstitialReady = false;
}

/**
 * Preloads a non-personalized Interstitial ad on EAS Builds for Free accounts.
 * No-op for Pro/Unlimited accounts or Expo Go.
 */
export function preloadInterstitialAd(
  quota: AdEntitlementSnapshot | null | undefined
): void {
  if (!shouldShowAds(quota)) {
    disposePreloadedInterstitial();
    return;
  }

  const sdk = getAdMobSdk();
  if (!sdk || preloadedInterstitial) {
    return;
  }

  try {
    const unitId = resolveAdUnitId('interstitial', Platform.OS);
    const ad = sdk.InterstitialAd.createForAdRequest(
      unitId,
      DEFAULT_AD_REQUEST_OPTIONS
    );
    preloadedInterstitial = ad;
    preloadedInterstitialReady = false;

    const unsubLoaded = ad.addAdEventListener(sdk.AdEventType.LOADED, () => {
      preloadedInterstitialReady = true;
    });
    const unsubError = ad.addAdEventListener(sdk.AdEventType.ERROR, () => {
      disposePreloadedInterstitial();
    });
    cleanupPreloadListeners = [unsubLoaded, unsubError];
    ad.load();
  } catch {
    disposePreloadedInterstitial();
  }
}

/**
 * Attempts to display Position 3 (Interstitial) right after content generation
 * before opening ResultScreen:
 * - Strictly skipped for Pro / Unlimited / Admin accounts
 * - Enforces minimum 3-minute cooldown via `interstitialController`
 * - On EAS Build: displays the real native AdMob Interstitial (non-personalized)
 * - On Expo Go: triggers `onShowExpoGoPreview` so Free testers can verify layout cleanly
 */
export async function presentPostGenerationInterstitial(params: {
  quota: AdEntitlementSnapshot | null | undefined;
  onShowExpoGoPreview?: () => void;
  nowMs?: number;
}): Promise<'shown_native' | 'shown_preview' | 'skipped'> {
  const now = params.nowMs ?? Date.now();
  if (!interstitialController.canShow(params.quota, now)) {
    return 'skipped';
  }

  const sdk = getAdMobSdk();

  // Expo Go / Web fallback: trigger safe preview modal without crashing
  if (!sdk) {
    if (params.onShowExpoGoPreview) {
      interstitialController.markShown(now);
      params.onShowExpoGoPreview();
      return 'shown_preview';
    }
    return 'skipped';
  }

  // Native EAS Build path: show preloaded AdMob Interstitial safely with timeout guard
  if (!preloadedInterstitial || !preloadedInterstitialReady) {
    preloadInterstitialAd(params.quota);
    return 'skipped';
  }

  const adToShow = preloadedInterstitial;
  interstitialController.markShown(now);

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(guardTimer);
      disposePreloadedInterstitial();
      preloadInterstitialAd(params.quota);
      resolve();
    };

    const guardTimer = setTimeout(finish, 12_000);

    try {
      const unsubClosed = adToShow.addAdEventListener(
        sdk.AdEventType.CLOSED,
        finish
      );
      const unsubErr = adToShow.addAdEventListener(
        sdk.AdEventType.ERROR,
        finish
      );
      cleanupPreloadListeners.push(unsubClosed, unsubErr);
      void adToShow.show().catch(finish);
    } catch {
      finish();
    }
  });

  return 'shown_native';
}
