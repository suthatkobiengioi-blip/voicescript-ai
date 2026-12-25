import React, { useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import {
  DEFAULT_AD_REQUEST_OPTIONS,
  getAdMobSdk,
  resolveAdUnitId,
  shouldShowAds
} from '../services/adService';
import { QuotaSnapshot, UiLanguage } from '../types/models';

interface AdSlotBannerProps {
  quota: QuotaSnapshot | null | undefined;
  uiLang: UiLanguage;
  onPressUpgrade?: () => void;
}

/**
 * Placement 1: Compact Adaptive Banner placed cleanly right above the bottom tab bar
 * on HomeScreen and HistoryScreen.
 * - Completely hidden (`null`) for Pro / Unlimited / ADMIN_TEST_EMAILS accounts.
 * - Uses real Google AdMob `BannerAd` (`ANCHORED_ADAPTIVE_BANNER`, non-personalized) on EAS Build.
 * - Renders a clean, accurate-height Preview frame in Expo Go without crashing.
 */
export function AdSlotBanner({
  quota,
  uiLang,
  onPressUpgrade
}: AdSlotBannerProps) {
  const [nativeLoadFailed, setNativeLoadFailed] = useState(false);

  if (!shouldShowAds(quota)) {
    return null;
  }

  const t = getStrings(uiLang).ads;
  const sdk = getAdMobSdk();

  if (sdk && !nativeLoadFailed) {
    const BannerAd = sdk.BannerAd;
    const unitId = resolveAdUnitId('banner', Platform.OS);

    return (
      <View style={styles.nativeContainer}>
        <BannerAd
          unitId={unitId}
          size={sdk.BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
          requestOptions={DEFAULT_AD_REQUEST_OPTIONS}
          onAdFailedToLoad={() => setNativeLoadFailed(true)}
        />
      </View>
    );
  }

  // Expo Go / Web safe layout preview (exact adaptive banner height ~54px)
  return (
    <View style={styles.previewWrapper}>
      <View style={styles.previewLeft}>
        <View style={styles.adTag}>
          <Text style={styles.adTagText}>{t.badge}</Text>
        </View>
        <View style={styles.previewCopy}>
          <Text style={styles.previewTitle} numberOfLines={1}>
            {t.bannerPreviewTitle}
          </Text>
          <Text style={styles.previewSub} numberOfLines={1}>
            {t.bannerPreviewSub}
          </Text>
        </View>
      </View>

      {onPressUpgrade ? (
        <TouchableOpacity
          style={styles.removeBtn}
          onPress={onPressUpgrade}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={t.removeAdsCta}
        >
          <Ionicons name="sparkles" size={12} color={THEME.white} />
          <Text style={styles.removeBtnText} numberOfLines={1}>
            {t.removeAdsCta}
          </Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  nativeContainer: {
    width: '100%',
    minHeight: 54,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: THEME.surface,
    borderTopWidth: 1,
    borderTopColor: THEME.border,
    paddingVertical: 2
  },
  previewWrapper: {
    width: '100%',
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: THEME.surface,
    borderTopWidth: 1,
    borderTopColor: THEME.border,
    paddingHorizontal: 14,
    paddingVertical: 7
  },
  previewLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flex: 1,
    minWidth: 0
  },
  adTag: {
    backgroundColor: THEME.secondarySoftStrong,
    borderWidth: 1,
    borderColor: THEME.secondaryBright,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2
  },
  adTagText: {
    color: THEME.secondaryText,
    fontSize: 10,
    fontWeight: '800',
    textTransform: 'uppercase'
  },
  previewCopy: {
    flex: 1,
    minWidth: 0
  },
  previewTitle: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '700'
  },
  previewSub: {
    color: THEME.textMuted,
    fontSize: 10
  },
  removeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: THEME.primary,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5
  },
  removeBtnText: {
    color: THEME.white,
    fontSize: 11,
    fontWeight: '700'
  }
});
