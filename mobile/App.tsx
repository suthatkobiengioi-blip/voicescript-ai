import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AdSlotBanner } from './src/components/AdSlotBanner';
import { InterstitialPreviewModal } from './src/components/InterstitialPreviewModal';
import { UpgradeModal } from './src/components/UpgradeModal';
import { APP_CONFIG } from './src/config/appConfig';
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
import { resolveEffectiveVoicePreference } from './src/services/speechHelpers';
import {
  clearAuthToken,
  loadApiBaseUrl,
  loadAuthToken,
  loadVoicePreference,
  loadWritingStyle,
  saveApiBaseUrl,
  saveAuthToken,
  saveVoicePreference,
  saveWritingStyle
} from './src/services/tokenStore';
import { DEFAULT_WRITING_STYLE } from './src/services/writingStyleHelpers';
import {
  GeneratedScriptItem,
  LegalLinks,
  QuotaSnapshot,
  UiLanguage,
  UserAccount,
  VoicePreference,
  WritingStyle
} from './src/types/models';

type TabKey = 'home' | 'history' | 'settings';

export default function App() {
  const api = useMemo(() => new VoiceScriptApiClient(), []);

  const [bootstrapping, setBootstrapping] = useState(true);
  const [uiLang, setUiLang] = useState<UiLanguage>('vi');
  const [apiUrl, setApiUrl] = useState<string>(APP_CONFIG.defaultApiBaseUrl);

  const [user, setUser] = useState<UserAccount | null>(null);
  const [quota, setQuota] = useState<QuotaSnapshot | null>(null);
  const [legal, setLegal] = useState<LegalLinks>({
    privacyPolicyUrl: APP_CONFIG.privacyPolicyUrl,
    termsOfUseUrl: APP_CONFIG.termsOfUseUrl
  });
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

  useEffect(() => {
    const bootstrap = async () => {
      try {
        const [savedUrl, loadedVoicePref, loadedWritingStyle] = await Promise.all([
          loadApiBaseUrl(),
          loadVoicePreference(),
          loadWritingStyle()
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

        const savedToken = await loadAuthToken();
        if (savedToken) {
          api.setToken(savedToken);
          const me = await api.getMe();
          setUser(me.user);
          setQuota(me.quota);
          setLegal(me.legal);
          const items = await api.listHistory();
          setHistoryItems(items);
        }
      } catch {
        await clearAuthToken();
        api.setToken(null);
      } finally {
        setBootstrapping(false);
      }
    };

    void bootstrap();
  }, [api]);

  const handleSignIn = async (params: {
    email: string;
    displayName?: string;
    apiUrl: string;
  }) => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      api.setBaseUrl(params.apiUrl);
      setApiUrl(params.apiUrl);
      await saveApiBaseUrl(params.apiUrl);

      const session = await api.signInLocal(params.email, params.displayName);
      await saveAuthToken(session.token);
      setUser(session.user);
      setQuota(session.quota);
      setLegal(session.legal);

      const items = await api.listHistory();
      setHistoryItems(items);
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        setAuthError(
          uiLang === 'en' && err.info.messageEn
            ? err.info.messageEn
            : err.info.message
        );
      } else {
        setAuthError(
          uiLang === 'vi'
            ? 'Không thể kết nối máy chủ Backend. Hãy kiểm tra địa chỉ API Backend.'
            : 'Unable to reach backend server. Please verify the Backend API URL.'
        );
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleResultReady = (
    script: GeneratedScriptItem,
    updatedQuota: QuotaSnapshot
  ) => {
    setQuota(updatedQuota);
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
      setUpgradeModalVisible(false);
      Alert.alert(
        uiLang === 'vi' ? 'Nâng cấp thành công!' : 'Upgrade Successful!',
        uiLang === 'vi'
          ? 'Tài khoản của bạn đã lên gói Pro (100 bản ghi/tháng, tối đa 5 phút/bản).'
          : 'Your account is now on Pro (100 recordings/month, up to 5 mins each).'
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
    await clearAuthToken();
    api.setToken(null);
    setUser(null);
    setQuota(null);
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
          <StatusBar style="light" />
          <ActivityIndicator size="large" color={THEME.primary} />
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="light" />

        {!user || !quota ? (
          <AuthScreen
            uiLang={uiLang}
            onChangeUiLang={setUiLang}
            initialApiUrl={apiUrl}
            loading={authLoading}
            errorMessage={authError}
            onSubmit={handleSignIn}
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
            onBack={() => setSelectedScript(null)}
          />
        ) : (
          <View style={styles.mainWrapper}>
            {/* Keep Home & History headers minimalist (WhatsApp/Viber style); QuotaBanner already shows the plan badge on Home */}
            {activeTab === 'settings' ? (
              <View style={styles.topHeader}>
                <Text style={styles.headerTitle}>{t.appTitle}</Text>
                <Text style={styles.headerBadge}>
                  {quota.plan === 'unlimited' || quota.isUnlimited
                    ? 'UNLIMITED'
                    : quota.plan === 'pro'
                      ? 'PRO'
                      : 'FREE'}
                </Text>
              </View>
            ) : null}

            <View style={styles.screenArea}>
              {activeTab === 'home' && (
                <HomeScreen
                  api={api}
                  user={user}
                  quota={quota}
                  uiLang={uiLang}
                  writingStyle={writingStyle}
                  onChangeWritingStyle={handleChangeWritingStyle}
                  onResultReady={handleResultReady}
                  onOpenUpgrade={() => setUpgradeModalVisible(true)}
                  onOpenSettings={() => setActiveTab('settings')}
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
                  onRefresh={refreshHistory}
                  onOpenItem={(item) => setSelectedScript(item)}
                  onDeleteItem={handleDeleteHistoryItem}
                />
              )}

              {activeTab === 'settings' && (
                <SettingsScreen
                  user={user}
                  quota={quota}
                  legal={legal}
                  uiLang={uiLang}
                  voicePreference={effectiveVoicePreference}
                  onChangeVoicePreference={handleChangeVoicePreference}
                  onChangeUiLang={setUiLang}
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
                  { key: 'home', icon: 'mic', label: t.tabs.home },
                  { key: 'history', icon: 'time', label: t.tabs.history },
                  { key: 'settings', icon: 'settings', label: t.tabs.settings }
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
                      }
                    }}
                  >
                    <Ionicons
                      name={tab.icon}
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
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: THEME.border
  },
  headerTitle: {
    color: THEME.textPrimary,
    fontSize: 19,
    fontWeight: '800'
  },
  headerBadge: {
    color: THEME.accent,
    backgroundColor: THEME.surfaceElevated,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    fontSize: 11,
    fontWeight: '800'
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
