import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AdSlotBanner } from './src/components/AdSlotBanner';
import { AppTopBar } from './src/components/AppTopBar';
import { InterstitialPreviewModal } from './src/components/InterstitialPreviewModal';
import { TwoFactorModal } from './src/components/TwoFactorModal';
import { UpgradeModal } from './src/components/UpgradeModal';
import { APP_CONFIG, resolveLegalLinks } from './src/config/appConfig';
import { THEME } from './src/config/theme';
import { getStrings } from './src/i18n/strings';
import { AuthScreen } from './src/screens/AuthScreen';
import { HistoryScreen } from './src/screens/HistoryScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { ResultScreen } from './src/screens/ResultScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import {
  initializeAdMobIfAvailable,
  preloadInterstitialAd,
  presentPostGenerationInterstitial
} from './src/services/adService';
import { ApiClientError, VoiceScriptApiClient } from './src/services/apiClient';
import { purchaseProMonthly, restorePurchases } from './src/services/iapService';
import {
  DEFAULT_LANGUAGE_MODE,
  DEFAULT_TWO_FACTOR_ACCOUNT_STATUS,
  normalizeTwoFactorAccountStatus,
  resolveEffectiveUiLanguage
} from './src/services/settingsHelpers';
import { resolveEffectiveVoicePreference } from './src/services/speechHelpers';
import { detectSystemUiLanguage } from './src/services/systemLanguageService';
import {
  clearAccountTwoFactorStatus,
  clearAuthToken,
  loadAccountTwoFactorStatus,
  loadApiBaseUrl,
  loadAuthToken,
  loadLanguageMode,
  loadVoicePreference,
  loadWritingStyle,
  saveAccountTwoFactorStatus,
  saveApiBaseUrl,
  saveAuthToken,
  saveLanguageMode,
  saveVoicePreference,
  saveWritingStyle
} from './src/services/tokenStore';
import { DEFAULT_WRITING_STYLE } from './src/services/writingStyleHelpers';
import { AuthFormMode } from './src/services/authFlowHelpers';
import {
  CreditSnapshot,
  EmailVerificationChallenge,
  GeneratedScriptItem,
  LanguagePreferenceMode,
  LegalLinks,
  QuotaSnapshot,
  SessionResponse,
  TwoFactorAccountStatus,
  UiLanguage,
  UserAccount,
  VoicePreference,
  WritingStyle
} from './src/types/models';

type TabKey = 'home' | 'history' | 'settings';

