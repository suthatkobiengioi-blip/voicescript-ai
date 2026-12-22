import React, { useMemo, useState } from 'react';
import {
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DeleteAccountModal } from '../components/DeleteAccountModal';
import { TwoFactorModal } from '../components/TwoFactorModal';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { formatQuotaStatusLabel } from '../services/quotaHelpers';
import { matchesSettingsSearch } from '../services/settingsHelpers';
import { openSystemLanguageSettings } from '../services/systemLanguageService';
import { VoiceScriptApiClient } from '../services/apiClient';
import {
  LanguagePreferenceMode,
  LegalLinks,
  QuotaSnapshot,
  TwoFactorAccountStatus,
  UiLanguage,
  UserAccount
} from '../types/models';

interface SettingsScreenProps {
  api: VoiceScriptApiClient;
  user: UserAccount;
  quota: QuotaSnapshot;
  legal: LegalLinks;
  uiLang: UiLanguage;
  languageMode: LanguagePreferenceMode;
  twoFactorStatus: TwoFactorAccountStatus;
  onChangeLanguageMode: (mode: LanguagePreferenceMode) => void;
  onChangeTwoFactorStatus: (next: TwoFactorAccountStatus) => void;
  onOpenUpgrade: () => void;
  onRestorePurchases: () => void;
  onSignOut: () => void;
  onDeleteAccount: () => Promise<void>;
}

