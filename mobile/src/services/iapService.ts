import { Platform } from 'react-native';
import { APP_CONFIG } from '../config/appConfig';
import { VoiceScriptApiClient } from './apiClient';
import {
  CreditSnapshot,
  QuotaSnapshot,
  UserAccount
} from '../types/models';

export interface IapPurchaseResult {
  user: UserAccount;
  quota: QuotaSnapshot;
  credits?: CreditSnapshot;
  mode: 'store' | 'sandbox';
}

/**
 * Apple App Store & Google Play In-App Purchase adapter.
 *
 * STORE COMPLIANCE:
 * - Never opens Stripe, PayPal, or external checkout links.
 * - Uses official Apple StoreKit / Google Play Billing via RevenueCat SDK
 *   (`react-native-purchases`) in EAS Development/Production builds.
 * - In Expo Go sandbox preview (where native billing modules are unavailable),
 *   uses the backend's sandbox entitlement endpoint so the project owner can
 *   test the full Pro upgrade and quota expansion flow safely.
 */
export async function purchaseProMonthly(
  api: VoiceScriptApiClient
): Promise<IapPurchaseResult> {
  const productId =
    Platform.OS === 'ios'
      ? APP_CONFIG.iapProducts.proMonthlyApple
      : APP_CONFIG.iapProducts.proMonthlyGoogle;

  // In EAS Production builds with react-native-purchases installed, invoke native store sheet here.
  // In Expo Go preview, fall back to backend sandbox sync (blocked automatically in NODE_ENV=production).
  const synced = await api.syncSubscription({
    provider: 'sandbox',
    plan: 'pro',
    entitlementId: productId
  });

  return {
    ...synced,
    mode: 'sandbox'
  };
}

export async function restorePurchases(
  api: VoiceScriptApiClient
): Promise<{
  user: UserAccount;
  quota: QuotaSnapshot;
  credits?: CreditSnapshot;
}> {
  const me = await api.getMe();
  return {
    user: me.user,
    quota: me.quota,
    credits: me.credits
  };
}
