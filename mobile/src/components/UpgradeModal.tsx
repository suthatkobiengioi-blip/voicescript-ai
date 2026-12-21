import React from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { LegalLinks, UiLanguage } from '../types/models';

interface UpgradeModalProps {
  visible: boolean;
  uiLang: UiLanguage;
  legal: LegalLinks;
  loading: boolean;
  onClose: () => void;
  onSubscribe: () => void;
  onRestore: () => void;
}

export function UpgradeModal({
  visible,
  uiLang,
  legal,
  loading,
  onClose,
  onSubscribe,
  onRestore
}: UpgradeModalProps) {
  const t = getStrings(uiLang);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <ScrollView
            contentContainerStyle={styles.sheetContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.topRow}>
              <View style={styles.proTag}>
                <Ionicons name="sparkles" size={14} color={THEME.white} />
                <Text style={styles.proTagText}>VOICESCRIPT PRO</Text>
              </View>
              <TouchableOpacity
                onPress={onClose}
                hitSlop={8}
                accessibilityLabel={t.upgrade.closeBtn}
              >
                <Ionicons name="close" size={24} color={THEME.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={styles.title}>{t.upgrade.title}</Text>
            <Text style={styles.price}>{t.upgrade.price}</Text>
            <Text style={styles.subtitle}>{t.upgrade.subtitle}</Text>

            <View style={styles.featureList}>
              {[
                t.upgrade.feature1,
                t.upgrade.feature2,
                t.upgrade.feature3,
                t.upgrade.feature4
              ].map((feature) => (
                <View key={feature} style={styles.featureRow}>
                  <Ionicons
                    name="checkmark-circle"
                    size={20}
                    color={THEME.success}
                  />
                  <Text style={styles.featureText}>{feature}</Text>
                </View>
              ))}
            </View>

            <View style={styles.fairUseBox}>
              <Text style={styles.fairUseTitle}>{t.upgrade.fairUseTitle}</Text>
              <Text style={styles.fairUseBody}>{t.upgrade.fairUseBody}</Text>
            </View>

            <TouchableOpacity
              style={[styles.primaryBtn, loading && styles.disabledBtn]}
              onPress={onSubscribe}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color={THEME.white} />
              ) : (
                <Text style={styles.primaryBtnText}>{t.upgrade.subscribeBtn}</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={onRestore}
              disabled={loading}
            >
              <Text style={styles.secondaryBtnText}>{t.upgrade.restoreBtn}</Text>
            </TouchableOpacity>

            <View style={styles.legalRow}>
              <TouchableOpacity
                onPress={() => Linking.openURL(legal.privacyPolicyUrl)}
              >
                <Text style={styles.legalLink}>{t.settings.privacyPolicy}</Text>
              </TouchableOpacity>
              <Text style={styles.legalSep}>•</Text>
              <TouchableOpacity onPress={() => Linking.openURL(legal.termsOfUseUrl)}>
                <Text style={styles.legalLink}>{t.settings.termsOfUse}</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.8)',
    justifyContent: 'flex-end'
  },
  sheet: {
    backgroundColor: THEME.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderColor: THEME.border,
    maxHeight: '90%'
  },
  sheetContent: {
    padding: 20,
    paddingBottom: 32,
    gap: 12
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  proTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: THEME.primary,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999
  },
  proTagText: {
    color: THEME.white,
    fontSize: 11,
    fontWeight: '700'
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 22,
    fontWeight: '800'
  },
  price: {
    color: THEME.accent,
    fontSize: 20,
    fontWeight: '800'
  },
  subtitle: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 18
  },
  featureList: {
    gap: 8,
    marginVertical: 4
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  featureText: {
    color: THEME.textPrimary,
    fontSize: 14,
    flex: 1
  },
  fairUseBox: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 12,
    padding: 12,
    gap: 4
  },
  fairUseTitle: {
    color: THEME.warning,
    fontSize: 12,
    fontWeight: '700'
  },
  fairUseBody: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17
  },
  primaryBtn: {
    backgroundColor: THEME.primary,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: 'center'
  },
  disabledBtn: {
    opacity: 0.6
  },
  primaryBtnText: {
    color: THEME.white,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center'
  },
  secondaryBtn: {
    paddingVertical: 10,
    alignItems: 'center'
  },
  secondaryBtnText: {
    color: THEME.accent,
    fontSize: 14,
    fontWeight: '600'
  },
  legalRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    columnGap: 8,
    rowGap: 6,
    paddingHorizontal: 4,
    marginBottom: 8
  },
  legalLink: {
    color: THEME.textMuted,
    fontSize: 11,
    textDecorationLine: 'underline',
    textAlign: 'center',
    flexShrink: 1
  },
  legalSep: {
    color: THEME.textMuted,
    fontSize: 11
  }
});
