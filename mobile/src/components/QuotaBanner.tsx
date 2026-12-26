import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import {
  formatCreditSummaryLabel,
  getCreditRemainingRatio,
  resolveCreditSnapshot
} from '../services/creditHelpers';
import { CreditSnapshot, QuotaSnapshot, UiLanguage } from '../types/models';

interface QuotaBannerProps {
  quota: QuotaSnapshot;
  credits?: CreditSnapshot | null;
  uiLang: UiLanguage;
  onPressUpgrade: () => void;
}

export function QuotaBanner({
  quota,
  credits,
  uiLang,
  onPressUpgrade
}: QuotaBannerProps) {
  const t = getStrings(uiLang);
  const wallet = resolveCreditSnapshot(credits, quota);
  const ratio = getCreditRemainingRatio(wallet);
  const label = formatCreditSummaryLabel(wallet, uiLang);
  const isLowOrEmpty = !wallet.isUnlimited && wallet.balance <= 2;

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>
            {quota.plan === 'unlimited' || quota.isUnlimited
              ? 'UNLIMITED'
              : quota.plan === 'pro'
                ? 'PRO'
                : 'FREE'}
          </Text>
        </View>
        <Text style={styles.statusText} numberOfLines={1} adjustsFontSizeToFit>
          {label}
        </Text>
      </View>

      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            {
              width: `${Math.round(ratio * 100)}%`,
              backgroundColor:
                wallet.balance <= 0
                  ? THEME.danger
                  : isLowOrEmpty
                    ? THEME.warning
                    : THEME.accent
            }
          ]}
        />
      </View>

      {quota.plan === 'free' && (
        <View style={styles.footerRow}>
          <Text style={styles.hintText} numberOfLines={1} adjustsFontSizeToFit>
            {t.home.creditRatesHint}
          </Text>
          <TouchableOpacity
            onPress={onPressUpgrade}
            style={styles.upgradePill}
            accessibilityRole="button"
          >
            <Text style={styles.upgradePillText}>{t.home.upgradeNow}</Text>
          </TouchableOpacity>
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
    borderColor: THEME.border,
    padding: 14,
    gap: 10
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  badge: {
    backgroundColor: THEME.primary,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6
  },
  badgeText: {
    color: THEME.white,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6
  },
  statusText: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '600',
    flex: 1
  },
  track: {
    height: 8,
    borderRadius: 4,
    backgroundColor: THEME.surfaceElevated,
    overflow: 'hidden'
  },
  fill: {
    height: '100%',
    borderRadius: 4
  },
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  hintText: {
    color: THEME.textSecondary,
    fontSize: 12,
    flexShrink: 1
  },
  upgradePill: {
    backgroundColor: THEME.secondarySoftStrong,
    borderWidth: 1,
    borderColor: THEME.secondaryBright,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999
  },
  upgradePillText: {
    color: THEME.secondaryText,
    fontSize: 12,
    fontWeight: '700'
  }
});
