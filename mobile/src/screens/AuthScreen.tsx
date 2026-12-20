import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { APP_CONFIG } from '../config/appConfig';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { UiLanguage } from '../types/models';

interface AuthScreenProps {
  uiLang: UiLanguage;
  onChangeUiLang: (lang: UiLanguage) => void;
  initialApiUrl: string;
  loading: boolean;
  errorMessage: string | null;
  onSubmit: (params: {
    email: string;
    displayName?: string;
    apiUrl: string;
  }) => void;
}

export function AuthScreen({
  uiLang,
  onChangeUiLang,
  initialApiUrl,
  loading,
  errorMessage,
  onSubmit
}: AuthScreenProps) {
  const t = getStrings(uiLang);
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [apiUrl, setApiUrl] = useState(initialApiUrl);
  const [showServerConfig, setShowServerConfig] = useState(false);

  useEffect(() => {
    setApiUrl(initialApiUrl);
  }, [initialApiUrl]);

  const canSubmit = email.trim().includes('@') && !loading;

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.langSwitchRow}>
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

        <View style={styles.brandBlock}>
          <View style={styles.logoCircle}>
            <Ionicons name="mic" size={38} color={THEME.white} />
          </View>
          <Text style={styles.brandName}>{t.appTitle}</Text>
          <Text style={styles.tagline}>{t.tagline}</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t.auth.welcome}</Text>
          <Text style={styles.cardSubtitle}>{t.auth.subtitle}</Text>

          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            placeholder={t.auth.emailPlaceholder}
            placeholderTextColor={THEME.textMuted}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
          />

          <TextInput
            style={styles.input}
            value={displayName}
            onChangeText={setDisplayName}
            placeholder={t.auth.namePlaceholder}
            placeholderTextColor={THEME.textMuted}
          />

          <TouchableOpacity
            onPress={() => setShowServerConfig((prev) => !prev)}
            style={styles.advancedToggle}
          >
            <Ionicons
              name={showServerConfig ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={THEME.textSecondary}
            />
            <Text style={styles.advancedToggleText}>{t.auth.serverLabel}</Text>
          </TouchableOpacity>

          {showServerConfig && (
            <TextInput
              style={styles.input}
              value={apiUrl}
              onChangeText={setApiUrl}
              placeholder="http://192.168.1.x:8080"
              placeholderTextColor={THEME.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
            />
          )}

          {errorMessage ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          ) : null}

          <TouchableOpacity
            style={[styles.submitBtn, !canSubmit && styles.disabledBtn]}
            disabled={!canSubmit}
            onPress={() =>
              onSubmit({
                email: email.trim(),
                displayName: displayName.trim() || undefined,
                apiUrl: apiUrl.trim() || APP_CONFIG.defaultApiBaseUrl
              })
            }
          >
            {loading ? (
              <ActivityIndicator color={THEME.white} />
            ) : (
              <Text style={styles.submitBtnText}>{t.auth.continueBtn}</Text>
            )}
          </TouchableOpacity>

          <Text style={styles.legalNote}>{t.auth.legalNote}</Text>
          <View style={styles.legalLinks}>
            <TouchableOpacity
              onPress={() => Linking.openURL(APP_CONFIG.privacyPolicyUrl)}
            >
              <Text style={styles.linkText}>{t.settings.privacyPolicy}</Text>
            </TouchableOpacity>
            <Text style={styles.sep}>•</Text>
            <TouchableOpacity
              onPress={() => Linking.openURL(APP_CONFIG.termsOfUseUrl)}
            >
              <Text style={styles.linkText}>{t.settings.termsOfUse}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.bg
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingTop: 52,
    paddingBottom: 28,
    gap: 20
  },
  langSwitchRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    flexWrap: 'wrap',
    paddingRight: 52,
    gap: 8
  },
  langBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: THEME.border,
    backgroundColor: THEME.surface
  },
  langBtnActive: {
    borderColor: THEME.primary,
    backgroundColor: 'rgba(99, 102, 241, 0.25)'
  },
  langBtnText: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '600'
  },
  brandBlock: {
    alignItems: 'center',
    gap: 10
  },
  logoCircle: {
    width: 78,
    height: 78,
    borderRadius: 39,
    backgroundColor: THEME.primary,
    alignItems: 'center',
    justifyContent: 'center'
  },
  brandName: {
    color: THEME.textPrimary,
    fontSize: 28,
    fontWeight: '800'
  },
  tagline: {
    color: THEME.textSecondary,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20
  },
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 20,
    gap: 12
  },
  cardTitle: {
    color: THEME.textPrimary,
    fontSize: 19,
    fontWeight: '700'
  },
  cardSubtitle: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 19
  },
  input: {
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: THEME.textPrimary,
    fontSize: 15
  },
  advancedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 2
  },
  advancedToggleText: {
    color: THEME.textSecondary,
    fontSize: 12
  },
  errorBox: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderColor: THEME.danger,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 13
  },
  submitBtn: {
    backgroundColor: THEME.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 4
  },
  disabledBtn: {
    opacity: 0.5
  },
  submitBtnText: {
    color: THEME.white,
    fontSize: 16,
    fontWeight: '700'
  },
  legalNote: {
    color: THEME.textMuted,
    fontSize: 11,
    textAlign: 'center'
  },
  legalLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    columnGap: 8,
    rowGap: 6,
    paddingHorizontal: 4
  },
  linkText: {
    color: THEME.accent,
    fontSize: 11,
    textDecorationLine: 'underline',
    textAlign: 'center',
    flexShrink: 1
  },
  sep: {
    color: THEME.textMuted,
    fontSize: 11
  }
});