export default function App() {
  const api = useMemo(() => new VoiceScriptApiClient(), []);

  const [bootstrapping, setBootstrapping] = useState(true);
  const [languageMode, setLanguageMode] = useState<LanguagePreferenceMode>(
    DEFAULT_LANGUAGE_MODE
  );
  const [systemUiLang, setSystemUiLang] = useState<UiLanguage>(() =>
    detectSystemUiLanguage()
  );
  const uiLang = useMemo(
    () => resolveEffectiveUiLanguage(languageMode, systemUiLang),
    [languageMode, systemUiLang]
  );
  const [twoFactorStatus, setTwoFactorStatus] =
    useState<TwoFactorAccountStatus>(DEFAULT_TWO_FACTOR_ACCOUNT_STATUS);
  const [twoFactorChallengePending, setTwoFactorChallengePending] =
    useState(false);
  const [pendingEmailVerification, setPendingEmailVerification] =
    useState<EmailVerificationChallenge | null>(null);
  const [apiUrl, setApiUrl] = useState<string>(APP_CONFIG.defaultApiBaseUrl);

  const [user, setUser] = useState<UserAccount | null>(null);
  const [quota, setQuota] = useState<QuotaSnapshot | null>(null);
  const [credits, setCredits] = useState<CreditSnapshot | null>(null);
  const [legal, setLegal] = useState<LegalLinks>(() => resolveLegalLinks());
  const [savedVoicePref, setSavedVoicePref] = useState<VoicePreference | null>(
    null
  );
  const [writingStyle, setWritingStyle] = useState<WritingStyle>(
    DEFAULT_WRITING_STYLE
  );

  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [selectedScript, setSelectedScript] =
    useState<GeneratedScriptItem | null>(null);
  const [historyItems, setHistoryItems] = useState<GeneratedScriptItem[]>([]);
  const [refreshingHistory, setRefreshingHistory] = useState(false);

  const [upgradeModalVisible, setUpgradeModalVisible] = useState(false);
  const [iapLoading, setIapLoading] = useState(false);
  const [pendingResultScript, setPendingResultScript] =
    useState<GeneratedScriptItem | null>(null);

  const t = getStrings(uiLang);

  const isProUser = Boolean(
    quota &&
      (quota.plan === 'pro' ||
        quota.plan === 'unlimited' ||
        quota.isUnlimited)
  );

  const effectiveVoicePreference = useMemo(
    () => resolveEffectiveVoicePreference(savedVoicePref, isProUser),
    [savedVoicePref, isProUser]
  );

  const handleChangeVoicePreference = useCallback((next: VoicePreference) => {
    setSavedVoicePref(next);
    void saveVoicePreference(next).catch(() => undefined);
  }, []);

  const handleChangeWritingStyle = useCallback((next: WritingStyle) => {
    setWritingStyle(next);
    void saveWritingStyle(next).catch(() => undefined);
  }, []);

  const handleChangeLanguageMode = useCallback(
    (next: LanguagePreferenceMode) => {
      setLanguageMode(next);
      if (next === 'system') {
        setSystemUiLang(detectSystemUiLanguage());
      }
      void saveLanguageMode(next).catch(() => undefined);
    },
    []
  );

  const handleChangeTwoFactorStatus = useCallback(
    (next: TwoFactorAccountStatus) => {
      const normalized = normalizeTwoFactorAccountStatus(next);
      setTwoFactorStatus(normalized);
      if (user) {
        void saveAccountTwoFactorStatus(user, normalized).catch(
          () => undefined
        );
      }
    },
    [user]
  );

  // Auto-sync app UI language when returning from iPhone / Android System Settings
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        setSystemUiLang(detectSystemUiLanguage());
      }
    });
    return () => {
      subscription.remove();
    };
  }, []);

  // Safely initialize native AdMob SDK on EAS Builds (no-op in Expo Go / Web)
  useEffect(() => {
    void initializeAdMobIfAvailable();
  }, []);

  // Preload interstitial ad only for Free accounts; clears automatically on Pro/Unlimited
  useEffect(() => {
    preloadInterstitialAd(quota);
  }, [quota]);

  const refreshHistory = useCallback(async () => {
    setRefreshingHistory(true);
    try {
      const items = await api.listHistory();
      setHistoryItems(items);
    } catch {
      // Keep existing list on transient error
    } finally {
      setRefreshingHistory(false);
    }
  }, [api]);

  const refreshAccountSnapshot = useCallback(async () => {
    try {
      const me = await api.getMe();
      setUser(me.user);
      setQuota(me.quota);
      if (me.credits) {
        setCredits(me.credits);
      }
      if (me.twoFactor) {
        handleChangeTwoFactorStatus(me.twoFactor);
      }
    } catch {
      // Non-fatal background sync
    }
  }, [api, handleChangeTwoFactorStatus]);

  useEffect(() => {
    const bootstrap = async () => {
      try {
        const [savedUrl, loadedVoicePref, loadedWritingStyle, loadedLangMode] =
          await Promise.all([
            loadApiBaseUrl(),
            loadVoicePreference(),
            loadWritingStyle(),
            loadLanguageMode()
          ]);
        if (savedUrl) {
          setApiUrl(savedUrl);
          api.setBaseUrl(savedUrl);
        }
        if (loadedVoicePref) {
          setSavedVoicePref(loadedVoicePref);
        }
        if (loadedWritingStyle) {
          setWritingStyle(loadedWritingStyle);
        }
        if (loadedLangMode) {
          setLanguageMode(loadedLangMode);
        }

        const savedToken = await loadAuthToken();
        if (savedToken) {
          api.setToken(savedToken);
          const me = await api.getMe();
          setUser(me.user);
          setQuota(me.quota);
          setCredits(me.credits ?? null);
          setLegal(resolveLegalLinks(me.legal));

          const resolved2fa = me.twoFactor
            ? normalizeTwoFactorAccountStatus(me.twoFactor)
            : ((await loadAccountTwoFactorStatus(me.user)) ??
              DEFAULT_TWO_FACTOR_ACCOUNT_STATUS);
          setTwoFactorStatus(resolved2fa);
          void saveAccountTwoFactorStatus(me.user, resolved2fa).catch(
            () => undefined
          );

          const items = await api.listHistory();
          setHistoryItems(items);
        }
      } catch {
        await clearAuthToken();
        await clearAccountTwoFactorStatus();
        api.setToken(null);
        setCredits(null);
        setTwoFactorStatus(DEFAULT_TWO_FACTOR_ACCOUNT_STATUS);
        setTwoFactorChallengePending(false);
      } finally {
        setBootstrapping(false);
      }
    };

    void bootstrap();
  }, [api]);

  const formatAuthError = (err: unknown): string => {
    if (err instanceof ApiClientError) {
      return uiLang === 'en' && err.info.messageEn
        ? err.info.messageEn
        : err.info.message;
    }
    return uiLang === 'vi'
      ? 'Không thể kết nối máy chủ Backend. Hãy kiểm tra địa chỉ API Backend.'
      : 'Unable to reach backend server. Please verify the Backend API URL.';
  };

  const completeAuthenticatedSession = async (session: SessionResponse) => {
    await saveAuthToken(session.token);
    setPendingEmailVerification(null);
    setUser(session.user);
    setQuota(session.quota);
    setCredits(session.credits ?? null);
    setLegal(resolveLegalLinks(session.legal));

    const resolved2fa = session.twoFactor
      ? normalizeTwoFactorAccountStatus(session.twoFactor)
      : DEFAULT_TWO_FACTOR_ACCOUNT_STATUS;
    setTwoFactorStatus(resolved2fa);
    await saveAccountTwoFactorStatus(session.user, resolved2fa);
    setTwoFactorChallengePending(
      Boolean(session.requiresTwoFactor || resolved2fa.enabled)
    );

    const items = await api.listHistory();
    setHistoryItems(items);
  };

  const handleSubmitEmailAuth = async (params: {
    mode: AuthFormMode;
    email: string;
    password: string;
    displayName?: string;
    apiUrl: string;
  }) => {
    setAuthLoading(true);
    setAuthError(null);
    // Reset any prior account's 2FA state immediately before switching accounts
    setTwoFactorStatus(DEFAULT_TWO_FACTOR_ACCOUNT_STATUS);
    setTwoFactorChallengePending(false);
    try {
      api.setBaseUrl(params.apiUrl);
      setApiUrl(params.apiUrl);
      await saveApiBaseUrl(params.apiUrl);

      if (params.mode === 'register') {
        const reg = await api.registerWithEmail({
          email: params.email,
          password: params.password,
          displayName: params.displayName
        });
        setPendingEmailVerification({
          email: reg.email,
          maskedEmail: reg.maskedEmail,
          resendAfterSeconds: reg.resendAfterSeconds,
          ttlSeconds: reg.ttlSeconds,
          deliveryMode: reg.deliveryMode,
          sandboxOtpCode: reg.sandboxOtpCode
        });
        return;
      }

      const login = await api.loginWithEmail({
        email: params.email,
        password: params.password
      });
      if (login.verificationRequired) {
        setPendingEmailVerification({
          email: login.email,
          maskedEmail: login.maskedEmail,
          resendAfterSeconds: login.resendAfterSeconds,
          ttlSeconds: login.ttlSeconds,
          deliveryMode: login.deliveryMode,
          sandboxOtpCode: login.sandboxOtpCode
        });
        return;
      }

      await completeAuthenticatedSession(login);
    } catch (err: unknown) {
      setAuthError(formatAuthError(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleVerifyEmailOtp = async (params: {
    email: string;
    code: string;
    apiUrl: string;
  }) => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      api.setBaseUrl(params.apiUrl);
      setApiUrl(params.apiUrl);
      const verified = await api.verifyEmailOtp({
        email: params.email,
        code: params.code
      });
      await completeAuthenticatedSession(verified);
    } catch (err: unknown) {
      setAuthError(formatAuthError(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleResendEmailOtp = async (params: {
    email: string;
    apiUrl: string;
  }) => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      api.setBaseUrl(params.apiUrl);
      setApiUrl(params.apiUrl);
      const resent = await api.sendEmailVerificationOtp(params.email);
      setPendingEmailVerification({
        email: resent.email,
        maskedEmail: resent.maskedEmail,
        resendAfterSeconds: resent.resendAfterSeconds,
        ttlSeconds: resent.ttlSeconds,
        deliveryMode: resent.deliveryMode,
        sandboxOtpCode: resent.sandboxOtpCode
      });
    } catch (err: unknown) {
      setAuthError(formatAuthError(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleChangeAuthEmail = () => {
    setPendingEmailVerification(null);
    setAuthError(null);
  };

  const handleResultReady = (
    script: GeneratedScriptItem,
    updatedQuota: QuotaSnapshot,
    updatedCredits?: CreditSnapshot
  ) => {
    setQuota(updatedQuota);
    if (updatedCredits) {
      setCredits(updatedCredits);
    } else {
      void refreshAccountSnapshot();
    }
    setHistoryItems((prev) => [script, ...prev]);

    void presentPostGenerationInterstitial({
      quota: updatedQuota,
      onShowExpoGoPreview: () => setPendingResultScript(script)
    }).then((outcome) => {
      if (outcome !== 'shown_preview') {
        setSelectedScript(script);
      }
    });
  };

  const handleDismissInterstitialPreview = (openUpgradeAfter = false) => {
    const scriptToOpen = pendingResultScript;
    setPendingResultScript(null);
    if (scriptToOpen) {
      setSelectedScript(scriptToOpen);
    }
    if (openUpgradeAfter) {
      setUpgradeModalVisible(true);
    }
  };

  const handleDeleteHistoryItem = async (id: string) => {
    try {
      await api.deleteHistoryItem(id);
      setHistoryItems((prev) => prev.filter((item) => item.id !== id));
    } catch {
      Alert.alert(
        uiLang === 'vi' ? 'Lỗi' : 'Error',
        uiLang === 'vi'
          ? 'Không thể xóa bản ghi này.'
          : 'Could not delete this script.'
      );
    }
  };

  const handleSubscribePro = async () => {
    setIapLoading(true);
    try {
      const result = await purchaseProMonthly(api);
      setUser(result.user);
      setQuota(result.quota);
      if (result.credits) {
        setCredits(result.credits);
      } else {
        void refreshAccountSnapshot();
      }
      setUpgradeModalVisible(false);
      Alert.alert(
        uiLang === 'vi' ? 'Nâng cấp thành công!' : 'Upgrade Successful!',
        uiLang === 'vi'
          ? 'Tài khoản của bạn đã lên gói Pro (250 credits/tháng, tối đa 5 phút/bản, không quảng cáo).'
          : 'Your account is now on Pro (250 credits/month, up to 5 mins each, ad-free).'
      );
    } catch (err: unknown) {
      const msg =
        err instanceof ApiClientError
          ? err.info.message
          : uiLang === 'vi'
            ? 'Không thể hoàn tất giao dịch Store lúc này.'
            : 'Could not complete Store purchase right now.';
      Alert.alert(uiLang === 'vi' ? 'Thông báo' : 'Notice', msg);
    } finally {
      setIapLoading(false);
    }
  };

  const handleRestorePurchases = async () => {
    setIapLoading(true);
    try {
      const restored = await restorePurchases(api);
      setUser(restored.user);
      setQuota(restored.quota);
      if (restored.credits) {
        setCredits(restored.credits);
      } else {
        void refreshAccountSnapshot();
      }
      Alert.alert(
        uiLang === 'vi' ? 'Đã đồng bộ' : 'Restored',
        uiLang === 'vi'
          ? `Gói hiện tại của bạn: ${restored.user.plan.toUpperCase()}.`
          : `Your current active plan: ${restored.user.plan.toUpperCase()}.`
      );
    } catch {
      Alert.alert(
        uiLang === 'vi' ? 'Lỗi' : 'Error',
        uiLang === 'vi'
          ? 'Không thể khôi phục giao dịch lúc này.'
          : 'Unable to restore purchases right now.'
      );
    } finally {
      setIapLoading(false);
    }
  };

  const handleSignOut = async () => {
    const prevUser = user;
    await clearAuthToken();
    await clearAccountTwoFactorStatus(prevUser ?? undefined);
    api.setToken(null);
    setUser(null);
    setQuota(null);
    setCredits(null);
    setTwoFactorStatus(DEFAULT_TWO_FACTOR_ACCOUNT_STATUS);
    setTwoFactorChallengePending(false);
    setPendingEmailVerification(null);
    setAuthError(null);
    setHistoryItems([]);
    setSelectedScript(null);
    setActiveTab('home');
  };

  const handleDeleteAccount = async () => {
    await api.deleteAccount();
    await handleSignOut();
    Alert.alert(
      uiLang === 'vi' ? 'Đã xóa tài khoản' : 'Account Deleted',
      uiLang === 'vi'
        ? 'Tài khoản và toàn bộ dữ liệu lịch sử của bạn đã bị xóa vĩnh viễn.'
        : 'Your account and all history data have been permanently deleted.'
    );
  };

  if (bootstrapping) {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.splash}>
          <StatusBar style="dark" />
          <ActivityIndicator size="large" color={THEME.primary} />
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="dark" />

        {!user || !quota ? (
          <AuthScreen
            uiLang={uiLang}
            onChangeUiLang={(lang) => handleChangeLanguageMode(lang)}
            initialApiUrl={apiUrl}
            loading={authLoading}
            errorMessage={authError}
            pendingVerification={pendingEmailVerification}
            onSubmitEmailAuth={handleSubmitEmailAuth}
            onVerifyEmailOtp={handleVerifyEmailOtp}
            onResendEmailOtp={handleResendEmailOtp}
            onChangeEmail={handleChangeAuthEmail}
            onClearError={() => setAuthError(null)}
          />
        ) : selectedScript ? (
          <ResultScreen
            api={api}
            script={selectedScript}
            uiLang={uiLang}
            isPro={isProUser}
            voicePreference={effectiveVoicePreference}
            onChangeVoicePreference={handleChangeVoicePreference}
            onOpenUpgrade={() => setUpgradeModalVisible(true)}
            onBack={() => {
              setSelectedScript(null);
              void refreshAccountSnapshot();
            }}
          />
        ) : (
          <View style={styles.mainWrapper}>
            <AppTopBar
              activeTab={activeTab}
              user={user}
              quota={quota}
              credits={credits}
              uiLang={uiLang}
              onPressUpgrade={() => setUpgradeModalVisible(true)}
              onPressAvatar={() => setActiveTab('settings')}
            />

            <View style={styles.screenArea}>
              {activeTab === 'home' && (
                <HomeScreen
                  api={api}
                  quota={quota}
                  credits={credits}
                  uiLang={uiLang}
                  writingStyle={writingStyle}
                  onChangeWritingStyle={handleChangeWritingStyle}
                  onResultReady={handleResultReady}
                  onOpenUpgrade={() => setUpgradeModalVisible(true)}
                />
              )}

              {activeTab === 'history' && (
                <HistoryScreen
                  api={api}
                  quota={quota}
                  items={historyItems}
                  uiLang={uiLang}
                  isPro={isProUser}
                  voicePreference={effectiveVoicePreference}
                  onChangeVoicePreference={handleChangeVoicePreference}
                  onOpenUpgrade={() => setUpgradeModalVisible(true)}
                  refreshing={refreshingHistory}
                  onRefresh={() => {
                    void refreshHistory();
                    void refreshAccountSnapshot();
                  }}
                  onOpenItem={(item) => setSelectedScript(item)}
                  onDeleteItem={handleDeleteHistoryItem}
                />
              )}

              {activeTab === 'settings' && (
                <SettingsScreen
                  api={api}
                  user={user}
                  quota={quota}
                  credits={credits}
                  legal={legal}
                  uiLang={uiLang}
                  languageMode={languageMode}
                  twoFactorStatus={twoFactorStatus}
                  onChangeLanguageMode={handleChangeLanguageMode}
                  onChangeTwoFactorStatus={handleChangeTwoFactorStatus}
                  onOpenUpgrade={() => setUpgradeModalVisible(true)}
                  onRestorePurchases={handleRestorePurchases}
                  onSignOut={handleSignOut}
                  onDeleteAccount={handleDeleteAccount}
                />
              )}
            </View>

            {/* Placement 1: Adaptive Banner cleanly docked right above bottom tab bar (Home & History only, Free plan only) */}
            {activeTab === 'home' || activeTab === 'history' ? (
              <AdSlotBanner
                quota={quota}
                uiLang={uiLang}
                onPressUpgrade={() => setUpgradeModalVisible(true)}
              />
            ) : null}

            <View style={styles.tabBar}>
              {(
                [
                  {
                    key: 'home',
                    icon: 'home',
                    inactiveIcon: 'home-outline',
                    label: t.tabs.home
                  },
                  {
                    key: 'history',
                    icon: 'time',
                    inactiveIcon: 'time-outline',
                    label: t.tabs.history
                  },
                  {
                    key: 'settings',
                    icon: 'settings',
                    inactiveIcon: 'settings-outline',
                    label: t.tabs.settings
                  }
                ] as const
              ).map((tab) => {
                const active = activeTab === tab.key;
                return (
                  <TouchableOpacity
                    key={tab.key}
                    style={styles.tabItem}
                    onPress={() => {
                      setActiveTab(tab.key);
                      if (tab.key === 'history') {
                        void refreshHistory();
                      } else if (tab.key === 'settings') {
                        void refreshAccountSnapshot();
                      }
                    }}
                  >
                    <Ionicons
                      name={active ? tab.icon : tab.inactiveIcon}
                      size={22}
                      color={active ? THEME.accent : THEME.textMuted}
                    />
                    <Text
                      style={[styles.tabLabel, active && styles.tabLabelActive]}
                    >
                      {tab.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}

        {user ? (
          <TwoFactorModal
            visible={twoFactorChallengePending}
            mode="challenge_gate"
            api={api}
            uiLang={uiLang}
            userEmail={user.email}
            status={twoFactorStatus}
            onStatusUpdated={handleChangeTwoFactorStatus}
            onChallengePassed={() => setTwoFactorChallengePending(false)}
            onSwitchAccount={() => void handleSignOut()}
            onClose={() => undefined}
          />
        ) : null}

        <InterstitialPreviewModal
          visible={pendingResultScript !== null}
          uiLang={uiLang}
          onContinue={() => handleDismissInterstitialPreview(false)}
          onUpgrade={() => handleDismissInterstitialPreview(true)}
        />

        <UpgradeModal
          visible={upgradeModalVisible}
          uiLang={uiLang}
          legal={legal}
          loading={iapLoading}
          onClose={() => setUpgradeModalVisible(false)}
          onSubscribe={handleSubscribePro}
          onRestore={handleRestorePurchases}
        />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: THEME.bg
  },
  splash: {
    flex: 1,
    backgroundColor: THEME.bg,
    alignItems: 'center',
    justifyContent: 'center'
  },
  mainWrapper: {
    flex: 1
  },
  screenArea: {
    flex: 1
  },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: THEME.border,
    backgroundColor: THEME.surface,
    paddingVertical: 8
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    gap: 3
  },
  tabLabel: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '600'
  },
  tabLabelActive: {
    color: THEME.accent
  }
});
