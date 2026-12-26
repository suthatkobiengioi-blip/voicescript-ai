import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import toorexLogo from '../../assets/toorex-logo.png';
import { APP_CONFIG } from '../config/appConfig';
import { splitBrandWordmark, THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import {
  AuthFormMode,
  isValidEmailAddress,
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
  onClearError?: () => void;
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
  onChangeEmail,
  onClearError
}: AuthScreenProps) {
  const t = getStrings(uiLang);

  // Main minimalist Sign In state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginLocalError, setLoginLocalError] = useState<string | null>(null);

  // Hidden-by-default Sign Up modal state
  const [signUpModalOpen, setSignUpModalOpen] = useState(false);
  const [signUpName, setSignUpName] = useState('');
  const [signUpEmail, setSignUpEmail] = useState('');
  const [signUpPassword, setSignUpPassword] = useState('');
  const [signUpConfirmPassword, setSignUpConfirmPassword] = useState('');
  const [showSignUpPassword, setShowSignUpPassword] = useState(false);
  const [signUpLocalError, setSignUpLocalError] = useState<string | null>(null);

  // Hidden-by-default "Trouble to sign in" modal state
  const [troubleModalOpen, setTroubleModalOpen] = useState(false);
  const [troubleEmail, setTroubleEmail] = useState('');
  const [troubleLocalError, setTroubleLocalError] = useState<string | null>(
    null
  );
  const [apiUrl, setApiUrl] = useState(initialApiUrl);
  const [showServerConfig, setShowServerConfig] = useState(false);

  // Mandatory 6-digit Email Verification state
  const [otpCode, setOtpCode] = useState('');
  const [otpLocalError, setOtpLocalError] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resentNotice, setResentNotice] = useState(false);

  useEffect(() => {
    setApiUrl(initialApiUrl);
  }, [initialApiUrl]);

  // Whenever backend asks for mandatory Email Verification, close auxiliary modals cleanly
  useEffect(() => {
    if (pendingVerification) {
      setSignUpModalOpen(false);
      setTroubleModalOpen(false);
      setOtpCode('');
      setOtpLocalError(null);
      setResendCooldown(
        Math.max(0, Math.round(pendingVerification.resendAfterSeconds || 60))
      );
    } else {
      setResendCooldown(0);
      setResentNotice(false);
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

  const handleSubmitLogin = () => {
    setLoginLocalError(null);
    const validation = validateEmailPasswordForm({
      mode: 'login',
      email: loginEmail,
      password: loginPassword
    });
    if (validation === 'invalid_email') {
      setLoginLocalError(t.auth.emailPlaceholder);
      return;
    }
    if (validation === 'password_too_short') {
      setLoginLocalError(t.auth.passwordTooShort);
      return;
    }
    onSubmitEmailAuth({
      mode: 'login',
      email: loginEmail.trim(),
      password: loginPassword,
      apiUrl: resolvedApiUrl
    });
  };

  const handleOpenSignUpModal = () => {
    setSignUpLocalError(null);
    onClearError?.();
    if (!signUpEmail && loginEmail.trim()) {
      setSignUpEmail(loginEmail.trim());
    }
    setSignUpModalOpen(true);
  };

  const handleSubmitSignUp = () => {
    setSignUpLocalError(null);
    const validation = validateEmailPasswordForm({
      mode: 'register',
      email: signUpEmail,
      password: signUpPassword,
      confirmPassword: signUpConfirmPassword
    });
    if (validation === 'invalid_email') {
      setSignUpLocalError(t.auth.emailPlaceholder);
      return;
    }
    if (validation === 'password_too_short') {
      setSignUpLocalError(t.auth.passwordTooShort);
      return;
    }
    if (validation === 'password_mismatch') {
      setSignUpLocalError(t.auth.passwordMismatch);
      return;
    }
    onSubmitEmailAuth({
      mode: 'register',
      email: signUpEmail.trim(),
      password: signUpPassword,
      displayName: signUpName.trim() || undefined,
      apiUrl: resolvedApiUrl
    });
  };

  const handleOpenTroubleModal = () => {
    setTroubleLocalError(null);
    onClearError?.();
    setShowServerConfig(false);
    setTroubleEmail(loginEmail.trim() || signUpEmail.trim());
    setTroubleModalOpen(true);
  };

  const handleTroubleResendOtp = () => {
    setTroubleLocalError(null);
    if (!isValidEmailAddress(troubleEmail)) {
      setTroubleLocalError(t.auth.emailPlaceholder);
      return;
    }
    setResentNotice(true);
    onResendEmailOtp({
      email: troubleEmail.trim(),
      apiUrl: resolvedApiUrl
    });
  };

  const handleSubmitOtp = () => {
    if (!pendingVerification) return;
    const normalized = normalizeSixDigitOtpInput(otpCode);
    if (normalized.length !== 6) {
      setOtpLocalError(t.auth.verifyCodePlaceholder);
      return;
    }
    setOtpLocalError(null);
    onVerifyEmailOtp({
      email: pendingVerification.email,
      code: normalized,
      apiUrl: resolvedApiUrl
    });
  };

  const canSubmitLogin =
    loginEmail.trim().includes('@') && loginPassword.length > 0 && !loading;
  const canSubmitSignUp =
    signUpEmail.trim().includes('@') &&
    signUpPassword.length >= 8 &&
    signUpConfirmPassword.length >= 8 &&
    !loading;
  const canSubmitOtp =
    normalizeSixDigitOtpInput(otpCode).length === 6 && !loading;

  const mainError =
    !signUpModalOpen && !troubleModalOpen
      ? loginLocalError || errorMessage
      : null;

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* Compact Language Switcher (top-right, clear of Expo Go controls) */}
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

        <View style={styles.centerStage}>
          {/* Minimalist Brand Header */}
          <View style={styles.brandBlock}>
            <View style={styles.logoCircle}>
              <Image
                source={toorexLogo}
                style={styles.logoImage}
                resizeMode="contain"
                accessibilityLabel={t.appTitle}
              />
            </View>
            <Text
              style={styles.brandName}
              accessibilityRole="header"
              accessibilityLabel={t.appTitle}
            >
              {splitBrandWordmark(t.appTitle).map((segment, index) => (
                <Text
                  key={`${segment}-${index}`}
                  style={{
                    color:
                      THEME.wordmarkColors[index % THEME.wordmarkColors.length]
                  }}
                >
                  {segment}
                </Text>
              ))}
            </Text>
          </View>

          {pendingVerification ? (
            /* MANDATORY 6-DIGIT EMAIL VERIFICATION STEP */
            <View style={styles.verifyCard}>
              <View style={styles.verifyHeaderRow}>
                <View style={styles.verifyIconBox}>
                  <Ionicons
                    name="mail-unread-outline"
                    size={22}
                    color={THEME.accent}
                  />
                </View>
                <View style={styles.verifyHeaderText}>
                  <Text style={styles.verifyTitle}>{t.auth.verifyTitle}</Text>
                  <Text style={styles.verifyEmailPill} numberOfLines={1}>
                    {pendingVerification.email}
                  </Text>
                </View>
              </View>

              <Text style={styles.verifySubtitle}>{t.auth.verifySubtitle}</Text>

              {pendingVerification.deliveryMode === 'email' ? (
                <View style={styles.emailDeliveryBanner}>
                  <Ionicons
                    name="mail-outline"
                    size={15}
                    color={THEME.primary}
                  />
                  <Text style={styles.sandboxNotice}>
                    {t.auth.verifyEmailInboxNotice}
                  </Text>
                </View>
              ) : null}

              {resentNotice && !errorMessage ? (
                <View style={styles.resentNoticeBanner}>
                  <Ionicons
                    name="checkmark-circle-outline"
                    size={15}
                    color={THEME.success}
                  />
                  <Text style={styles.resentNoticeText}>
                    {t.auth.verifyResentNotice}
                  </Text>
                </View>
              ) : null}

              {pendingVerification.deliveryMode === 'sandbox' &&
              pendingVerification.sandboxOtpCode ? (
                <View style={styles.sandboxBanner}>
                  <Text style={styles.sandboxNotice}>
                    {t.auth.sandboxCodeNotice}:{' '}
                    <Text style={styles.sandboxCodeHighlight}>
                      {pendingVerification.sandboxOtpCode}
                    </Text>
                  </Text>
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
                onChangeText={(val) => {
                  setOtpCode(normalizeSixDigitOtpInput(val));
                  if (otpLocalError) setOtpLocalError(null);
                }}
                placeholder={t.auth.verifyCodePlaceholder}
                placeholderTextColor={THEME.textMuted}
                keyboardType="number-pad"
                maxLength={6}
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
              />

              <Text style={styles.ttlHint}>{t.auth.verifyTtlHint}</Text>

              {otpLocalError || errorMessage ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>
                    {otpLocalError || errorMessage}
                  </Text>
                </View>
              ) : null}

              <TouchableOpacity
                style={[styles.primaryBtn, !canSubmitOtp && styles.disabledBtn]}
                disabled={!canSubmitOtp}
                onPress={handleSubmitOtp}
              >
                {loading ? (
                  <ActivityIndicator color={THEME.white} />
                ) : (
                  <Text style={styles.primaryBtnText}>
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
                  onPress={() => {
                    setResentNotice(true);
                    onResendEmailOtp({
                      email: pendingVerification.email,
                      apiUrl: resolvedApiUrl
                    });
                  }}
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
                    setOtpLocalError(null);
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
            </View>
          ) : (
            /* MINIMALIST FACEBOOK-STYLE LOGIN FORM (DEFAULT VIEW) */
            <View style={styles.loginFormBlock}>
              <TextInput
                style={styles.input}
                value={loginEmail}
                onChangeText={(val) => {
                  setLoginEmail(val);
                  if (loginLocalError) setLoginLocalError(null);
                }}
                placeholder={t.auth.loginEmailPlaceholder}
                placeholderTextColor={THEME.textMuted}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="emailAddress"
              />

              <View style={styles.passwordWrap}>
                <TextInput
                  style={styles.passwordInput}
                  value={loginPassword}
                  onChangeText={(val) => {
                    setLoginPassword(val);
                    if (loginLocalError) setLoginLocalError(null);
                  }}
                  placeholder={t.auth.loginPasswordPlaceholder}
                  placeholderTextColor={THEME.textMuted}
                  secureTextEntry={!showLoginPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  textContentType="password"
                />
                <TouchableOpacity
                  onPress={() => setShowLoginPassword((prev) => !prev)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <Ionicons
                    name={showLoginPassword ? 'eye-off-outline' : 'eye-outline'}
                    size={20}
                    color={THEME.textSecondary}
                  />
                </TouchableOpacity>
              </View>

              {mainError ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{mainError}</Text>
                </View>
              ) : null}

              <TouchableOpacity
                style={[
                  styles.primaryBtn,
                  !canSubmitLogin && styles.disabledBtn
                ]}
                disabled={!canSubmitLogin}
                onPress={handleSubmitLogin}
              >
                {loading ? (
                  <ActivityIndicator color={THEME.white} />
                ) : (
                  <Text style={styles.primaryBtnText}>{t.auth.signInBtn}</Text>
                )}
              </TouchableOpacity>

              {/* Single Clean Action Row: Trouble to sign in • Sign up */}
              <View style={styles.authLinksRow}>
                <TouchableOpacity
                  onPress={handleOpenTroubleModal}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text
                    style={styles.troubleLinkText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}
                  >
                    {t.auth.troubleLink}
                  </Text>
                </TouchableOpacity>
                <Text style={styles.authLinksDot}>•</Text>
                <TouchableOpacity
                  onPress={handleOpenSignUpModal}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text
                    style={styles.signUpLinkText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}
                  >
                    {t.auth.signUpLink}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>

        {/* Subtle Legal & Support Footer */}
        <View style={styles.footerBlock}>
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
            <Text style={styles.sep}>•</Text>
            <TouchableOpacity
              onPress={() => Linking.openURL(APP_CONFIG.supportUrl)}
            >
              <Text style={styles.linkText}>{t.settings.supportLink}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>

      {/* SIGN UP MODAL (Only shown when user taps "Sign up") */}
      <Modal
        visible={signUpModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setSignUpModalOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle} numberOfLines={1}>
                {t.auth.signUpModalTitle}
              </Text>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setSignUpModalOpen(false)}
                accessibilityLabel={t.auth.closeBtn}
              >
                <Ionicons name="close" size={20} color={THEME.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              contentContainerStyle={styles.modalScrollContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.modalSubtitle}>
                {t.auth.signUpModalSubtitle}
              </Text>

              <TextInput
                style={styles.input}
                value={signUpName}
                onChangeText={setSignUpName}
                placeholder={t.auth.namePlaceholder}
                placeholderTextColor={THEME.textMuted}
              />

              <TextInput
                style={styles.input}
                value={signUpEmail}
                onChangeText={(val) => {
                  setSignUpEmail(val);
                  if (signUpLocalError) setSignUpLocalError(null);
                }}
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
                  value={signUpPassword}
                  onChangeText={(val) => {
                    setSignUpPassword(val);
                    if (signUpLocalError) setSignUpLocalError(null);
                  }}
                  placeholder={t.auth.passwordPlaceholder}
                  placeholderTextColor={THEME.textMuted}
                  secureTextEntry={!showSignUpPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  textContentType="newPassword"
                />
                <TouchableOpacity
                  onPress={() => setShowSignUpPassword((prev) => !prev)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <Ionicons
                    name={
                      showSignUpPassword ? 'eye-off-outline' : 'eye-outline'
                    }
                    size={20}
                    color={THEME.textSecondary}
                  />
                </TouchableOpacity>
              </View>

              <TextInput
                style={styles.input}
                value={signUpConfirmPassword}
                onChangeText={(val) => {
                  setSignUpConfirmPassword(val);
                  if (signUpLocalError) setSignUpLocalError(null);
                }}
                placeholder={t.auth.confirmPasswordPlaceholder}
                placeholderTextColor={THEME.textMuted}
                secureTextEntry={!showSignUpPassword}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="newPassword"
              />

              {signUpLocalError || errorMessage ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>
                    {signUpLocalError || errorMessage}
                  </Text>
                </View>
              ) : null}

              <TouchableOpacity
                style={[
                  styles.primaryBtn,
                  !canSubmitSignUp && styles.disabledBtn
                ]}
                disabled={!canSubmitSignUp}
                onPress={handleSubmitSignUp}
              >
                {loading ? (
                  <ActivityIndicator color={THEME.white} />
                ) : (
                  <Text style={styles.primaryBtnText}>{t.auth.signUpBtn}</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* TROUBLE TO SIGN IN MODAL (Only shown when user taps "Trouble to sign in") */}
      <Modal
        visible={troubleModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setTroubleModalOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle} numberOfLines={1}>
                {t.auth.troubleModalTitle}
              </Text>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setTroubleModalOpen(false)}
                accessibilityLabel={t.auth.closeBtn}
              >
                <Ionicons name="close" size={20} color={THEME.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              contentContainerStyle={styles.modalScrollContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {/* 1. Resend 6-digit Email Verification OTP */}
              <View style={styles.troubleSection}>
                <View style={styles.troubleSectionHeader}>
                  <Ionicons
                    name="mail-outline"
                    size={17}
                    color={THEME.accent}
                  />
                  <Text style={styles.troubleSectionTitle}>
                    {t.auth.troubleResendTitle}
                  </Text>
                </View>
                <Text style={styles.troubleSectionDesc}>
                  {t.auth.troubleResendDesc}
                </Text>

                <TextInput
                  style={styles.input}
                  value={troubleEmail}
                  onChangeText={(val) => {
                    setTroubleEmail(val);
                    if (troubleLocalError) setTroubleLocalError(null);
                  }}
                  placeholder={t.auth.emailPlaceholder}
                  placeholderTextColor={THEME.textMuted}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                {troubleLocalError || errorMessage ? (
                  <View style={styles.errorBox}>
                    <Text style={styles.errorText}>
                      {troubleLocalError || errorMessage}
                    </Text>
                  </View>
                ) : null}

                <TouchableOpacity
                  style={[
                    styles.primaryBtn,
                    (!troubleEmail.trim().includes('@') || loading) &&
                      styles.disabledBtn
                  ]}
                  disabled={!troubleEmail.trim().includes('@') || loading}
                  onPress={handleTroubleResendOtp}
                >
                  {loading ? (
                    <ActivityIndicator color={THEME.white} />
                  ) : (
                    <Text style={styles.primaryBtnText}>
                      {t.auth.troubleResendBtn}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>

              {/* 2. 2FA & Recovery Code Guidance */}
              <View style={styles.troubleSection}>
                <View style={styles.troubleSectionHeader}>
                  <Ionicons
                    name="shield-checkmark-outline"
                    size={17}
                    color={THEME.success}
                  />
                  <Text style={styles.troubleSectionTitle}>
                    {t.auth.trouble2faTitle}
                  </Text>
                </View>
                <Text style={styles.troubleSectionDesc}>
                  {t.auth.trouble2faDesc}
                </Text>
              </View>

              {/* 3. Collapsible Backend API URL (for Expo Go LAN testing) */}
              <View style={styles.troubleSection}>
                <TouchableOpacity
                  style={styles.advancedToggle}
                  onPress={() => setShowServerConfig((prev) => !prev)}
                >
                  <Ionicons
                    name="server-outline"
                    size={16}
                    color={THEME.textSecondary}
                  />
                  <Text style={styles.advancedToggleText}>
                    {t.auth.troubleServerTitle}
                  </Text>
                  <Ionicons
                    name={showServerConfig ? 'chevron-up' : 'chevron-down'}
                    size={16}
                    color={THEME.textMuted}
                  />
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
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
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
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: 48,
    paddingBottom: 24
  },
  langSwitchRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingRight: 52,
    gap: 6
  },
  langBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: THEME.border,
    backgroundColor: THEME.surface
  },
  langBtnActive: {
    borderColor: THEME.primary,
    backgroundColor: THEME.primarySoft
  },
  langBtnText: {
    color: THEME.textPrimary,
    fontSize: 11,
    fontWeight: '700'
  },
  centerStage: {
    flex: 1,
    justifyContent: 'center',
    paddingVertical: 24,
    gap: 28
  },
  brandBlock: {
    alignItems: 'center',
    gap: 10
  },
  logoCircle: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: THEME.primary,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center'
  },
  logoImage: {
    width: 76,
    height: 76
  },
  brandName: {
    color: THEME.primary,
    fontSize: 30,
    lineHeight: 36,
    fontWeight: '800',
    letterSpacing: -0.4,
    textAlign: 'center'
  },
  loginFormBlock: {
    gap: 12
  },
  input: {
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: THEME.textPrimary,
    fontSize: 15
  },
  passwordWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 14,
    paddingHorizontal: 16
  },
  passwordInput: {
    flex: 1,
    paddingVertical: 14,
    color: THEME.textPrimary,
    fontSize: 15
  },
  primaryBtn: {
    backgroundColor: THEME.primary,
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4
  },
  disabledBtn: {
    opacity: 0.5
  },
  primaryBtnText: {
    color: THEME.white,
    fontSize: 16,
    fontWeight: '700'
  },
  authLinksRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    marginTop: 8,
    paddingHorizontal: 4
  },
  troubleLinkText: {
    color: THEME.textSecondary,
    fontSize: 14,
    fontWeight: '600'
  },
  authLinksDot: {
    color: THEME.textMuted,
    fontSize: 14
  },
  signUpLinkText: {
    color: THEME.primary,
    fontSize: 14,
    fontWeight: '700'
  },
  verifyCard: {
    backgroundColor: THEME.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 18,
    gap: 12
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
    backgroundColor: THEME.primarySoft,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    alignItems: 'center',
    justifyContent: 'center'
  },
  verifyHeaderText: {
    flex: 1,
    gap: 2
  },
  verifyTitle: {
    color: THEME.textPrimary,
    fontSize: 18,
    fontWeight: '700'
  },
  verifyEmailPill: {
    color: THEME.primary,
    fontSize: 13,
    fontWeight: '600'
  },
  verifySubtitle: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 18
  },
  emailDeliveryBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: THEME.primarySoft,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    borderRadius: 12,
    padding: 10
  },
  resentNoticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: THEME.successSoft,
    borderWidth: 1,
    borderColor: THEME.successSoftBorder,
    borderRadius: 12,
    padding: 10
  },
  resentNoticeText: {
    color: THEME.successText,
    fontSize: 12,
    fontWeight: '600',
    flex: 1
  },
  sandboxBanner: {
    backgroundColor: THEME.primarySoft,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    borderRadius: 12,
    padding: 10,
    gap: 8
  },
  sandboxNotice: {
    color: THEME.primaryText,
    fontSize: 12,
    lineHeight: 17,
    flex: 1
  },
  sandboxCodeHighlight: {
    color: THEME.primaryTextStrong,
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
    borderWidth: 1.5,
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
    color: THEME.primary,
    fontSize: 12,
    fontWeight: '700'
  },
  changeEmailText: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600'
  },
  errorBox: {
    backgroundColor: THEME.dangerSoft,
    borderColor: THEME.dangerSoftBorder,
    borderWidth: 1,
    borderRadius: 12,
    padding: 11
  },
  errorText: {
    color: THEME.dangerText,
    fontSize: 13,
    lineHeight: 18
  },
  footerBlock: {
    paddingTop: 12
  },
  legalLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    columnGap: 8,
    rowGap: 6
  },
  linkText: {
    color: THEME.textMuted,
    fontSize: 11,
    textDecorationLine: 'underline',
    textAlign: 'center'
  },
  sep: {
    color: THEME.textMuted,
    fontSize: 11
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: THEME.backdrop,
    justifyContent: 'flex-end'
  },
  modalSheet: {
    backgroundColor: THEME.groupedBg,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: THEME.border,
    maxHeight: '88%',
    paddingTop: 16,
    paddingBottom: 24
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: THEME.border
  },
  modalTitle: {
    color: THEME.textPrimary,
    fontSize: 18,
    fontWeight: '700',
    flex: 1,
    paddingRight: 8
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  modalScrollContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 16,
    gap: 12
  },
  modalSubtitle: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 19
  },
  troubleSection: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 14,
    gap: 10
  },
  troubleSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  troubleSectionTitle: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    flex: 1
  },
  troubleSectionDesc: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 18
  },
  advancedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2
  },
  advancedToggleText: {
    color: THEME.textSecondary,
    fontSize: 13,
    fontWeight: '600',
    flex: 1
  }
});
