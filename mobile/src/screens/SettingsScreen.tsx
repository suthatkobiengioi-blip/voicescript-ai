import React, { useState } from 'react';
import {
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DeleteAccountModal } from '../components/DeleteAccountModal';
import { ProVoiceSelector } from '../components/ProVoiceSelector';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { formatQuotaStatusLabel } from '../services/quotaHelpers';
import {
  LegalLinks,
  QuotaSnapshot,
  UiLanguage,
  UserAccount,
  VoicePreference
} from '../types/models';

interface SettingsScreenProps {
  user: UserAccount;
  quota: QuotaSnapshot;
  legal: LegalLinks;
  uiLang: UiLanguage;
  voicePreference: VoicePreference;
  onChangeVoicePreference: (next: VoicePreference) => void;
  onChangeUiLang: (lang: UiLanguage) => void;
  onOpenUpgrade: () => void;
  onRestorePurchases: () => void;
  onSignOut: () => void;
  onDeleteAccount: () => Promise<void>;
}

export function SettingsScreen({
  user,
  quota,
  legal,
  uiLang,
  voicePreference,
  onChangeVoicePreference,
  onChangeUiLang,
  onOpenUpgrade,
  onRestorePurchases,
  onSignOut,
  onDeleteAccount
}: SettingsScreenProps) {
  const t = getStrings(uiLang);
  const isPro =
    quota.plan === 'pro' ||
    quota.plan === 'unlimited' ||
    Boolean(quota.isUnlimited);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      await onDeleteAccount();
      setDeleteModalOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Account info */}
      <View style={styles.card}>
        <Text style={styles.sectionLabel}>{t.settings.accountSection}</Text>
        <Text style={styles.accountName}>{user.displayName}</Text>
        <Text style={styles.accountEmail}>{user.email}</Text>
      </View>

      {/* Current Subscription Plan */}
      <View style={styles.card}>
        <Text style={styles.sectionLabel}>{t.settings.planSection}</Text>
        <View style={styles.planRow}>
          <View
            style={[
              styles.planBadge,
              quota.plan === 'pro' || quota.plan === 'unlimited' || quota.isUnlimited
                ? styles.proBadge
                : styles.freeBadge
            ]}
          >
            <Text style={styles.planBadgeText}>
              {quota.plan === 'unlimited' || quota.isUnlimited
                ? t.settings.unlimitedBadge
                : quota.plan === 'pro'
                  ? t.settings.proBadge
                  : t.settings.freeBadge}
            </Text>
          </View>
          <Text style={styles.quotaSummary}>
            {formatQuotaStatusLabel(quota, uiLang)}
          </Text>
        </View>

        <Text style={styles.fairUseNote}>{quota.fairUsePolicyNote[uiLang]}</Text>

        <View
          style={[
            styles.adBenefitRow,
            isPro ? styles.adBenefitRowPro : styles.adBenefitRowFree
          ]}
        >
          <Ionicons
            name={isPro ? 'shield-checkmark' : 'megaphone-outline'}
            size={15}
            color={isPro ? THEME.success : THEME.textSecondary}
          />
          <Text
            style={[
              styles.adBenefitText,
              isPro && styles.adBenefitTextPro
            ]}
          >
            {isPro ? t.settings.adFreeProActive : t.settings.freeAdsNotice}
          </Text>
        </View>

        {quota.plan === 'free' ? (
          <TouchableOpacity style={styles.upgradeBtn} onPress={onOpenUpgrade}>
            <Ionicons name="sparkles" size={18} color={THEME.white} />
            <Text style={styles.upgradeBtnText}>{t.settings.upgradeBtn}</Text>
          </TouchableOpacity>
        ) : quota.plan === 'pro' ? (
          <TouchableOpacity
            style={styles.outlineBtn}
            onPress={() =>
              Linking.openURL('https://apps.apple.com/account/subscriptions')
            }
          >
            <Text style={styles.outlineBtnText}>{t.settings.manageProBtn}</Text>
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity style={styles.linkRow} onPress={onRestorePurchases}>
          <Ionicons name="refresh" size={18} color={THEME.accent} />
          <Text style={styles.linkRowText}>{t.settings.restoreBtn}</Text>
        </TouchableOpacity>
      </View>

      {/* Premium AI Voices (PRO) */}
      <ProVoiceSelector
        uiLang={uiLang}
        isPro={isPro}
        voicePreference={voicePreference}
        onChangeVoicePreference={onChangeVoicePreference}
        onOpenUpgrade={onOpenUpgrade}
      />

      {/* App Language */}
      <View style={styles.card}>
        <Text style={styles.sectionLabel}>{t.settings.uiLangSection}</Text>
        <View style={styles.langRow}>
          <TouchableOpacity
            style={[styles.langBtn, uiLang === 'vi' && styles.langBtnActive]}
            onPress={() => onChangeUiLang('vi')}
          >
            <Text style={styles.langBtnText}>Tiếng Việt</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.langBtn, uiLang === 'en' && styles.langBtnActive]}
            onPress={() => onChangeUiLang('en')}
          >
            <Text style={styles.langBtnText}>English</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Legal URLs (Required by Apple App Store & Google Play) */}
      <View style={styles.card}>
        <Text style={styles.sectionLabel}>{t.settings.legalSection}</Text>
        <TouchableOpacity
          style={styles.linkRow}
          onPress={() => Linking.openURL(legal.privacyPolicyUrl)}
        >
          <Ionicons
            name="shield-checkmark-outline"
            size={18}
            color={THEME.accent}
          />
          <Text style={styles.linkRowText}>{t.settings.privacyPolicy}</Text>
          <Ionicons name="open-outline" size={16} color={THEME.textMuted} />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.linkRow}
          onPress={() => Linking.openURL(legal.termsOfUseUrl)}
        >
          <Ionicons
            name="document-text-outline"
            size={18}
            color={THEME.accent}
          />
          <Text style={styles.linkRowText}>{t.settings.termsOfUse}</Text>
          <Ionicons name="open-outline" size={16} color={THEME.textMuted} />
        </TouchableOpacity>
      </View>

      {/* Sign out & Permanent Account Deletion */}
      <TouchableOpacity style={styles.signOutBtn} onPress={onSignOut}>
        <Ionicons name="log-out-outline" size={18} color={THEME.textPrimary} />
        <Text style={styles.signOutText}>{t.settings.signOutBtn}</Text>
      </TouchableOpacity>

      <View style={styles.dangerCard}>
        <Text style={styles.dangerTitle}>{t.settings.dangerSection}</Text>
        <TouchableOpacity
          style={styles.deleteBtn}
          onPress={() => setDeleteModalOpen(true)}
        >
          <Ionicons name="trash-outline" size={18} color={THEME.white} />
          <Text style={styles.deleteBtnText}>{t.settings.deleteAccountBtn}</Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.brandFooter}>{t.appTitle} • v1.0.0</Text>

      <DeleteAccountModal
        visible={deleteModalOpen}
        uiLang={uiLang}
        loading={deleting}
        onConfirmDelete={handleConfirmDelete}
        onClose={() => setDeleteModalOpen(false)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.bg
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 10,
    gap: 14,
    paddingBottom: 36
  },
  brandFooter: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 4
  },
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 16,
    gap: 10
  },
  sectionLabel: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6
  },
  accountName: {
    color: THEME.textPrimary,
    fontSize: 17,
    fontWeight: '700'
  },
  accountEmail: {
    color: THEME.textSecondary,
    fontSize: 14
  },
  planRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap'
  },
  planBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999
  },
  freeBadge: {
    backgroundColor: THEME.surfaceElevated
  },
  proBadge: {
    backgroundColor: THEME.primary
  },
  planBadgeText: {
    color: THEME.white,
    fontSize: 11,
    fontWeight: '800'
  },
  quotaSummary: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '600'
  },
  fairUseNote: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 18
  },
  adBenefitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1
  },
  adBenefitRowPro: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderColor: 'rgba(16, 185, 129, 0.4)'
  },
  adBenefitRowFree: {
    backgroundColor: THEME.surfaceElevated,
    borderColor: THEME.border
  },
  adBenefitText: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    flex: 1
  },
  adBenefitTextPro: {
    color: '#A7F3D0',
    fontWeight: '600'
  },
  upgradeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.primary,
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 14
  },
  upgradeBtnText: {
    color: THEME.white,
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center'
  },
  outlineBtn: {
    borderWidth: 1,
    borderColor: THEME.primary,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: 'center'
  },
  outlineBtnText: {
    color: THEME.accent,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center'
  },
  langRow: {
    flexDirection: 'row',
    gap: 10
  },
  langBtn: {
    flex: 1,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center'
  },
  langBtnActive: {
    borderColor: THEME.primary,
    backgroundColor: 'rgba(99, 102, 241, 0.25)'
  },
  langBtnText: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '600'
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6
  },
  linkRowText: {
    color: THEME.textPrimary,
    fontSize: 14,
    flex: 1
  },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 14
  },
  signOutText: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1
  },
  dangerCard: {
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.45)',
    padding: 16,
    gap: 10
  },
  dangerTitle: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase'
  },
  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.danger,
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 14
  },
  deleteBtnText: {
    color: THEME.white,
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center'
  }
});
