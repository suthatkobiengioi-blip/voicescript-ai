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

interface AdSlotInlineCardProps {
  quota: QuotaSnapshot | null | undefined;
  uiLang: UiLanguage;
  onPressUpgrade: () => void;
}

/**
 * Placement 2: Gentle Inline Ad Card inserted inside HistoryScreen list when
 * a Free user has >= 2 saved scripts.
 * - Hidden (`null`) for Pro / Unlimited / ADMIN_TEST_EMAILS accounts.
 * - Uses native AdMob Banner inside card on EAS Build, or clean preview card in Expo Go.
 */
export function AdSlotInlineCard({
  quota,
  uiLang,
  onPressUpgrade
}: AdSlotInlineCardProps) {
  const [nativeLoadFailed, setNativeLoadFailed] = useState(false);

  if (!shouldShowAds(quota)) {
    return null;
  }

  const t = getStrings(uiLang).ads;
  const sdk = getAdMobSdk();

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.sponsoredPill}>
          <Text style={styles.sponsoredText}>{t.sponsoredBadge}</Text>
        </View>
        <TouchableOpacity
          style={styles.upgradeLink}
          onPress={onPressUpgrade}
          hitSlop={6}
        >
          <Ionicons name="sparkles" size={12} color={THEME.accent} />
          <Text style={styles.upgradeLinkText}>{t.inlineUpgradeCta}</Text>
        </TouchableOpacity>
      </View>

      {sdk && !nativeLoadFailed ? (
        <View style={styles.nativeSlot}>
          <sdk.BannerAd
            unitId={resolveAdUnitId('inline', Platform.OS)}
            size={sdk.BannerAdSize.BANNER}
            requestOptions={DEFAULT_AD_REQUEST_OPTIONS}
            onAdFailedToLoad={() => setNativeLoadFailed(true)}
          />
        </View>
      ) : (
        <View style={styles.previewBox}>
          <Text style={styles.previewTitle}>{t.inlinePreviewTitle}</Text>
          <Text style={styles.previewBody}>{t.inlinePreviewBody}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(148, 163, 184, 0.38)',
    padding: 13,
    gap: 10
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8
  },
  sponsoredPill: {
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.42)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6
  },
  sponsoredText: {
    color: '#FCD34D',
    fontSize: 10,
    fontWeight: '800',
    textTransform: 'uppercase'
  },
  upgradeLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4
  },
  upgradeLinkText: {
    color: THEME.accent,
    fontSize: 11,
    fontWeight: '700'
  },
  nativeSlot: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 54
  },
  previewBox: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 10,
    padding: 12,
    gap: 4
  },
  previewTitle: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700'
  },
  previewBody: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17
  }
});
