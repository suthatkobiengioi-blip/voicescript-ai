import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Pressable,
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
import { APP_CONFIG } from '../config/appConfig';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { VoiceScriptApiClient } from '../services/apiClient';
import {
  formatCreditLedgerReason,
  formatCreditSummaryLabel,
  resolveCreditSnapshot
} from '../services/creditHelpers';
import { matchesSettingsSearch } from '../services/settingsHelpers';
import { openSystemLanguageSettings } from '../services/systemLanguageService';
import {
  CreditLedgerEntry,
  CreditSnapshot,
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
  credits?: CreditSnapshot | null;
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

type DetailSheetKind = 'account' | 'plan' | 'language' | null;

export function SettingsScreen({
  api,
  user,
  quota,
  credits,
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
  const isUnlimited = quota.plan === 'unlimited' || Boolean(quota.isUnlimited);

  const [searchQuery, setSearchQuery] = useState('');
  const [activeSheet, setActiveSheet] = useState<DetailSheetKind>(null);
  const [twoFactorModalOpen, setTwoFactorModalOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [ledgerItems, setLedgerItems] = useState<CreditLedgerEntry[]>([]);
  const [ledgerCredits, setLedgerCredits] = useState<CreditSnapshot | null>(
    null
  );
  const [loadingLedger, setLoadingLedger] = useState(false);

  useEffect(() => {
    if (activeSheet !== 'plan') return;
    let cancelled = false;
    setLoadingLedger(true);
    void api
      .getCreditsLedger(15)
      .then((res) => {
        if (cancelled) return;
        setLedgerItems(res.items ?? []);
        if (res.credits) {
          setLedgerCredits(res.credits);
        }
      })
      .catch(() => {
        // Keep existing wallet snapshot if ledger fetch fails
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingLedger(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeSheet, api]);

  const wallet = resolveCreditSnapshot(ledgerCredits ?? credits, quota, user);

  const fullPlanBadgeLabel = isUnlimited
    ? t.settings.unlimitedBadge
    : quota.plan === 'pro'
      ? t.settings.proBadge
      : t.settings.freeBadge;

  const compactPlanBadgeLabel = isUnlimited
    ? 'UNLIMITED'
    : quota.plan === 'pro'
      ? 'PRO'
      : 'FREE';

  const avatarInitial = (
    user.displayName?.trim() ||
    user.email?.trim() ||
    'T'
  )
    .charAt(0)
    .toUpperCase();

  const quotaSummary = formatCreditSummaryLabel(wallet, uiLang);
  const adShortLabel = isPro ? t.settings.adFreeShort : t.settings.freeAdsShort;
  const currentLanguageLabel = uiLang === 'vi' ? 'Tiếng Việt' : 'English';

  const visibility = useMemo(() => {
    const q = searchQuery;

    const showAccount = matchesSettingsSearch(q, [
      t.settings.accountAndSecurityGroup,
      t.settings.accountSection,
      user.displayName,
      user.email,
      fullPlanBadgeLabel,
      'tai khoan',
      'email',
      'account',
      'admin',
      'unlimited'
    ]);

    const showPlanAds = matchesSettingsSearch(q, [
      t.settings.accountAndSecurityGroup,
      t.settings.planAndAdsRowTitle,
      t.settings.planSection,
      fullPlanBadgeLabel,
      quotaSummary,
      adShortLabel,
      t.settings.adFreeProActive,
      t.settings.freeAdsNotice,
      'goi',
      'credit',
      'credits',
      'vi',
      'so du',
      'wallet',
      'ledger',
      'quang cao',
      'han muc',
      'plan',
      'subscription',
      'ads',
      'pro',
      'free',
      'unlimited'
    ]);

    const showRestore = matchesSettingsSearch(q, [
      t.settings.accountAndSecurityGroup,
      t.settings.restoreRowTitle,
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
      twoFactorStatus.enabled
        ? t.settings.securityStatusEnabled
        : t.settings.securityStatusDisabled,
      'bao mat',
      'xac thuc hai yeu to',
      '2fa',
      'totp',
      'recovery code',
      'ma khoi phuc',
      'security'
    ]);

    const showCurrentLang = matchesSettingsSearch(q, [
      t.settings.languageGroup,
      t.settings.languageRowTitle,
      t.settings.currentLanguageLabel,
      currentLanguageLabel,
      t.settings.followSystemOption,
      'ngon ngu',
      'tieng viet',
      'english',
      'language',
      'locale'
    ]);

    const showIphoneLang = matchesSettingsSearch(q, [
      t.settings.languageGroup,
      t.settings.openIphoneLanguageBtn,
      t.settings.openIphoneLanguageSub,
      'ngon ngu',
      'iphone',
      'ios settings',
      'cai dat',
      'language'
    ]);

    const showPrivacy = matchesSettingsSearch(q, [
      t.settings.legalSection,
      t.settings.privacyPolicyRowTitle,
      t.settings.privacyPolicy,
      'phap ly',
      'chinh sach bao mat',
      'privacy policy',
      'legal'
    ]);

    const showTerms = matchesSettingsSearch(q, [
      t.settings.legalSection,
      t.settings.termsOfUseRowTitle,
      t.settings.termsOfUse,
      'phap ly',
      'dieu khoan su dung',
      'terms of use',
      'legal'
    ]);

    const showSupport = matchesSettingsSearch(q, [
      t.settings.legalSection,
      t.settings.supportRowTitle,
      t.settings.supportLink,
      'ho tro',
      'huong dan',
      'cau hoi thuong gap',
      'support',
      'help',
      'faq',
      'contact'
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

    const showGroup1 =
      showAccount || showPlanAds || showRestore || showSecurity2fa;
    const showGroup2 = showCurrentLang || showIphoneLang;
    const showGroup3 = showPrivacy || showTerms || showSupport;
    const showGroup4 = showSignOut || showDeleteAccount;

    return {
      showAccount,
      showPlanAds,
      showRestore,
      showSecurity2fa,
      showCurrentLang,
      showIphoneLang,
      showPrivacy,
      showTerms,
      showSupport,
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
    fullPlanBadgeLabel,
    quotaSummary,
    adShortLabel,
    twoFactorStatus.enabled,
    currentLanguageLabel
  ]);

  const handleOpenIphoneLanguageSettings = async () => {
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
            {/* Row 1: Account */}
            {visibility.showAccount ? (
              <Pressable
                style={({ pressed }) => [
                  styles.pressableRow,
                  pressed && styles.rowPressed
                ]}
                onPress={() => setActiveSheet('account')}
              >
                <View style={styles.avatarCircle}>
                  <Text style={styles.avatarInitial}>{avatarInitial}</Text>
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {user.displayName}
                  </Text>
                  <Text style={styles.rowSubtitle} numberOfLines={1}>
                    {user.email}
                  </Text>
                  <View
                    style={[
                      styles.accountBadgePill,
                      isPro ? styles.compactPillPro : styles.compactPillMuted
                    ]}
                  >
                    <Text
                      style={[
                        styles.compactPillText,
                        isPro
                          ? styles.compactPillTextPro
                          : styles.compactPillTextMuted
                      ]}
                      numberOfLines={1}
                    >
                      {fullPlanBadgeLabel}
                    </Text>
                  </View>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={THEME.textMuted}
                />
              </Pressable>
            ) : null}

            {visibility.showAccount && visibility.showPlanAds ? (
              <View style={styles.insetDivider} />
            ) : null}

            {/* Row 2: Plan & Ads */}
            {visibility.showPlanAds ? (
              <Pressable
                style={({ pressed }) => [
                  styles.pressableRow,
                  pressed && styles.rowPressed
                ]}
                onPress={() => setActiveSheet('plan')}
              >
                <View style={[styles.rowIconBox, styles.iconBoxIndigo]}>
                  <Ionicons
                    name={isPro ? 'sparkles-outline' : 'diamond-outline'}
                    size={20}
                    color={THEME.primary}
                  />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {t.settings.planAndAdsRowTitle}
                  </Text>
                  <Text style={styles.rowSubtitle} numberOfLines={2}>
                    {quotaSummary} • {adShortLabel}
                  </Text>
                </View>
                <View style={styles.rowTrailing}>
                  <View
                    style={[
                      styles.compactPill,
                      isPro ? styles.compactPillSuccess : styles.compactPillMuted
                    ]}
                  >
                    <Text
                      style={[
                        styles.compactPillText,
                        isPro
                          ? styles.compactPillTextSuccess
                          : styles.compactPillTextMuted
                      ]}
                      numberOfLines={1}
                    >
                      {compactPlanBadgeLabel}
                    </Text>
                  </View>
                  <Ionicons
                    name="chevron-forward"
                    size={18}
                    color={THEME.textMuted}
                  />
                </View>
              </Pressable>
            ) : null}

            {(visibility.showAccount || visibility.showPlanAds) &&
            visibility.showRestore ? (
              <View style={styles.insetDivider} />
            ) : null}

            {/* Row 3: Restore Purchases */}
            {visibility.showRestore ? (
              <Pressable
                style={({ pressed }) => [
                  styles.pressableRow,
                  pressed && styles.rowPressed
                ]}
                onPress={onRestorePurchases}
              >
                <View style={[styles.rowIconBox, styles.iconBoxCyan]}>
                  <Ionicons name="refresh" size={20} color={THEME.primary} />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {t.settings.restoreRowTitle}
                  </Text>
                  <Text style={styles.rowSubtitle} numberOfLines={1}>
                    {t.settings.restoreRowSubtitle}
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={THEME.textMuted}
                />
              </Pressable>
            ) : null}

            {(visibility.showAccount ||
              visibility.showPlanAds ||
              visibility.showRestore) &&
            visibility.showSecurity2fa ? (
              <View style={styles.insetDivider} />
            ) : null}

            {/* Row 4: Security / 2FA */}
            {visibility.showSecurity2fa ? (
              <Pressable
                style={({ pressed }) => [
                  styles.pressableRow,
                  pressed && styles.rowPressed
                ]}
                onPress={() => setTwoFactorModalOpen(true)}
              >
                <View style={[styles.rowIconBox, styles.iconBoxEmerald]}>
                  <Ionicons
                    name="shield-checkmark-outline"
                    size={20}
                    color={THEME.success}
                  />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {t.settings.securityRowTitle}
                  </Text>
                  <Text style={styles.rowSubtitle} numberOfLines={1}>
                    {t.settings.securityRowSubtitle}
                  </Text>
                </View>
                <View style={styles.rowTrailing}>
                  <View
                    style={[
                      styles.compactPill,
                      twoFactorStatus.enabled
                        ? styles.compactPillSuccess
                        : styles.compactPillMuted
                    ]}
                  >
                    <Text
                      style={[
                        styles.compactPillText,
                        twoFactorStatus.enabled
                          ? styles.compactPillTextSuccess
                          : styles.compactPillTextMuted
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
                    size={18}
                    color={THEME.textMuted}
                  />
                </View>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* GROUP 2: Language */}
      {visibility.showGroup2 ? (
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeader}>{t.settings.languageGroup}</Text>
          <View style={styles.groupedCard}>
            {/* Row 1: Current Language -> Picker Bottom Sheet */}
            {visibility.showCurrentLang ? (
              <Pressable
                style={({ pressed }) => [
                  styles.pressableRow,
                  pressed && styles.rowPressed
                ]}
                onPress={() => setActiveSheet('language')}
              >
                <View style={[styles.rowIconBox, styles.iconBoxCyan]}>
                  <Ionicons
                    name="globe-outline"
                    size={20}
                    color={THEME.primary}
                  />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {t.settings.languageRowTitle}
                  </Text>
                  <Text style={styles.rowSubtitle} numberOfLines={1}>
                    {languageMode === 'system'
                      ? t.settings.languageFollowSystemBadge
                      : t.settings.languageInAppBadge}
                  </Text>
                </View>
                <View style={styles.rowTrailing}>
                  <Text style={styles.rowValue} numberOfLines={1}>
                    {currentLanguageLabel}
                  </Text>
                  <Ionicons
                    name="chevron-forward"
                    size={18}
                    color={THEME.textMuted}
                  />
                </View>
              </Pressable>
            ) : null}

            {visibility.showCurrentLang && visibility.showIphoneLang ? (
              <View style={styles.insetDivider} />
            ) : null}

            {/* Row 2: Open iPhone Language Settings */}
            {visibility.showIphoneLang ? (
              <Pressable
                style={({ pressed }) => [
                  styles.pressableRow,
                  pressed && styles.rowPressed
                ]}
                onPress={() => void handleOpenIphoneLanguageSettings()}
              >
                <View style={[styles.rowIconBox, styles.iconBoxIndigo]}>
                  <Ionicons
                    name="settings-outline"
                    size={20}
                    color={THEME.primary}
                  />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {t.settings.openIphoneLanguageBtn}
                  </Text>
                  <Text style={styles.rowSubtitle} numberOfLines={1}>
                    {t.settings.openIphoneLanguageSub}
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={THEME.textMuted}
                />
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* GROUP 3: Legal & Policies */}
      {visibility.showGroup3 ? (
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeader}>{t.settings.legalSection}</Text>
          <View style={styles.groupedCard}>
            {visibility.showPrivacy ? (
              <Pressable
                style={({ pressed }) => [
                  styles.pressableRow,
                  pressed && styles.rowPressed
                ]}
                onPress={() => Linking.openURL(legal.privacyPolicyUrl)}
              >
                <View style={[styles.rowIconBox, styles.iconBoxCyan]}>
                  <Ionicons
                    name="shield-outline"
                    size={20}
                    color={THEME.primary}
                  />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {t.settings.privacyPolicyRowTitle}
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={THEME.textMuted}
                />
              </Pressable>
            ) : null}

            {visibility.showPrivacy && visibility.showTerms ? (
              <View style={styles.insetDivider} />
            ) : null}

            {visibility.showTerms ? (
              <Pressable
                style={({ pressed }) => [
                  styles.pressableRow,
                  pressed && styles.rowPressed
                ]}
                onPress={() => Linking.openURL(legal.termsOfUseUrl)}
              >
                <View style={[styles.rowIconBox, styles.iconBoxCyan]}>
                  <Ionicons
                    name="document-text-outline"
                    size={20}
                    color={THEME.primary}
                  />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {t.settings.termsOfUseRowTitle}
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={THEME.textMuted}
                />
              </Pressable>
            ) : null}

            {(visibility.showPrivacy || visibility.showTerms) &&
            visibility.showSupport ? (
              <View style={styles.insetDivider} />
            ) : null}

            {visibility.showSupport ? (
              <Pressable
                style={({ pressed }) => [
                  styles.pressableRow,
                  pressed && styles.rowPressed
                ]}
                onPress={() =>
                  Linking.openURL(legal.supportUrl || APP_CONFIG.supportUrl)
                }
              >
                <View style={[styles.rowIconBox, styles.iconBoxCyan]}>
                  <Ionicons
                    name="help-circle-outline"
                    size={20}
                    color={THEME.primary}
                  />
                </View>
                <View style={styles.rowTextWrap}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {t.settings.supportRowTitle}
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={THEME.textMuted}
                />
              </Pressable>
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
              <Pressable
                style={({ pressed }) => [
                  styles.centeredActionRow,
                  pressed && styles.rowPressed
                ]}
                onPress={onSignOut}
              >
                <Ionicons
                  name="log-out-outline"
                  size={20}
                  color={THEME.textPrimary}
                />
                <Text style={styles.centeredSignOutText} numberOfLines={1}>
                  {t.settings.signOutBtn}
                </Text>
              </Pressable>
            ) : null}

            {visibility.showSignOut && visibility.showDeleteAccount ? (
              <View style={styles.fullDivider} />
            ) : null}

            {visibility.showDeleteAccount ? (
              <Pressable
                style={({ pressed }) => [
                  styles.centeredActionRow,
                  pressed && styles.rowDangerPressed
                ]}
                onPress={() => setDeleteModalOpen(true)}
              >
                <Ionicons name="trash-outline" size={20} color={THEME.danger} />
                <Text style={styles.centeredDangerText} numberOfLines={1}>
                  {t.settings.deleteAccountBtn}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      <Text style={styles.brandFooter}>{t.appTitle} • v1.0.0</Text>

      {/* ACCOUNT & PLAN DETAILS BOTTOM SHEET */}
      <Modal
        visible={activeSheet === 'account' || activeSheet === 'plan'}
        transparent
        animationType="slide"
        onRequestClose={() => setActiveSheet(null)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheetContainer}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle} numberOfLines={1}>
                {activeSheet === 'account'
                  ? t.settings.accountDetailTitle
                  : t.settings.planDetailTitle}
              </Text>
              <TouchableOpacity
                style={styles.sheetCloseBtn}
                onPress={() => setActiveSheet(null)}
                accessibilityLabel={t.settings.closeModalBtn}
              >
                <Ionicons name="close" size={20} color={THEME.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.sheetScroll}
              contentContainerStyle={styles.sheetBody}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.sheetGroupedCard}>
                {activeSheet === 'account' ? (
                  <>
                    <View style={styles.sheetInfoRow}>
                      <Text style={styles.sheetInfoLabel}>
                        {t.settings.accountSection}
                      </Text>
                      <Text style={styles.sheetInfoValue} numberOfLines={1}>
                        {user.displayName}
                      </Text>
                    </View>
                    <View style={styles.sheetDivider} />
                    <View style={styles.sheetInfoRow}>
                      <Text style={styles.sheetInfoLabel}>Email</Text>
                      <Text style={styles.sheetInfoValue} numberOfLines={1}>
                        {user.email}
                      </Text>
                    </View>
                    <View style={styles.sheetDivider} />
                    <View style={styles.sheetInfoRow}>
                      <Text style={styles.sheetInfoLabel}>
                        {t.settings.emailVerifiedLabel}
                      </Text>
                      <Text
                        style={[
                          styles.sheetInfoValue,
                          user.emailVerified && styles.sheetSuccessText
                        ]}
                      >
                        {user.emailVerified
                          ? t.settings.emailVerifiedYes
                          : t.settings.emailVerifiedNo}
                      </Text>
                    </View>
                    <View style={styles.sheetDivider} />
                  </>
                ) : null}

                <View style={styles.sheetInfoRow}>
                  <Text style={styles.sheetInfoLabel}>
                    {t.settings.planSection}
                  </Text>
                  <View
                    style={[
                      styles.compactPill,
                      isPro ? styles.compactPillPro : styles.compactPillMuted
                    ]}
                  >
                    <Text
                      style={[
                        styles.compactPillText,
                        isPro
                          ? styles.compactPillTextPro
                          : styles.compactPillTextMuted
                      ]}
                    >
                      {fullPlanBadgeLabel}
                    </Text>
                  </View>
                </View>

                <View style={styles.sheetDivider} />

                <View style={styles.sheetInfoRow}>
                  <Text style={styles.sheetInfoLabel}>
                    {t.settings.quotaLabel}
                  </Text>
                  <Text style={styles.sheetInfoValue}>{quotaSummary}</Text>
                </View>

                {!wallet.isUnlimited ? (
                  <>
                    <View style={styles.sheetDivider} />
                    <View style={styles.sheetInfoRow}>
                      <Text style={styles.sheetInfoLabel}>
                        {t.settings.creditPlanMonthlyLabel}
                      </Text>
                      <Text style={styles.sheetInfoValue}>
                        {wallet.planCredits}/{wallet.monthlyAllowance} cr
                      </Text>
                    </View>
                    {wallet.bonusCredits > 0 ? (
                      <>
                        <View style={styles.sheetDivider} />
                        <View style={styles.sheetInfoRow}>
                          <Text style={styles.sheetInfoLabel}>
                            {t.settings.creditBonusLabel}
                          </Text>
                          <Text
                            style={[
                              styles.sheetInfoValue,
                              styles.sheetSuccessText
                            ]}
                          >
                            +{wallet.bonusCredits} cr
                          </Text>
                        </View>
                      </>
                    ) : null}
                  </>
                ) : null}

                {quota.plan === 'pro' &&
                typeof wallet.periodCostUsagePercent === 'number' ? (
                  <>
                    <View style={styles.sheetDivider} />
                    <View style={styles.sheetInfoRow}>
                      <Text style={styles.sheetInfoLabel}>
                        {t.settings.creditBudgetLabel}
                      </Text>
                      <Text
                        style={[
                          styles.sheetInfoValue,
                          wallet.periodCostUsagePercent >= 80 &&
                            styles.sheetWarningText
                        ]}
                      >
                        {wallet.periodCostUsagePercent}%
                      </Text>
                    </View>
                  </>
                ) : null}

                <View style={styles.sheetDivider} />

                <View style={styles.sheetInfoRow}>
                  <Text style={styles.sheetInfoLabel}>
                    {t.settings.adsStatusLabel}
                  </Text>
                  <Text
                    style={[
                      styles.sheetInfoValue,
                      isPro && styles.sheetSuccessText
                    ]}
                  >
                    {adShortLabel}
                  </Text>
                </View>
              </View>

              {activeSheet === 'plan' ? (
                <>
                  {/* Compact Credit Pricing Table */}
                  <View style={styles.sheetSubSection}>
                    <Text style={styles.sheetSubSectionTitle}>
                      {t.settings.creditCostTableTitle}
                    </Text>
                    <View style={styles.sheetGroupedCard}>
                      {[
                        {
                          label: t.settings.creditCostText,
                          value: `${wallet.costs.text} cr`
                        },
                        {
                          label: t.settings.creditCostImage,
                          value: `${wallet.costs.image} cr`
                        },
                        {
                          label: t.settings.creditCostAudio,
                          value: `${wallet.costs.audio} / ${wallet.costs.audioExtended} cr`
                        },
                        {
                          label: t.settings.creditCostVideo,
                          value: `${wallet.costs.video_script} cr`
                        },
                        {
                          label: t.settings.creditCostVoiceover,
                          value: `${wallet.costs.video_voiceover} cr`
                        },
                        {
                          label: t.settings.creditCostTts,
                          value: `${wallet.costs.tts_pro} cr`
                        }
                      ].map((row, idx) => (
                        <React.Fragment key={row.label}>
                          {idx > 0 ? <View style={styles.sheetDivider} /> : null}
                          <View style={styles.sheetCompactRow}>
                            <Text style={styles.sheetInfoLabel}>
                              {row.label}
                            </Text>
                            <Text style={styles.sheetInfoValue}>
                              {row.value}
                            </Text>
                          </View>
                        </React.Fragment>
                      ))}
                    </View>
                  </View>

                  {/* Recent Credit Ledger */}
                  <View style={styles.sheetSubSection}>
                    <Text style={styles.sheetSubSectionTitle}>
                      {t.settings.creditLedgerTitle}
                    </Text>
                    <View style={styles.sheetGroupedCard}>
                      {loadingLedger ? (
                        <View style={styles.ledgerEmptyBox}>
                          <ActivityIndicator
                            size="small"
                            color={THEME.primary}
                          />
                          <Text style={styles.ledgerEmptyText}>
                            {t.settings.creditLedgerLoading}
                          </Text>
                        </View>
                      ) : ledgerItems.length === 0 ? (
                        <View style={styles.ledgerEmptyBox}>
                          <Text style={styles.ledgerEmptyText}>
                            {t.settings.creditLedgerEmpty}
                          </Text>
                        </View>
                      ) : (
                        ledgerItems.slice(0, 8).map((entry, idx) => {
                          const isCreditAdd = entry.delta > 0;
                          const deltaText =
                            entry.delta > 0
                              ? `+${entry.delta} cr`
                              : `${entry.delta} cr`;
                          const dateStr = new Date(entry.createdAt).toLocaleString(
                            uiLang === 'vi' ? 'vi-VN' : 'en-AU',
                            {
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit'
                            }
                          );
                          return (
                            <React.Fragment key={entry.id}>
                              {idx > 0 ? (
                                <View style={styles.sheetDivider} />
                              ) : null}
                              <View style={styles.ledgerRow}>
                                <View style={styles.ledgerTextCol}>
                                  <Text
                                    style={styles.ledgerReason}
                                    numberOfLines={1}
                                  >
                                    {formatCreditLedgerReason(
                                      entry.reason,
                                      uiLang
                                    )}
                                  </Text>
                                  <Text style={styles.ledgerDate}>
                                    {dateStr}
                                  </Text>
                                </View>
                                <Text
                                  style={[
                                    styles.ledgerDelta,
                                    isCreditAdd
                                      ? styles.ledgerDeltaPositive
                                      : styles.ledgerDeltaNegative
                                  ]}
                                >
                                  {deltaText}
                                </Text>
                              </View>
                            </React.Fragment>
                          );
                        })
                      )}
                    </View>
                  </View>
                </>
              ) : null}

              <Text style={styles.sheetNoteText}>
                {quota.fairUsePolicyNote[uiLang]}
              </Text>

              <View
                style={[
                  styles.adBenefitBox,
                  isPro ? styles.adBenefitBoxPro : styles.adBenefitBoxFree
                ]}
              >
                <Ionicons
                  name={isPro ? 'shield-checkmark' : 'megaphone-outline'}
                  size={16}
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
                  style={styles.sheetPrimaryBtn}
                  onPress={() => {
                    setActiveSheet(null);
                    onOpenUpgrade();
                  }}
                >
                  <Ionicons name="sparkles" size={18} color={THEME.white} />
                  <Text style={styles.sheetPrimaryBtnText}>
                    {t.settings.upgradeBtn}
                  </Text>
                </TouchableOpacity>
              ) : quota.plan === 'pro' ? (
                <TouchableOpacity
                  style={styles.sheetOutlineBtn}
                  onPress={() => {
                    setActiveSheet(null);
                    void Linking.openURL(
                      'https://apps.apple.com/account/subscriptions'
                    );
                  }}
                >
                  <Text style={styles.sheetOutlineBtnText}>
                    {t.settings.manageProBtn}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* LANGUAGE PICKER BOTTOM SHEET */}
      <Modal
        visible={activeSheet === 'language'}
        transparent
        animationType="slide"
        onRequestClose={() => setActiveSheet(null)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheetContainer}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle} numberOfLines={1}>
                {t.settings.languageModalTitle}
              </Text>
              <TouchableOpacity
                style={styles.sheetCloseBtn}
                onPress={() => setActiveSheet(null)}
                accessibilityLabel={t.settings.closeModalBtn}
              >
                <Ionicons name="close" size={20} color={THEME.textSecondary} />
              </TouchableOpacity>
            </View>

            <View style={styles.sheetBody}>
              <Text style={styles.sheetNoteText}>
                {t.settings.languageModalSubtitle}
              </Text>

              <View style={styles.sheetGroupedCard}>
                {(
                  [
                    {
                      key: 'system',
                      label: t.settings.followSystemOption,
                      sub: t.settings.openIphoneLanguageSub
                    },
                    { key: 'vi', label: 'Tiếng Việt', sub: 'Vietnamese' },
                    { key: 'en', label: 'English', sub: 'Tiếng Anh' }
                  ] as const
                ).map((opt, idx) => {
                  const selected = languageMode === opt.key;
                  return (
                    <React.Fragment key={opt.key}>
                      {idx > 0 ? <View style={styles.sheetDivider} /> : null}
                      <Pressable
                        style={({ pressed }) => [
                          styles.langOptionRow,
                          selected && styles.langOptionRowActive,
                          pressed && styles.rowPressed
                        ]}
                        onPress={() => {
                          onChangeLanguageMode(opt.key);
                          setActiveSheet(null);
                        }}
                      >
                        <View style={styles.rowTextWrap}>
                          <Text style={styles.rowTitle}>{opt.label}</Text>
                          <Text style={styles.rowSubtitle}>{opt.sub}</Text>
                        </View>
                        <Ionicons
                          name={
                            selected ? 'checkmark-circle' : 'ellipse-outline'
                          }
                          size={21}
                          color={selected ? THEME.primary : THEME.textMuted}
                        />
                      </Pressable>
                    </React.Fragment>
                  );
                })}
              </View>
            </View>
          </View>
        </View>
      </Modal>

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
    backgroundColor: THEME.groupedBg
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 12,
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
    color: THEME.primary,
    fontSize: 13,
    fontWeight: '600'
  },
  sectionBlock: {
    gap: 7
  },
  sectionHeader: {
    color: THEME.textSecondary,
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
  pressableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12
  },
  centeredActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 54,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8
  },
  rowPressed: {
    backgroundColor: THEME.surfaceMuted
  },
  rowDangerPressed: {
    backgroundColor: THEME.dangerSoft
  },
  avatarCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: THEME.primarySoft,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    alignItems: 'center',
    justifyContent: 'center'
  },
  avatarInitial: {
    color: THEME.primaryText,
    fontSize: 16,
    fontWeight: '800'
  },
  rowIconBox: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center'
  },
  iconBoxIndigo: {
    backgroundColor: THEME.primarySoft
  },
  iconBoxEmerald: {
    backgroundColor: THEME.successSoft
  },
  iconBoxCyan: {
    backgroundColor: THEME.primarySoft
  },
  rowTextWrap: {
    flex: 1,
    flexShrink: 1,
    gap: 2
  },
  rowTitle: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20
  },
  rowSubtitle: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 16
  },
  rowTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
    maxWidth: '42%'
  },
  rowValue: {
    color: THEME.textSecondary,
    fontSize: 14,
    fontWeight: '600'
  },
  compactPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999
  },
  accountBadgePill: {
    alignSelf: 'flex-start',
    marginTop: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999
  },
  compactPillPro: {
    backgroundColor: THEME.secondarySoftStrong
  },
  compactPillSuccess: {
    backgroundColor: THEME.successSoft
  },
  compactPillMuted: {
    backgroundColor: THEME.surfaceElevated
  },
  compactPillText: {
    fontSize: 10,
    fontWeight: '800'
  },
  compactPillTextPro: {
    color: THEME.secondaryText
  },
  compactPillTextSuccess: {
    color: THEME.successText
  },
  compactPillTextMuted: {
    color: THEME.textSecondary
  },
  centeredSignOutText: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '600'
  },
  centeredDangerText: {
    color: THEME.danger,
    fontSize: 15,
    fontWeight: '700'
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: THEME.border,
    marginLeft: 60
  },
  fullDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: THEME.border
  },
  brandFooter: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 2
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: THEME.backdrop,
    justifyContent: 'flex-end'
  },
  sheetContainer: {
    backgroundColor: THEME.groupedBg,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: THEME.border,
    paddingTop: 16,
    paddingBottom: 28,
    maxHeight: '88%'
  },
  sheetScroll: {
    flexGrow: 0
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: THEME.border
  },
  sheetTitle: {
    color: THEME.textPrimary,
    fontSize: 17,
    fontWeight: '700',
    flex: 1,
    paddingRight: 8
  },
  sheetCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  sheetBody: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
    gap: 12
  },
  sheetGroupedCard: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    overflow: 'hidden'
  },
  sheetInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12
  },
  sheetCompactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 40,
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 12
  },
  sheetInfoLabel: {
    color: THEME.textSecondary,
    fontSize: 13,
    fontWeight: '500',
    flexShrink: 1
  },
  sheetInfoValue: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right'
  },
  sheetSuccessText: {
    color: THEME.successText
  },
  sheetWarningText: {
    color: THEME.warningText
  },
  sheetSubSection: {
    gap: 6
  },
  sheetSubSectionTitle: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    paddingHorizontal: 4
  },
  ledgerEmptyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 14
  },
  ledgerEmptyText: {
    color: THEME.textSecondary,
    fontSize: 12
  },
  ledgerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10
  },
  ledgerTextCol: {
    flex: 1,
    gap: 2
  },
  ledgerReason: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '600'
  },
  ledgerDate: {
    color: THEME.textMuted,
    fontSize: 11
  },
  ledgerDelta: {
    fontSize: 13,
    fontWeight: '700'
  },
  ledgerDeltaPositive: {
    color: THEME.successText
  },
  ledgerDeltaNegative: {
    color: THEME.textPrimary
  },
  sheetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: THEME.border,
    marginLeft: 14
  },
  sheetNoteText: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 19
  },
  adBenefitBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1
  },
  adBenefitBoxPro: {
    backgroundColor: THEME.successSoft,
    borderColor: THEME.successSoftBorder
  },
  adBenefitBoxFree: {
    backgroundColor: THEME.surface,
    borderColor: THEME.border
  },
  adBenefitText: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    flex: 1
  },
  adBenefitTextPro: {
    color: THEME.successText,
    fontWeight: '600'
  },
  sheetPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.primary,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16
  },
  sheetPrimaryBtnText: {
    color: THEME.white,
    fontSize: 15,
    fontWeight: '700'
  },
  sheetOutlineBtn: {
    borderWidth: 1,
    borderColor: THEME.primary,
    backgroundColor: THEME.surface,
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: 'center'
  },
  sheetOutlineBtnText: {
    color: THEME.primary,
    fontSize: 14,
    fontWeight: '700'
  },
  langOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12
  },
  langOptionRowActive: {
    backgroundColor: THEME.primarySoft
  }
});
