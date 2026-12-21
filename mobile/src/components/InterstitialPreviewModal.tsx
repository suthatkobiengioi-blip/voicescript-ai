import React from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { UiLanguage } from '../types/models';

interface InterstitialPreviewModalProps {
  visible: boolean;
  uiLang: UiLanguage;
  onContinue: () => void;
  onUpgrade: () => void;
}

/**
 * Placement 3 Expo Go fallback: cleanly previews the post-generation Interstitial
 * slot for Free accounts when running inside Expo Go (where native AdMob is absent),
 * while real EAS Builds render the native Google AdMob Interstitial SDK.
 */
export function InterstitialPreviewModal({
  visible,
  uiLang,
  onContinue,
  onUpgrade
}: InterstitialPreviewModalProps) {
  const t = getStrings(uiLang).ads;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onContinue}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.topRow}>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{t.badge}</Text>
            </View>
            <TouchableOpacity
              onPress={onContinue}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t.interstitialContinueBtn}
            >
              <Ionicons name="close" size={22} color={THEME.textSecondary} />
            </TouchableOpacity>
          </View>

          <View style={styles.previewFrame}>
            <Ionicons name="megaphone-outline" size={34} color={THEME.accent} />
            <Text style={styles.title}>{t.interstitialTitle}</Text>
            <Text style={styles.body}>{t.interstitialBody}</Text>
          </View>

          <TouchableOpacity
            style={styles.continueBtn}
            onPress={onContinue}
            accessibilityRole="button"
          >
            <Text style={styles.continueBtnText}>
              {t.interstitialContinueBtn}
            </Text>
            <Ionicons name="arrow-forward" size={16} color={THEME.white} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.upgradeBtn}
            onPress={onUpgrade}
            accessibilityRole="button"
          >
            <Ionicons name="sparkles" size={15} color={THEME.accent} />
            <Text style={styles.upgradeBtnText}>
              {t.interstitialUpgradeBtn}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.86)',
    justifyContent: 'center',
    padding: 20
  },
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 18,
    gap: 14
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  badge: {
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.5)',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3
  },
  badgeText: {
    color: '#FCD34D',
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase'
  },
  previewFrame: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(148, 163, 184, 0.35)',
    padding: 20,
    alignItems: 'center',
    gap: 8
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 16,
    fontWeight: '800',
    textAlign: 'center'
  },
  body: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center'
  },
  continueBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: THEME.primary,
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 14
  },
  continueBtnText: {
    color: THEME.white,
    fontSize: 14,
    fontWeight: '700'
  },
  upgradeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8
  },
  upgradeBtnText: {
    color: THEME.accent,
    fontSize: 13,
    fontWeight: '700'
  }
});
