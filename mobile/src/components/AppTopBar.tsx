import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { formatCompactPlanCreditBadge } from '../services/creditHelpers';
import {
  getAccountAvatarInitial,
  getPlanBadgeLabel
} from '../services/quotaHelpers';
import {
  CreditSnapshot,
  QuotaSnapshot,
  UiLanguage,
  UserAccount
} from '../types/models';

export type MainTabKey = 'home' | 'history' | 'settings';

interface AppTopBarProps {
  activeTab: MainTabKey;
  user: UserAccount;
  quota: QuotaSnapshot;
  credits?: CreditSnapshot | null;
  uiLang: UiLanguage;
  onPressUpgrade: () => void;
  onPressAvatar: () => void;
}

/**
 * Unified compact 1-line top bar (~44px) synchronized across Home, History, and Settings:
 * - Left: localized current screen title (Trang chủ / Home, Lịch sử / History, Cài đặt / Settings)
 * - Right: compact plan + credit pill (FREE • 15 cr / PRO • 250 cr / UNLIMITED) beside the 32x32 avatar
 */
export function AppTopBar({
  activeTab,
  user,
  quota,
  credits,
  uiLang,
  onPressUpgrade,
  onPressAvatar
}: AppTopBarProps) {
  const t = getStrings(uiLang);
  const title = t.tabs[activeTab];
  const avatarInitial = getAccountAvatarInitial(user);
  const planBadge = getPlanBadgeLabel(quota);
  const pillLabel = formatCompactPlanCreditBadge(planBadge, credits);
  const isSettingsActive = activeTab === 'settings';

  return (
    <View style={styles.container}>
      <Text style={styles.title} numberOfLines={1} ellipsizeMode="tail">
        {title}
      </Text>

      <View style={styles.rightGroup}>
        {planBadge === 'FREE' ? (
          <TouchableOpacity
            style={[styles.planBadgePill, styles.planBadgeFree]}
            onPress={onPressUpgrade}
            activeOpacity={0.8}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`${pillLabel} — ${t.home.upgradeNow}`}
          >
            <Ionicons name="sparkles" size={11} color={THEME.secondary} />
            <Text
              style={styles.planBadgeFreeText}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
            >
              {pillLabel}
            </Text>
          </TouchableOpacity>
        ) : (
          <View
            style={[
              styles.planBadgePill,
              planBadge === 'UNLIMITED'
                ? styles.planBadgeUnlimited
                : styles.planBadgePro
            ]}
          >
            <Text
              style={
                planBadge === 'UNLIMITED'
                  ? styles.planBadgeUnlimitedText
                  : styles.planBadgeProText
              }
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
            >
              {pillLabel}
            </Text>
          </View>
        )}

        <TouchableOpacity
          style={[
            styles.accountAvatar,
            isSettingsActive && styles.accountAvatarActive
          ]}
          onPress={onPressAvatar}
          activeOpacity={0.75}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={t.tabs.settings}
        >
          <Text
            style={[
              styles.accountAvatarText,
              isSettingsActive && styles.accountAvatarTextActive
            ]}
          >
            {avatarInitial}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 8,
    gap: 12,
    backgroundColor: THEME.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: THEME.border
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.2,
    flex: 1,
    minWidth: 0
  },
  rightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0
  },
  planBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1
  },
  planBadgeFree: {
    backgroundColor: THEME.primarySoft,
    borderColor: THEME.primarySoftBorder
  },
  planBadgeFreeText: {
    color: THEME.primaryText,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4
  },
  planBadgePro: {
    backgroundColor: THEME.secondarySoftStrong,
    borderColor: THEME.secondaryBright
  },
  planBadgeProText: {
    color: THEME.secondaryText,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4
  },
  planBadgeUnlimited: {
    backgroundColor: THEME.successSoft,
    borderColor: THEME.successSoftBorder
  },
  planBadgeUnlimitedText: {
    color: THEME.successText,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4
  },
  accountAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: THEME.primarySoft,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    alignItems: 'center',
    justifyContent: 'center'
  },
  accountAvatarActive: {
    backgroundColor: THEME.primary,
    borderColor: THEME.primary
  },
  accountAvatarText: {
    color: THEME.primaryText,
    fontSize: 13,
    fontWeight: '800'
  },
  accountAvatarTextActive: {
    color: THEME.white
  }
});
