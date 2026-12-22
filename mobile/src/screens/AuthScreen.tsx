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
import {
  AuthFormMode,
  isGoogleOAuthConfigured,
  normalizeSixDigitOtpInput,
  validateEmailPasswordForm
} from '../services/authFlowHelpers';
import { EmailVerificationChallenge, UiLanguage } from '../types/models';

interface AuthScreenProps {
  uiLang: UiLanguage;
  onChangeUiLang: (lang: UiLanguage) => void;
  initialApiUrl: string;
  loading: boolean;
  errorMessage: string | null;
  pendingVerification: EmailVerificationChallenge | null;
  onSubmitEmailAuth: (params: {
    mode: AuthFormMode;
    email: string;
    password: string;
    displayName?: string;
    apiUrl: string;
  }) => void;
  onVerifyEmailOtp: (params: {
    email: string;
    code: string;
    apiUrl: string;
  }) => void;
  onResendEmailOtp: (params: { email: string; apiUrl: string }) => void;
  onChangeEmail: () => void;
}

export function AuthScreen({
  uiLang,
  onChangeUiLang,
  initialApiUrl,
  loading,
  errorMessage,
  pendingVerification,
  onSubmitEmailAuth,
  onVerifyEmailOtp,
  onResendEmailOtp,
  onChangeEmail
}: AuthScreenProps) {
  const t = getStrings(uiLang);
  const [mode, setMode] = useState<AuthFormMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [apiUrl, setApiUrl] = useState(initialApiUrl);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [googleNoticeVisible, setGoogleNoticeVisible] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  // Verify Email OTP state
  const [otpCode, setOtpCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    setApiUrl(initialApiUrl);
  }, [initialApiUrl]);

  useEffect(() => {
    if (pendingVerification) {
      setOtpCode('');
      setLocalError(null);
      setResendCooldown(
        Math.max(0, Math.round(pendingVerification.resendAfterSeconds || 60))
      );
    } else {
      setResendCooldown(0);
    }
  }, [pendingVerification]);

  useEffect(() => {
    if (!pendingVerification || resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [pendingVerification, resendCooldown]);

  const resolvedApiUrl = apiUrl.trim() || APP_CONFIG.defaultApiBaseUrl;
  const activeError = localError || errorMessage;

  const handleSwitchMode = (nextMode: AuthFormMode) => {
    setMode(nextMode);
    setLocalError(null);
    setGoogleNoticeVisible(false);
  };

  const handlePressGoogle = () => {
    if (!isGoogleOAuthConfigured()) {
      setGoogleNoticeVisible(true);
      return;
    }
    setGoogleNoticeVisible(true);
  };

  const handleSubmitForm = () => {
    setLocalError(null);
    const validation = validateEmailPasswordForm({
      mode,
      email,
      password,
      confirmPassword: mode === 'register' ? confirmPassword : undefined
    });

    if (validation === 'invalid_email') {
      setLocalError(t.auth.emailPlaceholder);
      return;
    }
    if (validation === 'password_too_short') {
      setLocalError(t.auth.passwordTooShort);
      return;
    }
    if (validation === 'password_mismatch') {
      setLocalError(t.auth.passwordMismatch);
      return;
    }

    onSubmitEmailAuth({
      mode,
      email: email.trim(),
      password,
      displayName:
        mode === 'register' ? displayName.trim() || undefined : undefined,
      apiUrl: resolvedApiUrl
    });
  };

  const handleSubmitOtp = () => {
    if (!pendingVerification) return;
    const normalized = normalizeSixDigitOtpInput(otpCode);
    if (normalized.length !== 6) {
      setLocalError(t.auth.verifyCodePlaceholder);
      return;
    }
    setLocalError(null);
    onVerifyEmailOtp({
      email: pendingVerification.email,
      code: normalized,
      apiUrl: resolvedApiUrl
    });
  };

  const canSubmitForm =
    email.trim().includes('@') && password.length > 0 && !loading;
  const canSubmitOtp =
    normalizeSixDigitOtpInput(otpCode).length === 6 && !loading;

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
            <Ionicons name="mic" size={36} color={THEME.white} />
          </View>
          <Text style={styles.brandName}>{t.appTitle}</Text>
          <Text style={styles.tagline}>{t.tagline}</Text>
        </View>

        <View style={styles.card}>
          {pendingVerification ? (
            /* MANDATORY EMAIL VERIFICATION STEP */
            <>
              <View style={styles.verifyHeaderRow}>
                <View style={styles.verifyIconBox}>
                  <Ionicons
                    name="mail-unread-outline"
                    size={22}
                    color={THEME.accent}
                  />
                </View>
                <View style={styles.verifyHeaderText}>
                  <Text style={styles.cardTitle}>{t.auth.verifyTitle}</Text>
                  <Text style={styles.verifyEmailPill} numberOfLines={1}>
                    {pendingVerification.email}
                  </Text>
                </View>
              </View>

              <Text style={styles.cardSubtitle}>{t.auth.verifySubtitle}</Text>

              {pendingVerification.deliveryMode === 'sandbox' &&
              pendingVerification.sandboxOtpCode ? (
                <View style={styles.sandboxBanner}>
                  <View style={styles.sandboxTextWrap}>
                    <Text style={styles.sandboxNotice}>
                      {t.auth.sandboxCodeNotice}:{' '}
                      <Text style={styles.sandboxCodeHighlight}>
                        {pendingVerification.sandboxOtpCode}
                      </Text>
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.sandboxFillBtn}
                    onPress={() =>
                      setOtpCode(pendingVerification.sandboxOtpCode || '')
                    }
                  >
                    <Text style={styles.sandboxFillText}>
                      {t.auth.sandboxAutoFillBtn}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              <TextInput
                style={styles.otpInput}
                value={otpCode}
                onChangeText={(val) =>
                  setOtpCode(normalizeSixDigitOtpInput(val))
                }
                placeholder={t.auth.verifyCodePlaceholder}
                placeholderTextColor={THEME.textMuted}
                keyboardType="number-pad"
                maxLength={6}
                textContentType="oneTimeCode"
              />

              <Text style={styles.ttlHint}>{t.auth.verifyTtlHint}</Text>

              {activeError ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{activeError}</Text>
                </View>
              ) : null}

              <TouchableOpacity
                style={[styles.submitBtn, !canSubmitOtp && styles.disabledBtn]}
                disabled={!canSubmitOtp}
                onPress={handleSubmitOtp}
              >
                {loading ? (
                  <ActivityIndicator color={THEME.white} />
                ) : (
                  <Text style={styles.submitBtnText}>
                    {t.auth.verifySubmitBtn}
                  </Text>
                )}
              </TouchableOpacity>

              <View style={styles.verifyActionsRow}>
                <TouchableOpacity
                  style={[
                    styles.secondaryActionBtn,
                    (resendCooldown > 0 || loading) && styles.disabledBtn
                  ]}
                  disabled={resendCooldown > 0 || loading}
                  onPress={() =>
                    onResendEmailOtp({
                      email: pendingVerification.email,
                      apiUrl: resolvedApiUrl
                    })
                  }
                >
                  <Ionicons
                    name="refresh-outline"
                    size={15}
                    color={THEME.accent}
                  />
                  <Text
                    style={styles.secondaryActionText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}
                  >
                    {resendCooldown > 0
                      ? t.auth.resendCountdown(resendCooldown)
                      : t.auth.resendCodeBtn}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.secondaryActionBtn}
                  disabled={loading}
                  onPress={() => {
                    setOtpCode('');
                    setLocalError(null);
                    onChangeEmail();
                  }}
                >
                  <Ionicons
                    name="arrow-back-outline"
                    size={15}
                    color={THEME.textSecondary}
                  />
                  <Text
                    style={styles.changeEmailText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}
                  >
                    {t.auth.changeEmailBtn}
                  </Text>
                </TouchableOpacity>
              </View>
            </>
          ) : (
            /* LOGIN / SIGN UP FORM */
            <>
              <Text style={styles.cardTitle}>{t.auth.welcome}</Text>
              <Text style={styles.cardSubtitle}>{t.auth.subtitle}</Text>

              {/* Segmented Login / Sign Up Switcher */}
              <View style={styles.modeSwitchTrack}>
                <TouchableOpacity
                  style={[
                    styles.modeSwitchBtn,
                    mode === 'login' && styles.modeSwitchBtnActive
                  ]}
                  onPress={() => handleSwitchMode('login')}
                >
                  <Text
                    style={[
                      styles.modeSwitchText,
                      mode === 'login' && styles.modeSwitchTextActive
                    ]}
                  >
                    {t.auth.signInTab}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.modeSwitchBtn,
                    mode === 'register' && styles.modeSwitchBtnActive
                  ]}
                  onPress={() => handleSwitchMode('register')}
                >
                  <Text
                    style={[
                      styles.modeSwitchText,
                      mode === 'register' && styles.modeSwitchTextActive
                    ]}
                  >
                    {t.auth.signUpTab}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Quick Google Sign-In (Milestone 2 OAuth / Expo Go safe fallback) */}
              <TouchableOpacity
                style={styles.googleBtn}
                onPress={handlePressGoogle}
                activeOpacity={0.75}
              >
                <Ionicons name="logo-google" size={18} color={THEME.white} />
                <Text style={styles.googleBtnText}>{t.auth.googleBtn}</Text>
              </TouchableOpacity>

              {googleNoticeVisible ? (
                <View style={styles.infoBox}>
                  <Ionicons
                    name="information-circle-outline"
                    size={16}
                    color={THEME.accent}
                  />
                  <Text style={styles.infoText}>
                    {t.auth.googleFallbackNotice}
                  </Text>
                </View>
              ) : null}

              <View style={styles.dividerRow}>
                <View style={styles.dividerLine} />
                <Text style={styles.dividerText}>{t.auth.orEmailDivider}</Text>
                <View style={styles.dividerLine} />
              </View>

              {mode === 'register' ? (
                <TextInput
                  style={styles.input}
                  value={displayName}
                  onChangeText={setDisplayName}
                  placeholder={t.auth.namePlaceholder}
                  placeholderTextColor={THEME.textMuted}
                />
              ) : null}

              <TextInput
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder={t.auth.emailPlaceholder}
                placeholderTextColor={THEME.textMuted}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="emailAddress"
              />

              <View style={styles.passwordWrap}>
                <TextInput
                  style={styles.passwordInput}
                  value={password}
                  onChangeText={setPassword}
                  placeholder={t.auth.passwordPlaceholder}
                  placeholderTextColor={THEME.textMuted}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  textContentType={
                    mode === 'register' ? 'newPassword' : 'password'
                  }
                />
                <TouchableOpacity
                  onPress={() => setShowPassword((prev) => !prev)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons
                    name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                    size={20}
                    color={THEME.textSecondary}
                  />
                </TouchableOpacity>
              </View>

              {mode === 'register' ? (
                <TextInput
                  style={styles.input}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  placeholder={t.auth.confirmPasswordPlaceholder}
                  placeholderTextColor={THEME.textMuted}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  textContentType="newPassword"
                />
              ) : null}

              <TouchableOpacity
                onPress={() => setShowServerConfig((prev) => !prev)}
                style={styles.advancedToggle}
              >
                <Ionicons
                  name={showServerConfig ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color={THEME.textSecondary}
                />
                <Text style={styles.advancedToggleText}>
                  {t.auth.serverLabel}
                </Text>
              </TouchableOpacity>

              {showServerConfig ? (
                <TextInput
                  style={styles.input}
                  value={apiUrl}
                  onChangeText={setApiUrl}
                  placeholder="https://voicescript-ai.cloud.run"
                  placeholderTextColor={THEME.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              ) : null}

              {activeError ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{activeError}</Text>
                </View>
              ) : null}

              <TouchableOpacity
                style={[styles.submitBtn, !canSubmitForm && styles.disabledBtn]}
                disabled={!canSubmitForm}
                onPress={handleSubmitForm}
              >
                {loading ? (
                  <ActivityIndicator color={THEME.white} />
                ) : (
                  <Text style={styles.submitBtnText}>
                    {mode === 'register' ? t.auth.signUpBtn : t.auth.signInBtn}
                  </Text>
                )}
              </TouchableOpacity>
            </>
          )}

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
    gap: 18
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
    gap: 8
  },
  logoCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: THEME.primary,
    alignItems: 'center',
    justifyContent: 'center'
  },
  brandName: {
    color: THEME.textPrimary,
    fontSize: 26,
    fontWeight: '800'
  },
  tagline: {
    color: THEME.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19
  },
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 18,
    gap: 11
  },
  cardTitle: {
    color: THEME.textPrimary,
    fontSize: 19,
    fontWeight: '700'
  },
  cardSubtitle: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 18
  },
  modeSwitchTrack: {
    flexDirection: 'row',
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 3,
    gap: 4
  },
  modeSwitchBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 9,
    alignItems: 'center'
  },
  modeSwitchBtnActive: {
    backgroundColor: THEME.primary
  },
  modeSwitchText: {
    color: THEME.textSecondary,
    fontSize: 14,
    fontWeight: '600'
  },
  modeSwitchTextActive: {
    color: THEME.white,
    fontWeight: '700'
  },
  googleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14
  },
  googleBtnText: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '700'
  },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: 'rgba(34, 211, 238, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(34, 211, 238, 0.3)',
    borderRadius: 10,
    padding: 10
  },
  infoText: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    flex: 1
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 2
  },
  dividerLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: THEME.border
  },
  dividerText: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '600'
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
  passwordWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 12,
    paddingHorizontal: 14
  },
  passwordInput: {
    flex: 1,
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
  verifyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12
  },
  verifyIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: 'rgba(34, 211, 238, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(34, 211, 238, 0.35)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  verifyHeaderText: {
    flex: 1,
    gap: 2
  },
  verifyEmailPill: {
    color: THEME.accent,
    fontSize: 13,
    fontWeight: '600'
  },
  sandboxBanner: {
    backgroundColor: 'rgba(99, 102, 241, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(99, 102, 241, 0.4)',
    borderRadius: 12,
    padding: 10,
    gap: 8
  },
  sandboxTextWrap: {
    gap: 4
  },
  sandboxNotice: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17
  },
  sandboxCodeHighlight: {
    color: THEME.white,
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 1.5
  },
  sandboxFillBtn: {
    alignSelf: 'flex-start',
    backgroundColor: THEME.primary,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6
  },
  sandboxFillText: {
    color: THEME.white,
    fontSize: 12,
    fontWeight: '700'
  },
  otpInput: {
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.primary,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: THEME.textPrimary,
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: 8,
    textAlign: 'center'
  },
  ttlHint: {
    color: THEME.textMuted,
    fontSize: 12,
    textAlign: 'center'
  },
  verifyActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2
  },
  secondaryActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 8
  },
  secondaryActionText: {
    color: THEME.accent,
    fontSize: 12,
    fontWeight: '700'
  },
  changeEmailText: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600'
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
    marginTop: 2
  },
  disabledBtn: {
    opacity: 0.5
  },
  submitBtnText: {
    color: THEME.white,
    fontSize: 15,
    fontWeight: '700'
  },
  legalNote: {
    color: THEME.textMuted,
    fontSize: 11,
    textAlign: 'center',
    marginTop: 4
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
