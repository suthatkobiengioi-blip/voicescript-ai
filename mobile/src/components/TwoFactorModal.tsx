import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { ApiClientError, VoiceScriptApiClient } from '../services/apiClient';
import {
  TotpSetupResponse,
  TwoFactorAccountStatus,
  UiLanguage
} from '../types/models';

interface TwoFactorModalProps {
  visible: boolean;
  mode?: 'manage' | 'challenge_gate';
  api: VoiceScriptApiClient;
  uiLang: UiLanguage;
  userEmail: string;
  status: TwoFactorAccountStatus;
  onStatusUpdated: (next: TwoFactorAccountStatus) => void;
  onChallengePassed?: () => void;
  onSwitchAccount?: () => void;
  onClose: () => void;
}

export function TwoFactorModal({
  visible,
  mode = 'manage',
  api,
  uiLang,
  userEmail,
  status,
  onStatusUpdated,
  onChallengePassed,
  onSwitchAccount,
  onClose
}: TwoFactorModalProps) {
  const t = getStrings(uiLang);
  const copy = t.settings.twoFactorModal;

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Enrollment state (kept in ephemeral component memory only — never persisted)
  const [setupData, setSetupData] = useState<TotpSetupResponse | null>(null);
  const [enrollCode, setEnrollCode] = useState('');
  const [freshRecoveryCodes, setFreshRecoveryCodes] = useState<string[] | null>(
    null
  );
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);
  const [copiedCodes, setCopiedCodes] = useState(false);

  // Live test / login challenge state
  const [challengeCode, setChallengeCode] = useState('');

  // Disable confirmation state
  const [disableExpanded, setDisableExpanded] = useState(false);
  const [disableCode, setDisableCode] = useState('');

  useEffect(() => {
    if (!visible) {
      setBusy(false);
      setErrorMsg(null);
      setSuccessMsg(null);
      setSetupData(null);
      setEnrollCode('');
      setFreshRecoveryCodes(null);
      setCopiedKey(false);
      setCopiedUri(false);
      setCopiedCodes(false);
      setChallengeCode('');
      setDisableExpanded(false);
      setDisableCode('');
    }
  }, [visible, userEmail]);

  const extractError = (err: unknown): string => {
    if (err instanceof ApiClientError) {
      return uiLang === 'en' && err.info.messageEn
        ? err.info.messageEn
        : err.info.message;
    }
    return copy.genericError;
  };

  const handleStartSetup = async () => {
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const result = await api.setupTotp2FA();
      setSetupData(result);
      setEnrollCode('');
      onStatusUpdated(result.status);
    } catch (err) {
      setErrorMsg(extractError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyManualKey = async () => {
    if (!setupData) return;
    await Clipboard.setStringAsync(setupData.manualKey);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
  };

  const handleCopyOtpAuthUri = async () => {
    if (!setupData) return;
    await Clipboard.setStringAsync(setupData.otpauthUri);
    setCopiedUri(true);
    setTimeout(() => setCopiedUri(false), 2000);
  };

  const handleVerifyEnroll = async () => {
    const trimmed = enrollCode.trim();
    if (trimmed.length < 6) {
      setErrorMsg(copy.totpCodePlaceholder);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const result = await api.verifyEnrollTotp2FA(trimmed);
      setSetupData(null);
      setEnrollCode('');
      setFreshRecoveryCodes(result.recoveryCodes);
      onStatusUpdated(result.status);
    } catch (err) {
      setErrorMsg(extractError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyAllRecoveryCodes = async () => {
    if (!freshRecoveryCodes || freshRecoveryCodes.length === 0) return;
    await Clipboard.setStringAsync(freshRecoveryCodes.join('\n'));
    setCopiedCodes(true);
    setTimeout(() => setCopiedCodes(false), 2500);
  };

  const handleVerifyChallenge = async () => {
    const trimmed = challengeCode.trim();
    if (trimmed.length < 6) {
      setErrorMsg(copy.challengePlaceholder);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const result = await api.verifyTwoFactorChallenge(trimmed);
      setChallengeCode('');
      onStatusUpdated(result.status);
      setSuccessMsg(
        result.methodUsed === 'recovery_code'
          ? copy.testSuccessRecovery
          : copy.testSuccessTotp
      );
      if (mode === 'challenge_gate' && onChallengePassed) {
        onChallengePassed();
      }
    } catch (err) {
      setErrorMsg(extractError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDisableTwoFactor = async () => {
    const trimmed = disableCode.trim();
    if (trimmed.length < 6) {
      setErrorMsg(copy.challengePlaceholder);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const result = await api.disableTwoFactor(trimmed);
      setDisableCode('');
      setDisableExpanded(false);
      setFreshRecoveryCodes(null);
      onStatusUpdated(result.status);
    } catch (err) {
      setErrorMsg(extractError(err));
    } finally {
      setBusy(false);
    }
  };

  const isChallengeGate = mode === 'challenge_gate';
  const envLabel =
    status.authMode === 'firebase' && status.appleSignInReady
      ? copy.envBadgeFirebase
      : copy.envBadgeLocal;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (!isChallengeGate) {
          onClose();
        }
      }}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.sheet}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerTitleWrap}>
              <View style={styles.headerIconBox}>
                <Ionicons
                  name="shield-checkmark"
                  size={18}
                  color={status.enabled ? THEME.success : THEME.accent}
                />
              </View>
              <Text style={styles.title} numberOfLines={1} adjustsFontSizeToFit>
                {isChallengeGate ? copy.challengeGateTitle : copy.title}
              </Text>
            </View>
            {!isChallengeGate ? (
              <TouchableOpacity
                style={styles.closeIconBtn}
                onPress={onClose}
                accessibilityLabel={copy.closeBtn}
              >
                <Ionicons name="close" size={20} color={THEME.textSecondary} />
              </TouchableOpacity>
            ) : null}
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Runtime & Milestone 2 Environment Badge */}
            <View style={styles.envBadge}>
              <Ionicons
                name="information-circle-outline"
                size={15}
                color={THEME.accent}
              />
              <Text style={styles.envBadgeText}>{envLabel}</Text>
            </View>

            <Text style={styles.subtitle}>
              {isChallengeGate ? copy.challengeGateSubtitle : copy.subtitle}
            </Text>

            {/* Per-Account Status Box */}
            <View style={styles.groupedBox}>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>{copy.accountLabel}</Text>
                <Text style={styles.infoValue} numberOfLines={1}>
                  {userEmail}
                </Text>
              </View>
              <View style={styles.divider} />
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>{copy.statusLabel}</Text>
                <View
                  style={[
                    styles.statusPill,
                    status.enabled ? styles.statusPillOn : styles.statusPillOff
                  ]}
                >
                  <Text
                    style={[
                      styles.statusPillText,
                      status.enabled
                        ? styles.statusPillTextOn
                        : styles.statusPillTextOff
                    ]}
                  >
                    {status.enabled
                      ? `${t.settings.securityStatusEnabled} (TOTP)`
                      : t.settings.securityStatusDisabled}
                  </Text>
                </View>
              </View>
              {status.enabled ? (
                <>
                  <View style={styles.divider} />
                  <View style={styles.infoRow}>
                    <Text style={styles.infoLabel}>
                      {copy.recoveryRemainingLabel}
                    </Text>
                    <Text style={styles.infoValue}>
                      {status.recoveryCodesRemaining}/8
                    </Text>
                  </View>
                </>
              ) : null}
            </View>

            {/* Error / Success Feedback */}
            {errorMsg ? (
              <View style={styles.errorBanner}>
                <Ionicons
                  name="alert-circle-outline"
                  size={16}
                  color={THEME.danger}
                />
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            ) : null}

            {successMsg ? (
              <View style={styles.successBanner}>
                <Ionicons
                  name="checkmark-circle-outline"
                  size={16}
                  color={THEME.success}
                />
                <Text style={styles.successText}>{successMsg}</Text>
              </View>
            ) : null}

            {/* STATE A: One-Time Recovery Codes Display Right After Enrollment */}
            {freshRecoveryCodes ? (
              <View style={styles.recoveryCard}>
                <Text style={styles.cardHeading}>{copy.recoveryTitle}</Text>
                <Text style={styles.warningText}>{copy.recoveryWarning}</Text>

                <View style={styles.codesGrid}>
                  {freshRecoveryCodes.map((code) => (
                    <View key={code} style={styles.codeChip}>
                      <Text style={styles.codeChipText}>{code}</Text>
                    </View>
                  ))}
                </View>

                <TouchableOpacity
                  style={styles.secondaryActionBtn}
                  onPress={() => void handleCopyAllRecoveryCodes()}
                >
                  <Ionicons
                    name={copiedCodes ? 'checkmark' : 'copy-outline'}
                    size={16}
                    color={THEME.accent}
                  />
                  <Text style={styles.secondaryActionText}>
                    {copiedCodes
                      ? copy.copiedAllCodesBtn
                      : copy.copyAllCodesBtn}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={() => setFreshRecoveryCodes(null)}
                >
                  <Text style={styles.primaryBtnText}>
                    {copy.savedCodesDoneBtn}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : isChallengeGate ? (
              /* STATE B: Mandatory Sign-In / Account-Switch 2FA Challenge Gate */
              <View style={styles.actionCard}>
                <TextInput
                  value={challengeCode}
                  onChangeText={setChallengeCode}
                  placeholder={copy.challengePlaceholder}
                  placeholderTextColor={THEME.textMuted}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  textContentType="oneTimeCode"
                  returnKeyType="done"
                  onSubmitEditing={() => {
                    if (!busy) {
                      void handleVerifyChallenge();
                    }
                  }}
                  style={styles.codeInput}
                />

                <TouchableOpacity
                  style={[styles.primaryBtn, busy && styles.btnDisabled]}
                  disabled={busy}
                  onPress={() => void handleVerifyChallenge()}
                >
                  {busy ? (
                    <ActivityIndicator color={THEME.white} />
                  ) : (
                    <>
                      <Ionicons
                        name="lock-open-outline"
                        size={18}
                        color={THEME.white}
                      />
                      <Text style={styles.primaryBtnText}>
                        {copy.unlockAccountBtn}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>

                {onSwitchAccount ? (
                  <TouchableOpacity
                    style={styles.cancelBtn}
                    onPress={onSwitchAccount}
                  >
                    <Text style={styles.cancelBtnText}>
                      {copy.switchAccountBtn}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : !status.enabled ? (
              /* STATE C: Disabled -> Real TOTP Enrollment Flow */
              setupData ? (
                <View style={styles.actionCard}>
                  <Text style={styles.cardHeading}>{copy.setupStepTitle}</Text>
                  <Text style={styles.hintText}>{copy.setupStepHint}</Text>

                  <View style={styles.secretBox}>
                    <Text style={styles.secretLabel}>
                      {copy.manualKeyLabel}
                    </Text>
                    <Text style={styles.secretValue} selectable>
                      {setupData.formattedManualKey}
                    </Text>
                  </View>

                  <View style={styles.copyBtnRow}>
                    <TouchableOpacity
                      style={styles.copyBtn}
                      onPress={() => void handleCopyManualKey()}
                    >
                      <Ionicons
                        name={copiedKey ? 'checkmark' : 'copy-outline'}
                        size={15}
                        color={THEME.accent}
                      />
                      <Text
                        style={styles.copyBtnText}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.85}
                      >
                        {copiedKey ? copy.copiedKeyBtn : copy.copyKeyBtn}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.copyBtn}
                      onPress={() => void handleCopyOtpAuthUri()}
                    >
                      <Ionicons
                        name={copiedUri ? 'checkmark' : 'link-outline'}
                        size={15}
                        color={THEME.accent}
                      />
                      <Text
                        style={styles.copyBtnText}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.85}
                      >
                        {copiedUri ? copy.copiedUriBtn : copy.copyUriBtn}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  <Text style={styles.cardHeading}>{copy.verifyStepTitle}</Text>
                  <TextInput
                    value={enrollCode}
                    onChangeText={setEnrollCode}
                    placeholder={copy.totpCodePlaceholder}
                    placeholderTextColor={THEME.textMuted}
                    keyboardType="number-pad"
                    maxLength={8}
                    style={styles.codeInput}
                  />

                  <TouchableOpacity
                    style={[styles.primaryBtn, busy && styles.btnDisabled]}
                    disabled={busy}
                    onPress={() => void handleVerifyEnroll()}
                  >
                    {busy ? (
                      <ActivityIndicator color={THEME.white} />
                    ) : (
                      <>
                        <Ionicons
                          name="shield-checkmark-outline"
                          size={18}
                          color={THEME.white}
                        />
                        <Text style={styles.primaryBtnText}>
                          {copy.verifyEnableBtn}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.cancelBtn}
                    disabled={busy}
                    onPress={() => void handleStartSetup()}
                  >
                    <Text style={styles.regenerateText}>
                      {copy.regenerateSetupBtn}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={styles.actionCard}>
                  <TouchableOpacity
                    style={[styles.primaryBtn, busy && styles.btnDisabled]}
                    disabled={busy}
                    onPress={() => void handleStartSetup()}
                  >
                    {busy ? (
                      <ActivityIndicator color={THEME.white} />
                    ) : (
                      <>
                        <Ionicons
                          name="key-outline"
                          size={18}
                          color={THEME.white}
                        />
                        <Text style={styles.primaryBtnText}>
                          {copy.startSetupBtn}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>
              )
            ) : (
              /* STATE D: Enabled -> Live 2FA Test + Secure Disable Flow */
              <>
                <View style={styles.actionCard}>
                  <Text style={styles.cardHeading}>
                    {copy.testSectionTitle}
                  </Text>
                  <Text style={styles.hintText}>{copy.testSectionHint}</Text>

                  <TextInput
                    value={challengeCode}
                    onChangeText={setChallengeCode}
                    placeholder={copy.challengePlaceholder}
                    placeholderTextColor={THEME.textMuted}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    style={styles.codeInput}
                  />

                  <TouchableOpacity
                    style={[styles.primaryBtn, busy && styles.btnDisabled]}
                    disabled={busy}
                    onPress={() => void handleVerifyChallenge()}
                  >
                    {busy ? (
                      <ActivityIndicator color={THEME.white} />
                    ) : (
                      <>
                        <Ionicons
                          name="checkmark-done-outline"
                          size={18}
                          color={THEME.white}
                        />
                        <Text style={styles.primaryBtnText}>
                          {copy.verifyChallengeBtn}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>

                <View style={styles.dangerCard}>
                  <Text style={styles.dangerHeading}>
                    {copy.disableSectionTitle}
                  </Text>
                  {!disableExpanded ? (
                    <TouchableOpacity
                      style={styles.dangerOutlineBtn}
                      onPress={() => setDisableExpanded(true)}
                    >
                      <Text style={styles.dangerOutlineText}>
                        {copy.disableOpenBtn}
                      </Text>
                    </TouchableOpacity>
                  ) : (
                    <>
                      <Text style={styles.hintText}>{copy.disableHint}</Text>
                      <TextInput
                        value={disableCode}
                        onChangeText={setDisableCode}
                        placeholder={copy.challengePlaceholder}
                        placeholderTextColor={THEME.textMuted}
                        autoCapitalize="characters"
                        autoCorrect={false}
                        style={styles.codeInput}
                      />
                      <View style={styles.copyBtnRow}>
                        <TouchableOpacity
                          style={styles.cancelOutlineBtn}
                          onPress={() => {
                            setDisableExpanded(false);
                            setDisableCode('');
                          }}
                        >
                          <Text style={styles.cancelBtnText}>
                            {copy.cancelDisableBtn}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            styles.dangerSolidBtn,
                            busy && styles.btnDisabled
                          ]}
                          disabled={busy}
                          onPress={() => void handleDisableTwoFactor()}
                        >
                          {busy ? (
                            <ActivityIndicator color={THEME.white} />
                          ) : (
                            <Text style={styles.dangerSolidText}>
                              {copy.disableConfirmBtn}
                            </Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    </>
                  )}
                </View>
              </>
            )}

            <View style={styles.noteBox}>
              <Ionicons
                name="logo-apple"
                size={15}
                color={THEME.textSecondary}
                style={styles.noteIcon}
              />
              <Text style={styles.noteText}>{copy.milestone2Note}</Text>
            </View>
          </ScrollView>

          {!isChallengeGate ? (
            <View style={styles.footer}>
              <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
                <Text style={styles.cancelBtnText}>{copy.closeBtn}</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: THEME.backdrop,
    justifyContent: 'flex-end'
  },
  sheet: {
    backgroundColor: THEME.groupedBg,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: THEME.border,
    maxHeight: '90%',
    paddingTop: 16,
    paddingBottom: 18
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: THEME.border
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    paddingRight: 8
  },
  headerIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: THEME.successSoft,
    alignItems: 'center',
    justifyContent: 'center'
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 17,
    fontWeight: '700',
    flex: 1
  },
  closeIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  scroll: {
    flexGrow: 0
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 16,
    gap: 12
  },
  envBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: THEME.primarySoft,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8
  },
  envBadgeText: {
    color: THEME.primaryText,
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 16,
    flex: 1
  },
  subtitle: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 19
  },
  groupedBox: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    overflow: 'hidden'
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 10
  },
  infoLabel: {
    color: THEME.textSecondary,
    fontSize: 13,
    fontWeight: '500'
  },
  infoValue: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right'
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999
  },
  statusPillOn: {
    backgroundColor: THEME.successSoft
  },
  statusPillOff: {
    backgroundColor: THEME.surfaceElevated
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700'
  },
  statusPillTextOn: {
    color: THEME.successText
  },
  statusPillTextOff: {
    color: THEME.textSecondary
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: THEME.border,
    marginLeft: 14
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: THEME.dangerSoft,
    borderWidth: 1,
    borderColor: THEME.dangerSoftBorder,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  errorText: {
    color: THEME.dangerText,
    fontSize: 12,
    lineHeight: 17,
    flex: 1
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: THEME.successSoft,
    borderWidth: 1,
    borderColor: THEME.successSoftBorder,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  successText: {
    color: THEME.successText,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
    flex: 1
  },
  actionCard: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 14,
    gap: 10
  },
  recoveryCard: {
    backgroundColor: THEME.successSoft,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.successSoftBorder,
    padding: 14,
    gap: 10
  },
  cardHeading: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '700'
  },
  hintText: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 18
  },
  warningText: {
    color: THEME.warningText,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '600'
  },
  secretBox: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 12,
    gap: 4
  },
  secretLabel: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase'
  },
  secretValue: {
    color: THEME.primary,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 1
  },
  copyBtnRow: {
    flexDirection: 'row',
    gap: 8
  },
  copyBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 8
  },
  copyBtnText: {
    color: THEME.primary,
    fontSize: 12,
    fontWeight: '600'
  },
  codesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8
  },
  codeChip: {
    width: '48%',
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: 'center'
  },
  codeChipText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 1
  },
  secondaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.primary,
    borderRadius: 12,
    paddingVertical: 11
  },
  secondaryActionText: {
    color: THEME.primary,
    fontSize: 13,
    fontWeight: '700'
  },
  codeInput: {
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 1.5
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.primary,
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 14
  },
  primaryBtnText: {
    color: THEME.white,
    fontSize: 14,
    fontWeight: '700'
  },
  btnDisabled: {
    opacity: 0.55
  },
  regenerateText: {
    color: THEME.primary,
    fontSize: 12,
    fontWeight: '600'
  },
  dangerCard: {
    backgroundColor: THEME.dangerSoft,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.dangerSoftBorder,
    padding: 14,
    gap: 10
  },
  dangerHeading: {
    color: THEME.dangerText,
    fontSize: 13,
    fontWeight: '700'
  },
  dangerOutlineBtn: {
    borderWidth: 1,
    borderColor: THEME.dangerBorderStrong,
    backgroundColor: THEME.surface,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center'
  },
  dangerOutlineText: {
    color: THEME.danger,
    fontSize: 13,
    fontWeight: '700'
  },
  cancelOutlineBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: THEME.border,
    backgroundColor: THEME.surface,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center'
  },
  dangerSolidBtn: {
    flex: 1,
    backgroundColor: THEME.danger,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center'
  },
  dangerSolidText: {
    color: THEME.white,
    fontSize: 13,
    fontWeight: '700'
  },
  noteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 12,
    padding: 11
  },
  noteIcon: {
    marginTop: 1
  },
  noteText: {
    color: THEME.textSecondary,
    fontSize: 11,
    lineHeight: 17,
    flex: 1
  },
  footer: {
    paddingHorizontal: 18,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: THEME.border
  },
  cancelBtn: {
    paddingVertical: 8,
    alignItems: 'center'
  },
  cancelBtnText: {
    color: THEME.textSecondary,
    fontSize: 14,
    fontWeight: '600'
  }
});