export function SettingsScreen({
  api,
  user,
  quota,
  legal,
  uiLang,
  languageMode,
  twoFactorStatus,
  onChangeLanguageMode,
  onChangeTwoFactorStatus,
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

  const [searchQuery, setSearchQuery] = useState('');
  const [twoFactorModalOpen, setTwoFactorModalOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const planBadgeLabel =
    quota.plan === 'unlimited' || quota.isUnlimited
      ? t.settings.unlimitedBadge
      : quota.plan === 'pro'
        ? t.settings.proBadge
        : t.settings.freeBadge;

  const avatarInitial = (
    user.displayName?.trim() ||
    user.email?.trim() ||
    'T'
  )
    .charAt(0)
    .toUpperCase();

  const currentLanguageLabel = uiLang === 'vi' ? 'Tiếng Việt' : 'English';

  const securityStatusLabel = twoFactorStatus.enabled
    ? `${t.settings.securityStatusEnabled} (TOTP)`
    : t.settings.securityStatusDisabled;

  const visibility = useMemo(() => {
    const q = searchQuery;

    const showAccountPlan = matchesSettingsSearch(q, [
      t.settings.accountAndSecurityGroup,
      t.settings.accountSection,
      t.settings.planSection,
      user.displayName,
      user.email,
      planBadgeLabel,
      formatQuotaStatusLabel(quota, uiLang),
      t.settings.adFreeProActive,
      t.settings.freeAdsNotice,
      'tai khoan',
      'goi dich vu',
      'quang cao',
      'account',
      'plan',
      'subscription',
      'pro',
      'unlimited',
      'free'
    ]);

    const showRestore = matchesSettingsSearch(q, [
      t.settings.accountAndSecurityGroup,
      t.settings.restoreBtn,
      'khoi phuc giao dich',
      'restore purchases',
      'billing',
      'store'
    ]);

    const showSecurity2fa = matchesSettingsSearch(q, [
      t.settings.accountAndSecurityGroup,
      t.settings.securityRowTitle,
      t.settings.securityRowSubtitle,
      securityStatusLabel,
      'bao mat',
      'xac thuc hai yeu to',
      '2fa',
      'two factor',
      'totp',
      'passkey',
      'sms',
      'security',
      'mat khau'
    ]);

    const showLanguage = matchesSettingsSearch(q, [
      t.settings.languageGroup,
      t.settings.currentLanguageLabel,
      t.settings.openIphoneLanguageBtn,
      t.settings.openIphoneLanguageSub,
      t.settings.quickLanguageLabel,
      t.settings.followSystemOption,
      currentLanguageLabel,
      'ngon ngu',
      'tieng viet',
      'english',
      'iphone',
      'ios settings',
      'language',
      'locale'
    ]);

    const showPrivacy = matchesSettingsSearch(q, [
      t.settings.legalSection,
      t.settings.privacyPolicy,
      'phap ly',
      'chinh sach bao mat',
      'privacy policy',
      'legal'
    ]);

    const showTerms = matchesSettingsSearch(q, [
      t.settings.legalSection,
      t.settings.termsOfUse,
      'phap ly',
      'dieu khoan su dung',
      'terms of use',
      'legal'
    ]);

    const showSignOut = matchesSettingsSearch(q, [
      t.settings.sessionDangerGroup,
      t.settings.signOutBtn,
      'phien',
      'dang xuat',
      'sign out',
      'logout'
    ]);

    const showDeleteAccount = matchesSettingsSearch(q, [
      t.settings.sessionDangerGroup,
      t.settings.dangerSection,
      t.settings.deleteAccountBtn,
      'vung nguy hiem',
      'xoa tai khoan vinh vien',
      'danger zone',
      'delete account'
    ]);

    const showGroup1 = showAccountPlan || showRestore || showSecurity2fa;
    const showGroup2 = showLanguage;
    const showGroup3 = showPrivacy || showTerms;
    const showGroup4 = showSignOut || showDeleteAccount;

    return {
      showAccountPlan,
      showRestore,
      showSecurity2fa,
      showLanguage,
      showPrivacy,
      showTerms,
      showSignOut,
      showDeleteAccount,
      showGroup1,
      showGroup2,
      showGroup3,
      showGroup4,
      hasAnyMatch: showGroup1 || showGroup2 || showGroup3 || showGroup4
    };
  }, [
    searchQuery,
    t,
    user.displayName,
    user.email,
    planBadgeLabel,
    quota,
    uiLang,
    securityStatusLabel,
    currentLanguageLabel
  ]);

  const handleOpenIphoneLanguageSettings = async () => {
    // Switch preference mode to 'system' so returning from iOS Settings auto-syncs via AppState + expo-localization
    onChangeLanguageMode('system');
    const opened = await openSystemLanguageSettings();
    if (!opened) {
      Alert.alert(
        t.settings.openSettingsFallbackTitle,
        t.settings.openSettingsFallbackBody
      );
    }
  };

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
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {/* Compact Top Search Bar */}
      <View style={styles.searchBar}>
        <Ionicons name="search" size={16} color={THEME.textMuted} />
        <TextInput
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder={t.settings.searchPlaceholder}
          placeholderTextColor={THEME.textMuted}
          returnKeyType="search"
          autoCorrect={false}
          style={styles.searchInput}
        />
        {searchQuery.length > 0 ? (
          <TouchableOpacity
            onPress={() => setSearchQuery('')}
            accessibilityLabel={t.settings.clearSearchLabel}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="close-circle" size={18} color={THEME.textMuted} />
          </TouchableOpacity>
        ) : null}
      </View>

      {!visibility.hasAnyMatch ? (
        <View style={styles.emptyCard}>
          <Ionicons name="search-outline" size={26} color={THEME.textMuted} />
          <Text style={styles.emptyTitle}>
            {t.settings.noSearchResultsTitle}
          </Text>
          <Text style={styles.emptySubtitle}>
            {t.settings.noSearchResultsSubtitle}
          </Text>
          <TouchableOpacity
            style={styles.clearSearchBtn}
            onPress={() => setSearchQuery('')}
          >
            <Text style={styles.clearSearchBtnText}>
              {t.settings.clearSearchBtn}
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* GROUP 1: Account, Plan & Security */}
      {visibility.showGroup1 ? (
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeader}>
            {t.settings.accountAndSecurityGroup}
          </Text>
          <View style={styles.groupedCard}>
            {visibility.showAccountPlan ? (
              <View style={styles.accountBlock}>
                <View style={styles.accountTopRow}>
                  <View style={styles.avatarCircle}>
                    <Text style={styles.avatarInitial}>{avatarInitial}</Text>
                  </View>
                  <View style={styles.accountIdentity}>
                    <Text style={styles.accountName} numberOfLines={1}>
                      {user.displayName}
                    </Text>
                    <Text style={styles.accountEmail} numberOfLines={1}>
                      {user.email}
                    </Text>
                  </View>
                </View>

                <View style={styles.planMetaRow}>
                  <View
                    style={[
                      styles.planBadge,
                      isPro ? styles.proBadge : styles.freeBadge
                    ]}
                  >
                    <Text style={styles.planBadgeText}>{planBadgeLabel}</Text>
                  </View>
                  <Text style={styles.quotaSummary}>
                    {formatQuotaStatusLabel(quota, uiLang)}
                  </Text>
                </View>

                <Text style={styles.fairUseNote}>
                  {quota.fairUsePolicyNote[uiLang]}
                </Text>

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
                    {isPro
                      ? t.settings.adFreeProActive
                      : t.settings.freeAdsNotice}
                  </Text>
                </View>

                {quota.plan === 'free' ? (
                  <TouchableOpacity
                    style={styles.upgradeBtn}
                    onPress={onOpenUpgrade}
                  >
                    <Ionicons name="sparkles" size={17} color={THEME.white} />
                    <Text style={styles.upgradeBtnText}>
                      {t.settings.upgradeBtn}
                    </Text>
                  </TouchableOpacity>
                ) : quota.plan === 'pro' ? (
                  <TouchableOpacity
                    style={styles.outlineBtn}
                    onPress={() =>
                      Linking.openURL(
                        'https://apps.apple.com/account/subscriptions'
                      )
                    }
                  >
                    <Text style={styles.outlineBtnText}>
                      {t.settings.manageProBtn}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}

            {visibility.showAccountPlan && visibility.showRestore ? (
              <View style={styles.insetDivider} />
            ) : null}

            {visibility.showRestore ? (
              <TouchableOpacity
                style={styles.listRow}
                onPress={onRestorePurchases}
                activeOpacity={0.7}
              >
                <View style={[styles.rowIconBox, styles.iconBoxIndigo]}>
                  <Ionicons name="refresh" size={17} color="#A5B4FC" />
                </View>
                <Text style={styles.rowTitleFlex} numberOfLines={1}>
                  {t.settings.restoreBtn}
                </Text>
                <Ionicons
                  name="chevron-forward"
                  size={17}
                  color={THEME.textMuted}
                />
              </TouchableOpacity>
            ) : null}

            {(visibility.showAccountPlan || visibility.showRestore) &&
            visibility.showSecurity2fa ? (
              <View style={styles.insetDivider} />
            ) : null}

            {visibility.showSecurity2fa ? (
              <TouchableOpacity
                style={styles.listRow}
                onPress={() => setTwoFactorModalOpen(true)}
                activeOpacity={0.7}
              >
                <View style={[styles.rowIconBox, styles.iconBoxEmerald]}>
                  <Ionicons
                    name="shield-checkmark-outline"
                    size={17}
                    color="#6EE7B7"
                  />
                </View>
                <View style={styles.rowTextStack}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {t.settings.securityRowTitle}
                  </Text>
                  <Text style={styles.rowSubtitle} numberOfLines={1}>
                    {t.settings.securityRowSubtitle}
                  </Text>
                </View>
                <View
                  style={[
                    styles.statusBadge,
                    twoFactorStatus.enabled
                      ? styles.statusBadgeOn
                      : styles.statusBadgeOff
                  ]}
                >
                  <Text
                    style={[
                      styles.statusBadgeText,
                      twoFactorStatus.enabled
                        ? styles.statusBadgeTextOn
                        : styles.statusBadgeTextOff
                    ]}
                    numberOfLines={1}
                  >
                    {twoFactorStatus.enabled
                      ? t.settings.securityStatusEnabled
                      : t.settings.securityStatusDisabled}
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={17}
                  color={THEME.textMuted}
                />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* GROUP 2: Language (Connected to iPhone Settings + In-App Fallback) */}
      {visibility.showGroup2 ? (
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeader}>{t.settings.languageGroup}</Text>
          <View style={styles.groupedCard}>
            <View style={styles.listRowStatic}>
              <View style={[styles.rowIconBox, styles.iconBoxCyan]}>
                <Ionicons name="globe-outline" size={17} color={THEME.accent} />
              </View>
              <Text style={styles.rowTitleFlex} numberOfLines={1}>
                {t.settings.currentLanguageLabel}
              </Text>
              <View style={styles.langValueWrap}>
                <Text style={styles.rowValue}>{currentLanguageLabel}</Text>
                <View style={styles.syncModePill}>
                  <Text style={styles.syncModePillText}>
                    {languageMode === 'system'
                      ? t.settings.languageFollowSystemBadge
                      : t.settings.languageInAppBadge}
                  </Text>
                </View>
              </View>
            </View>

            <View style={styles.insetDivider} />

            <TouchableOpacity
              style={styles.listRow}
              onPress={() => void handleOpenIphoneLanguageSettings()}
              activeOpacity={0.7}
            >
              <View style={[styles.rowIconBox, styles.iconBoxIndigo]}>
                <Ionicons
                  name="settings-outline"
                  size={17}
                  color="#A5B4FC"
                />
              </View>
              <View style={styles.rowTextStack}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {t.settings.openIphoneLanguageBtn}
                </Text>
                <Text style={styles.rowSubtitle} numberOfLines={1}>
                  {t.settings.openIphoneLanguageSub}
                </Text>
              </View>
              <Ionicons
                name="chevron-forward"
                size={17}
                color={THEME.textMuted}
              />
            </TouchableOpacity>

            <View style={styles.insetDivider} />

            <View style={styles.quickLangBlock}>
              <Text style={styles.quickLangLabel}>
                {t.settings.quickLanguageLabel}
              </Text>
              <View style={styles.quickLangRow}>
                {(
                  [
                    {
                      key: 'system',
                      label: t.settings.followSystemOption
                    },
                    { key: 'vi', label: 'Tiếng Việt' },
                    { key: 'en', label: 'English' }
                  ] as const
                ).map((opt) => {
                  const active = languageMode === opt.key;
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      style={[
                        styles.quickLangPill,
                        active && styles.quickLangPillActive
                      ]}
                      onPress={() => onChangeLanguageMode(opt.key)}
                    >
                      <Text
                        style={[
                          styles.quickLangPillText,
                          active && styles.quickLangPillTextActive
                        ]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.85}
                      >
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>
        </View>
      ) : null}

      {/* GROUP 3: Legal & Policies */}
      {visibility.showGroup3 ? (
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeader}>{t.settings.legalSection}</Text>
          <View style={styles.groupedCard}>
            {visibility.showPrivacy ? (
              <TouchableOpacity
                style={styles.listRow}
                onPress={() => Linking.openURL(legal.privacyPolicyUrl)}
                activeOpacity={0.7}
              >
                <View style={[styles.rowIconBox, styles.iconBoxCyan]}>
                  <Ionicons
                    name="shield-outline"
                    size={17}
                    color={THEME.accent}
                  />
                </View>
                <Text style={styles.rowTitleFlex} numberOfLines={1}>
                  {t.settings.privacyPolicy}
                </Text>
                <Ionicons
                  name="open-outline"
                  size={16}
                  color={THEME.textMuted}
                />
              </TouchableOpacity>
            ) : null}

            {visibility.showPrivacy && visibility.showTerms ? (
              <View style={styles.insetDivider} />
            ) : null}

            {visibility.showTerms ? (
              <TouchableOpacity
                style={styles.listRow}
                onPress={() => Linking.openURL(legal.termsOfUseUrl)}
                activeOpacity={0.7}
              >
                <View style={[styles.rowIconBox, styles.iconBoxCyan]}>
                  <Ionicons
                    name="document-text-outline"
                    size={17}
                    color={THEME.accent}
                  />
                </View>
                <Text style={styles.rowTitleFlex} numberOfLines={1}>
                  {t.settings.termsOfUse}
                </Text>
                <Ionicons
                  name="open-outline"
                  size={16}
                  color={THEME.textMuted}
                />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* GROUP 4: Session & Danger Zone */}
      {visibility.showGroup4 ? (
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeader}>
            {t.settings.sessionDangerGroup}
          </Text>
          <View style={styles.groupedCard}>
            {visibility.showSignOut ? (
              <TouchableOpacity
                style={styles.listRow}
                onPress={onSignOut}
                activeOpacity={0.7}
              >
                <View style={[styles.rowIconBox, styles.iconBoxNeutral]}>
                  <Ionicons
                    name="log-out-outline"
                    size={17}
                    color={THEME.textPrimary}
                  />
                </View>
                <Text style={styles.rowTitleFlex} numberOfLines={1}>
                  {t.settings.signOutBtn}
                </Text>
                <Ionicons
                  name="chevron-forward"
                  size={17}
                  color={THEME.textMuted}
                />
              </TouchableOpacity>
            ) : null}

            {visibility.showSignOut && visibility.showDeleteAccount ? (
              <View style={styles.insetDivider} />
            ) : null}

            {visibility.showDeleteAccount ? (
              <TouchableOpacity
                style={styles.listRow}
                onPress={() => setDeleteModalOpen(true)}
                activeOpacity={0.7}
              >
                <View style={[styles.rowIconBox, styles.iconBoxDanger]}>
                  <Ionicons name="trash-outline" size={17} color="#FCA5A5" />
                </View>
                <Text style={styles.dangerRowTitle} numberOfLines={1}>
                  {t.settings.deleteAccountBtn}
                </Text>
                <Ionicons name="chevron-forward" size={17} color="#F87171" />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      ) : null}

      <Text style={styles.brandFooter}>{t.appTitle} • v1.0.0</Text>

      <TwoFactorModal
        visible={twoFactorModalOpen}
        mode="manage"
        api={api}
        uiLang={uiLang}
        userEmail={user.email}
        status={twoFactorStatus}
        onStatusUpdated={onChangeTwoFactorStatus}
        onClose={() => setTwoFactorModalOpen(false)}
      />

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
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 40,
    gap: 18
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 40,
    gap: 8
  },
  searchInput: {
    flex: 1,
    color: THEME.textPrimary,
    fontSize: 14,
    paddingVertical: 0
  },
  emptyCard: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 20,
    alignItems: 'center',
    gap: 8
  },
  emptyTitle: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center'
  },
  emptySubtitle: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center'
  },
  clearSearchBtn: {
    marginTop: 4,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8
  },
  clearSearchBtnText: {
    color: THEME.accent,
    fontSize: 13,
    fontWeight: '600'
  },
  sectionBlock: {
    gap: 7
  },
  sectionHeader: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    paddingHorizontal: 12
  },
  groupedCard: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    overflow: 'hidden'
  },
  accountBlock: {
    padding: 15,
    gap: 10
  },
  accountTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12
  },
  avatarCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(99, 102, 241, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(129, 140, 248, 0.5)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  avatarInitial: {
    color: THEME.white,
    fontSize: 17,
    fontWeight: '800'
  },
  accountIdentity: {
    flex: 1,
    gap: 2
  },
  accountName: {
    color: THEME.textPrimary,
    fontSize: 16,
    fontWeight: '700'
  },
  accountEmail: {
    color: THEME.textSecondary,
    fontSize: 13
  },
  planMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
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
    fontSize: 13,
    fontWeight: '600'
  },
  fairUseNote: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17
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
    borderColor: 'rgba(16, 185, 129, 0.38)'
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
    paddingVertical: 12,
    paddingHorizontal: 14
  },
  upgradeBtnText: {
    color: THEME.white,
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center'
  },
  outlineBtn: {
    borderWidth: 1,
    borderColor: THEME.primary,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center'
  },
  outlineBtnText: {
    color: THEME.accent,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center'
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 12
  },
  listRowStatic: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 12
  },
  rowIconBox: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center'
  },
  iconBoxIndigo: {
    backgroundColor: 'rgba(99, 102, 241, 0.2)'
  },
  iconBoxEmerald: {
    backgroundColor: 'rgba(16, 185, 129, 0.2)'
  },
  iconBoxCyan: {
    backgroundColor: 'rgba(34, 211, 238, 0.16)'
  },
  iconBoxNeutral: {
    backgroundColor: THEME.surfaceElevated
  },
  iconBoxDanger: {
    backgroundColor: 'rgba(239, 68, 68, 0.2)'
  },
  rowTextStack: {
    flex: 1,
    gap: 2
  },
  rowTitle: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '600',
    flexShrink: 1
  },
  rowTitleFlex: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '600',
    flex: 1
  },
  rowSubtitle: {
    color: THEME.textSecondary,
    fontSize: 12
  },
  dangerRowTitle: {
    color: '#F87171',
    fontSize: 14,
    fontWeight: '600',
    flex: 1
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999
  },
  statusBadgeOn: {
    backgroundColor: 'rgba(16, 185, 129, 0.18)'
  },
  statusBadgeOff: {
    backgroundColor: THEME.surfaceElevated
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '700'
  },
  statusBadgeTextOn: {
    color: '#6EE7B7'
  },
  statusBadgeTextOff: {
    color: THEME.textSecondary
  },
  langValueWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginLeft: 'auto'
  },
  rowValue: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '600'
  },
  syncModePill: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3
  },
  syncModePillText: {
    color: THEME.textSecondary,
    fontSize: 10,
    fontWeight: '700'
  },
  quickLangBlock: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8
  },
  quickLangLabel: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600'
  },
  quickLangRow: {
    flexDirection: 'row',
    gap: 8
  },
  quickLangPill: {
    flex: 1,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center'
  },
  quickLangPillActive: {
    borderColor: THEME.primary,
    backgroundColor: 'rgba(99, 102, 241, 0.25)'
  },
  quickLangPillText: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600'
  },
  quickLangPillTextActive: {
    color: THEME.white,
    fontWeight: '700'
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: THEME.border,
    marginLeft: 56
  },
  brandFooter: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 2
  }
});
