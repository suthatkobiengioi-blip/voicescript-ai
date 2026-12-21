import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Keyboard,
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
import {
  getRecordingPermissionsAsync,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder
} from 'expo-audio';
import * as ImagePicker from 'expo-image-picker';
import { MicPermissionModal } from '../components/MicPermissionModal';
import { QuotaBanner } from '../components/QuotaBanner';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { ApiClientError, VoiceScriptApiClient } from '../services/apiClient';
import {
  advanceProcessingProgress,
  computeUploadProgressPercent,
  UPLOAD_PROGRESS_START
} from '../services/progressHelpers';
import {
  formatSeconds,
  getAccountAvatarInitial,
  getAccountHeaderLabel,
  getPlanBadgeLabel,
  shouldAutoStopRecording,
  shouldShowHomeQuotaBanner
} from '../services/quotaHelpers';
import { WRITING_STYLE_OPTIONS } from '../services/writingStyleHelpers';
import {
  ContentInputType,
  GeneratedScriptItem,
  OutputLanguage,
  QuotaSnapshot,
  UiLanguage,
  UserAccount,
  WritingStyle
} from '../types/models';

const MAX_TEXT_CHARS = 8000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const PROGRESS_TICK_MS = 180;
const COMPLETE_FLASH_MS = 220;

interface SelectedImageAsset {
  uri: string;
  mimeType?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
}

interface HomeScreenProps {
  api: VoiceScriptApiClient;
  user: UserAccount;
  quota: QuotaSnapshot;
  uiLang: UiLanguage;
  writingStyle: WritingStyle;
  onChangeWritingStyle: (style: WritingStyle) => void;
  onResultReady: (script: GeneratedScriptItem, updatedQuota: QuotaSnapshot) => void;
  onOpenUpgrade: () => void;
  onOpenSettings: () => void;
}

export function HomeScreen({
  api,
  user,
  quota,
  uiLang,
  writingStyle,
  onChangeWritingStyle,
  onResultReady,
  onOpenUpgrade,
  onOpenSettings
}: HomeScreenProps) {
  const t = getStrings(uiLang);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const [inputMode, setInputMode] = useState<ContentInputType>('audio');
  const [outputLanguage, setOutputLanguage] = useState<OutputLanguage>('vi');
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingProgress, setProcessingProgress] = useState(0);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [rateLimitCountdown, setRateLimitCountdown] = useState(0);
  const [micModalVisible, setMicModalVisible] = useState(false);
  const [micDeniedPermanently, setMicDeniedPermanently] = useState(false);

  const [rawText, setRawText] = useState('');
  const [selectedImage, setSelectedImage] = useState<SelectedImageAsset | null>(
    null
  );

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const progressRef = useRef(0);
  const progressTicksRef = useRef(0);
  const elapsedRef = useRef(0);
  const stoppingRef = useRef(false);

  useEffect(() => {
    if (rateLimitCountdown <= 0) return;
    const id = setInterval(() => {
      setRateLimitCountdown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [rateLimitCountdown]);

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const clearProgressTimer = useCallback(() => {
    if (progressTimerRef.current) {
      clearInterval(progressTimerRef.current);
      progressTimerRef.current = null;
    }
  }, []);

  const startProcessingProgress = useCallback(() => {
    clearProgressTimer();
    progressTicksRef.current = 0;
    progressRef.current = UPLOAD_PROGRESS_START;
    setProcessingProgress(UPLOAD_PROGRESS_START);

    progressTimerRef.current = setInterval(() => {
      progressTicksRef.current += 1;
      const next = advanceProcessingProgress(
        progressRef.current,
        progressTicksRef.current
      );
      if (next !== progressRef.current) {
        progressRef.current = next;
        setProcessingProgress(next);
      }
    }, PROGRESS_TICK_MS);
  }, [clearProgressTimer]);

  const handleUploadProgress = useCallback((loaded: number, total: number) => {
    const mapped = computeUploadProgressPercent(loaded, total);
    if (mapped > progressRef.current) {
      progressRef.current = mapped;
      setProcessingProgress(mapped);
    }
  }, []);

  const completeProcessingProgress = useCallback(async () => {
    clearProgressTimer();
    progressRef.current = 100;
    setProcessingProgress(100);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, COMPLETE_FLASH_MS);
    });
  }, [clearProgressTimer]);

  const resetProcessingProgress = useCallback(() => {
    clearProgressTimer();
    progressRef.current = 0;
    setProcessingProgress(0);
  }, [clearProgressTimer]);

  const handleApiError = useCallback(
    (err: unknown, fallbackVi: string, fallbackEn: string) => {
      if (err instanceof ApiClientError) {
        const localized =
          uiLang === 'en' && err.info.messageEn
            ? err.info.messageEn
            : err.info.message;
        setErrorBanner(localized);

        if (err.info.code === 'QUOTA_EXCEEDED' && quota.plan === 'free') {
          onOpenUpgrade();
        } else if (
          err.info.code === 'RATE_LIMITED' &&
          err.info.retryAfterSeconds
        ) {
          setRateLimitCountdown(err.info.retryAfterSeconds);
        }
        return;
      }

      const detail =
        err instanceof Error && err.message ? ` (${err.message})` : '';
      console.warn('[VoiceScript AI] request error:', err);
      setErrorBanner(
        uiLang === 'vi' ? `${fallbackVi}${detail}.` : `${fallbackEn}${detail}.`
      );
    },
    [onOpenUpgrade, quota.plan, uiLang]
  );

  const checkPreSubmitGuards = useCallback((): boolean => {
    if (isProcessing) return false;

    if (quota.isExhausted) {
      if (quota.plan === 'free') {
        onOpenUpgrade();
      } else {
        setErrorBanner(quota.fairUsePolicyNote[uiLang]);
      }
      return false;
    }

    if (rateLimitCountdown > 0) {
      setErrorBanner(t.home.rateLimitNotice(rateLimitCountdown));
      return false;
    }

    return true;
  }, [
    isProcessing,
    onOpenUpgrade,
    quota.fairUsePolicyNote,
    quota.isExhausted,
    quota.plan,
    rateLimitCountdown,
    t.home,
    uiLang
  ]);

  const stopAndProcess = useCallback(async () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    stopTimer();
    setIsRecording(false);
    setIsProcessing(true);
    setErrorBanner(null);
    startProcessingProgress();

    try {
      await recorder.stop();
      const recordedUri = recorder.uri || recorder.getStatus()?.url || null;
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true
      }).catch(() => undefined);

      if (!recordedUri) {
        throw new Error('Missing recording file URI');
      }

      const recordedSeconds = Math.max(1, elapsedRef.current);

      const response = await api.processVoiceRecording({
        audioUri: recordedUri,
        durationSeconds: recordedSeconds,
        outputLanguage,
        writingStyle,
        onUploadProgress: handleUploadProgress
      });

      await completeProcessingProgress();
      setElapsedSeconds(0);
      elapsedRef.current = 0;
      onResultReady(response.script, response.quota);
    } catch (err: unknown) {
      resetProcessingProgress();
      handleApiError(
        err,
        'Không thể hoàn tất ghi âm hoặc kết nối máy chủ AI. Vui lòng thử lại',
        'Could not finish recording or reach AI server. Please try again'
      );
    } finally {
      resetProcessingProgress();
      setIsProcessing(false);
      stoppingRef.current = false;
    }
  }, [
    api,
    completeProcessingProgress,
    handleApiError,
    handleUploadProgress,
    onResultReady,
    outputLanguage,
    recorder,
    resetProcessingProgress,
    startProcessingProgress,
    stopTimer,
    writingStyle
  ]);

  const beginRecording = useCallback(async () => {
    setErrorBanner(null);
    try {
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true
      });
      await recorder.prepareToRecordAsync();
      recorder.record();

      elapsedRef.current = 0;
      setElapsedSeconds(0);
      setIsRecording(true);

      stopTimer();
      timerRef.current = setInterval(() => {
        elapsedRef.current += 1;
        setElapsedSeconds(elapsedRef.current);

        if (shouldAutoStopRecording(elapsedRef.current, quota.maxDurationSeconds)) {
          void stopAndProcess();
        }
      }, 1000);
    } catch (err: unknown) {
      const detail =
        err instanceof Error && err.message ? ` (${err.message})` : '';
      console.warn('[VoiceScript AI] beginRecording error:', err);
      setIsRecording(false);
      setErrorBanner(
        uiLang === 'vi'
          ? `Không thể khởi động Micro${detail}. Vui lòng thử lại.`
          : `Could not start microphone recording${detail}. Please try again.`
      );
    }
  }, [quota.maxDurationSeconds, recorder, stopAndProcess, stopTimer, uiLang]);

  useEffect(() => {
    return () => {
      stopTimer();
      clearProgressTimer();
    };
  }, [clearProgressTimer, stopTimer]);

  const handleSwitchMode = (mode: ContentInputType) => {
    if (isRecording || isProcessing || mode === inputMode) return;
    Keyboard.dismiss();
    setErrorBanner(null);
    setInputMode(mode);
  };

  const handlePressRecordButton = async () => {
    if (isProcessing) return;

    if (isRecording) {
      await stopAndProcess();
      return;
    }

    if (!checkPreSubmitGuards()) return;

    const currentPerm = await getRecordingPermissionsAsync();
    if (currentPerm.granted) {
      await beginRecording();
      return;
    }

    setMicDeniedPermanently(!currentPerm.canAskAgain);
    setMicModalVisible(true);
  };

  const handleAllowMicrophone = async () => {
    setMicModalVisible(false);
    const result = await requestRecordingPermissionsAsync();
    if (result.granted) {
      await beginRecording();
    } else if (!result.canAskAgain) {
      setMicDeniedPermanently(true);
      setMicModalVisible(true);
    }
  };

  const handleSubmitText = async () => {
    Keyboard.dismiss();
    if (!checkPreSubmitGuards()) return;

    const trimmed = rawText.trim();
    if (trimmed.length < 3) {
      setErrorBanner(t.home.textTooShort);
      return;
    }

    setIsProcessing(true);
    setErrorBanner(null);
    startProcessingProgress();

    try {
      const response = await api.processTextContent({
        text: trimmed,
        outputLanguage,
        writingStyle
      });
      await completeProcessingProgress();
      setRawText('');
      onResultReady(response.script, response.quota);
    } catch (err: unknown) {
      resetProcessingProgress();
      handleApiError(
        err,
        'Không thể xử lý văn bản hoặc kết nối máy chủ AI. Vui lòng thử lại',
        'Could not process text or reach AI server. Please try again'
      );
    } finally {
      resetProcessingProgress();
      setIsProcessing(false);
    }
  };

  const showPermissionAlert = (title: string, body: string) => {
    Alert.alert(title, body, [
      { text: t.home.cancelBtn, style: 'cancel' },
      {
        text: t.home.openSettingsBtn,
        onPress: () => {
          void Linking.openSettings();
        }
      }
    ]);
  };

  const applyPickedImageResult = (result: ImagePicker.ImagePickerResult) => {
    if (result.canceled || !result.assets || result.assets.length === 0) {
      return;
    }
    const asset = result.assets[0];
    if (asset.fileSize && asset.fileSize > MAX_IMAGE_BYTES) {
      setErrorBanner(t.home.imageTooLarge);
      return;
    }
    setErrorBanner(null);
    setSelectedImage({
      uri: asset.uri,
      mimeType: asset.mimeType,
      fileName: asset.fileName,
      fileSize: asset.fileSize
    });
  };

  const handlePickImageFromLibrary = async () => {
    if (isProcessing) return;
    setErrorBanner(null);

    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showPermissionAlert(
          t.home.photoPermissionTitle,
          t.home.photoPermissionBody
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.8
      });
      applyPickedImageResult(result);
    } catch (err: unknown) {
      handleApiError(
        err,
        'Không thể mở thư viện ảnh',
        'Could not open Photo Library'
      );
    }
  };

  const handleTakePhoto = async () => {
    if (isProcessing) return;
    setErrorBanner(null);

    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        showPermissionAlert(
          t.home.cameraPermissionTitle,
          t.home.cameraPermissionBody
        );
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.8
      });
      applyPickedImageResult(result);
    } catch (err: unknown) {
      handleApiError(
        err,
        'Không thể mở Camera',
        'Could not launch Camera'
      );
    }
  };

  const handleSubmitImage = async () => {
    if (!checkPreSubmitGuards()) return;

    if (!selectedImage) {
      setErrorBanner(t.home.imageRequired);
      return;
    }

    setIsProcessing(true);
    setErrorBanner(null);
    startProcessingProgress();

    try {
      const response = await api.processImageContent({
        imageUri: selectedImage.uri,
        mimeType: selectedImage.mimeType,
        fileName: selectedImage.fileName,
        outputLanguage,
        writingStyle,
        onUploadProgress: handleUploadProgress
      });
      await completeProcessingProgress();
      setSelectedImage(null);
      onResultReady(response.script, response.quota);
    } catch (err: unknown) {
      resetProcessingProgress();
      handleApiError(
        err,
        'Không thể đọc chữ trong ảnh hoặc kết nối máy chủ AI. Vui lòng thử lại',
        'Could not process image OCR or reach AI server. Please try again'
      );
    } finally {
      resetProcessingProgress();
      setIsProcessing(false);
    }
  };

  const maxMinutes = Math.round(quota.maxDurationSeconds / 60);
  const processingSubtitle =
    inputMode === 'text'
      ? t.home.processingTextSubtitle
      : inputMode === 'image'
        ? t.home.processingImageSubtitle
        : t.home.processingSubtitle;

  const isFreeExhausted = quota.isExhausted && quota.plan === 'free';
  const avatarInitial = getAccountAvatarInitial(user);
  const accountLabel = getAccountHeaderLabel(user);
  const planBadge = getPlanBadgeLabel(quota);

  const renderInlineProgressCard = () => (
    <View style={styles.inlineProgressBox}>
      <View style={styles.inlineCircleOuter}>
        <View style={styles.inlineCircleInner}>
          <Text style={styles.inlineProgressNumber} numberOfLines={1}>
            {processingProgress}%
          </Text>
        </View>
      </View>
      <Text style={styles.processingTitle}>{t.home.processingTitle}</Text>
      <Text style={styles.processingSubtitle}>{processingSubtitle}</Text>
      <View style={styles.progressTrack}>
        <View
          style={[
            styles.progressFill,
            { width: `${Math.min(100, Math.max(0, processingProgress))}%` }
          ]}
        />
      </View>
    </View>
  );

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Compact 1-line Account Header (~40px) */}
        <View style={styles.accountHeaderRow}>
          <TouchableOpacity
            style={styles.accountProfileBtn}
            onPress={onOpenSettings}
            activeOpacity={0.75}
            disabled={isRecording || isProcessing}
            accessibilityRole="button"
            accessibilityLabel={`${accountLabel} — ${t.tabs.settings}`}
          >
            <View style={styles.accountAvatar}>
              <Text style={styles.accountAvatarText}>{avatarInitial}</Text>
            </View>
            <Text
              style={styles.accountLabel}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {accountLabel}
            </Text>
          </TouchableOpacity>

          {planBadge === 'FREE' ? (
            <TouchableOpacity
              style={[styles.planBadgePill, styles.planBadgeFree]}
              onPress={onOpenUpgrade}
              activeOpacity={0.8}
              hitSlop={6}
              disabled={isRecording || isProcessing}
              accessibilityRole="button"
              accessibilityLabel={`${planBadge} — ${t.home.upgradeNow}`}
            >
              <Ionicons name="sparkles" size={11} color={THEME.accent} />
              <Text style={styles.planBadgeFreeText}>{planBadge}</Text>
            </TouchableOpacity>
          ) : (
            <View
              style={[
                styles.planBadgePill,
                planBadge === 'UNLIMITED'
                  ? styles.planBadgeUnlimited
                  : styles.planBadgePro
              ]}
            >
              <Text
                style={
                  planBadge === 'UNLIMITED'
                    ? styles.planBadgeUnlimitedText
                    : styles.planBadgeProText
                }
              >
                {planBadge}
              </Text>
            </View>
          )}
        </View>

        {shouldShowHomeQuotaBanner(quota) ? (
          <QuotaBanner
            quota={quota}
            uiLang={uiLang}
            onPressUpgrade={onOpenUpgrade}
          />
        ) : null}

        {/* 3-mode input switcher: Record | Text | Image */}
        <View style={styles.modeBar}>
          {(
            [
              {
                key: 'audio' as ContentInputType,
                label: t.home.modeAudio,
                icon: 'mic-outline' as const
              },
              {
                key: 'text' as ContentInputType,
                label: t.home.modeText,
                icon: 'document-text-outline' as const
              },
              {
                key: 'image' as ContentInputType,
                label: t.home.modeImage,
                icon: 'image-outline' as const
              }
            ] as const
          ).map((tab) => {
            const active = inputMode === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                style={[styles.modeTab, active && styles.modeTabActive]}
                onPress={() => handleSwitchMode(tab.key)}
                disabled={isRecording || isProcessing}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Ionicons
                  name={tab.icon}
                  size={16}
                  color={active ? THEME.white : THEME.textSecondary}
                />
                <Text
                  style={[
                    styles.modeTabText,
                    active && styles.modeTabTextActive
                  ]}
                  numberOfLines={1}
                >
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.langCard}>
          <Text style={styles.langLabel}>{t.home.outputLanguageLabel}</Text>
          <View style={styles.langPills}>
            <TouchableOpacity
              style={[
                styles.langPill,
                outputLanguage === 'vi' && styles.langPillActive
              ]}
              onPress={() => setOutputLanguage('vi')}
              disabled={isRecording || isProcessing}
            >
              <Text
                style={[
                  styles.langPillText,
                  outputLanguage === 'vi' && styles.langPillTextActive
                ]}
              >
                🇻🇳 {t.home.viLabel}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.langPill,
                outputLanguage === 'en' && styles.langPillActive
              ]}
              onPress={() => setOutputLanguage('en')}
              disabled={isRecording || isProcessing}
            >
              <Text
                style={[
                  styles.langPillText,
                  outputLanguage === 'en' && styles.langPillTextActive
                ]}
              >
                🇦🇺 {t.home.enLabel}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Horizontal scrollable Writing Style chip selector */}
        <View style={styles.styleCard}>
          <Text style={styles.langLabel}>{t.writingStyles.label}</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.styleChipsRow}
          >
            {WRITING_STYLE_OPTIONS.map((opt) => {
              const active = writingStyle === opt.key;
              const label = t.writingStyles.options[opt.key];
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={[styles.styleChip, active && styles.styleChipActive]}
                  onPress={() => onChangeWritingStyle(opt.key)}
                  disabled={isRecording || isProcessing}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={label}
                >
                  <Ionicons
                    name={opt.icon}
                    size={14}
                    color={active ? THEME.white : THEME.accent}
                  />
                  <Text
                    style={[
                      styles.styleChipText,
                      active && styles.styleChipTextActive
                    ]}
                    numberOfLines={1}
                  >
                    {label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {inputMode === 'audio' ? (
          <View style={styles.centerStage}>
            <Text style={styles.timerText}>
              {formatSeconds(elapsedSeconds)}{' '}
              <Text style={styles.timerMax}>
                / {formatSeconds(quota.maxDurationSeconds)}
              </Text>
            </Text>
            <Text style={styles.durationHint}>
              {t.home.maxDurationHint(maxMinutes)}
            </Text>

            <View
              style={[
                styles.outerRing,
                isRecording && styles.outerRingActive,
                isProcessing && styles.outerRingProcessing,
                quota.isExhausted && !isProcessing && styles.outerRingDisabled
              ]}
            >
              <TouchableOpacity
                style={[
                  styles.recordButton,
                  isRecording && styles.recordButtonActive,
                  (isProcessing || rateLimitCountdown > 0) &&
                    styles.recordButtonMuted
                ]}
                onPress={handlePressRecordButton}
                disabled={isProcessing}
                accessibilityRole="button"
                accessibilityLabel={
                  isProcessing
                    ? `${t.home.processingTitle} ${processingProgress}%`
                    : isRecording
                      ? t.home.tapToStop
                      : t.home.tapToRecord
                }
              >
                {isProcessing ? (
                  <Text style={styles.circleProgressText} numberOfLines={1}>
                    {processingProgress}%
                  </Text>
                ) : (
                  <Ionicons
                    name={isRecording ? 'stop' : 'mic'}
                    size={58}
                    color={THEME.white}
                  />
                )}
              </TouchableOpacity>
            </View>

            {isProcessing ? (
              <View style={styles.processingBox}>
                <Text style={styles.processingTitle}>
                  {t.home.processingTitle}
                </Text>
                <Text style={styles.processingSubtitle}>
                  {processingSubtitle}
                </Text>
                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.min(100, Math.max(0, processingProgress))}%`
                      }
                    ]}
                  />
                </View>
              </View>
            ) : (
              <Text style={styles.promptLabel}>
                {isFreeExhausted
                  ? t.home.quotaExhaustedCta
                  : isRecording
                    ? t.home.tapToStop
                    : t.home.tapToRecord}
              </Text>
            )}
          </View>
        ) : null}

        {inputMode === 'text' ? (
          <View style={styles.inputCard}>
            <View style={styles.inputHeaderRow}>
              <Text style={styles.inputCardTitle}>
                {t.home.textInputLabel}
              </Text>
              <Text style={styles.charCounter}>
                {rawText.trim().length} / {MAX_TEXT_CHARS}
              </Text>
            </View>

            <TextInput
              style={styles.textArea}
              value={rawText}
              onChangeText={(val) => {
                setRawText(val);
                if (errorBanner) setErrorBanner(null);
              }}
              placeholder={t.home.textInputPlaceholder}
              placeholderTextColor={THEME.textMuted}
              multiline
              maxLength={MAX_TEXT_CHARS}
              textAlignVertical="top"
              editable={!isProcessing}
            />

            {isProcessing ? (
              renderInlineProgressCard()
            ) : (
              <TouchableOpacity
                style={[
                  styles.primaryActionBtn,
                  rateLimitCountdown > 0 && styles.primaryActionBtnDisabled
                ]}
                onPress={handleSubmitText}
                disabled={isProcessing}
                accessibilityRole="button"
              >
                <Ionicons name="sparkles" size={18} color={THEME.white} />
                <Text style={styles.primaryActionText}>
                  {isFreeExhausted
                    ? t.home.quotaExhaustedCta
                    : t.home.generateBtn}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        ) : null}

        {inputMode === 'image' ? (
          <View style={styles.inputCard}>
            <Text style={styles.inputCardTitle}>{t.home.imageCardTitle}</Text>
            <Text style={styles.inputCardHint}>{t.home.imageCardHint}</Text>

            <View style={styles.imagePickerRow}>
              <TouchableOpacity
                style={styles.secondaryActionBtn}
                onPress={handlePickImageFromLibrary}
                disabled={isProcessing}
                accessibilityRole="button"
              >
                <Ionicons
                  name="images-outline"
                  size={18}
                  color={THEME.accent}
                />
                <Text style={styles.secondaryActionText} numberOfLines={1}>
                  {t.home.pickImageBtn}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.secondaryActionBtn}
                onPress={handleTakePhoto}
                disabled={isProcessing}
                accessibilityRole="button"
              >
                <Ionicons
                  name="camera-outline"
                  size={18}
                  color={THEME.accent}
                />
                <Text style={styles.secondaryActionText} numberOfLines={1}>
                  {t.home.takePhotoBtn}
                </Text>
              </TouchableOpacity>
            </View>

            {selectedImage ? (
              <View style={styles.previewContainer}>
                <Image
                  source={{ uri: selectedImage.uri }}
                  style={styles.previewImage}
                  resizeMode="contain"
                />
                <TouchableOpacity
                  style={styles.clearImageBtn}
                  onPress={() => setSelectedImage(null)}
                  disabled={isProcessing}
                >
                  <Ionicons
                    name="close-circle-outline"
                    size={16}
                    color={THEME.textSecondary}
                  />
                  <Text style={styles.clearImageText}>
                    {t.home.clearImageBtn}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {isProcessing ? (
              renderInlineProgressCard()
            ) : (
              <TouchableOpacity
                style={[
                  styles.primaryActionBtn,
                  !selectedImage &&
                    !isFreeExhausted &&
                    styles.primaryActionBtnMuted,
                  rateLimitCountdown > 0 && styles.primaryActionBtnDisabled
                ]}
                onPress={handleSubmitImage}
                disabled={isProcessing}
                accessibilityRole="button"
              >
                <Ionicons name="scan-outline" size={18} color={THEME.white} />
                <Text style={styles.primaryActionText}>
                  {isFreeExhausted
                    ? t.home.quotaExhaustedCta
                    : t.home.generateFromImageBtn}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        ) : null}

        {rateLimitCountdown > 0 && (
          <View style={styles.rateLimitBox}>
            <Ionicons name="time-outline" size={16} color={THEME.warning} />
            <Text style={styles.rateLimitText}>
              {t.home.rateLimitNotice(rateLimitCountdown)}
            </Text>
          </View>
        )}

        {errorBanner && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorBanner}</Text>
          </View>
        )}

        <MicPermissionModal
          visible={micModalVisible}
          deniedPermanently={micDeniedPermanently}
          uiLang={uiLang}
          onAllow={handleAllowMicrophone}
          onClose={() => setMicModalVisible(false)}
        />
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
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 20,
    gap: 11
  },
  accountHeaderRow: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 2
  },
  accountProfileBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9
  },
  accountAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(99, 102, 241, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(129, 140, 248, 0.55)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  accountAvatarText: {
    color: '#E0E7FF',
    fontSize: 13,
    fontWeight: '800'
  },
  accountLabel: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1
  },
  planBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1
  },
  planBadgeFree: {
    backgroundColor: 'rgba(99, 102, 241, 0.16)',
    borderColor: 'rgba(129, 140, 248, 0.55)'
  },
  planBadgeFreeText: {
    color: THEME.accent,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4
  },
  planBadgePro: {
    backgroundColor: THEME.primary,
    borderColor: THEME.primary
  },
  planBadgeProText: {
    color: THEME.white,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4
  },
  planBadgeUnlimited: {
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderColor: 'rgba(16, 185, 129, 0.48)'
  },
  planBadgeUnlimitedText: {
    color: '#6EE7B7',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4
  },
  modeBar: {
    flexDirection: 'row',
    backgroundColor: THEME.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 4,
    gap: 4
  },
  modeTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 10
  },
  modeTabActive: {
    backgroundColor: THEME.primary
  },
  modeTabText: {
    color: THEME.textSecondary,
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1
  },
  modeTabTextActive: {
    color: THEME.white
  },
  langCard: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 11,
    gap: 7
  },
  langLabel: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600'
  },
  langPills: {
    flexDirection: 'row',
    gap: 10
  },
  langPill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    alignItems: 'center'
  },
  langPillActive: {
    backgroundColor: 'rgba(99, 102, 241, 0.25)',
    borderColor: THEME.primary
  },
  langPillText: {
    color: THEME.textSecondary,
    fontSize: 14,
    fontWeight: '600'
  },
  langPillTextActive: {
    color: THEME.textPrimary
  },
  styleCard: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 7
  },
  styleChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 6
  },
  styleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border
  },
  styleChipActive: {
    backgroundColor: THEME.primary,
    borderColor: THEME.primary
  },
  styleChipText: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '700'
  },
  styleChipTextActive: {
    color: THEME.white
  },
  centerStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 4
  },
  timerText: {
    color: THEME.textPrimary,
    fontSize: 36,
    fontWeight: '800',
    fontVariant: ['tabular-nums']
  },
  timerMax: {
    color: THEME.textMuted,
    fontSize: 19,
    fontWeight: '600'
  },
  durationHint: {
    color: THEME.textSecondary,
    fontSize: 13
  },
  outerRing: {
    width: 164,
    height: 164,
    borderRadius: 82,
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderWidth: 2,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 4
  },
  outerRingActive: {
    backgroundColor: 'rgba(220, 38, 38, 0.28)',
    borderColor: THEME.recordIdle
  },
  outerRingProcessing: {
    backgroundColor: 'rgba(99, 102, 241, 0.18)',
    borderColor: THEME.primary
  },
  outerRingDisabled: {
    backgroundColor: 'rgba(100, 116, 139, 0.14)',
    borderColor: THEME.border
  },
  recordButton: {
    width: 132,
    height: 132,
    borderRadius: 66,
    backgroundColor: THEME.recordIdle,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 8
  },
  recordButtonActive: {
    backgroundColor: THEME.recordActive,
    borderRadius: 34
  },
  recordButtonMuted: {
    backgroundColor: THEME.primary
  },
  circleProgressText: {
    color: THEME.white,
    fontSize: 34,
    fontWeight: '800',
    fontVariant: ['tabular-nums']
  },
  promptLabel: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center'
  },
  inputCard: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 14,
    gap: 12
  },
  inputHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8
  },
  inputCardTitle: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1
  },
  inputCardHint: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 18
  },
  charCounter: {
    color: THEME.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums']
  },
  textArea: {
    minHeight: 150,
    maxHeight: 240,
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 12,
    color: THEME.textPrimary,
    fontSize: 15,
    lineHeight: 22
  },
  imagePickerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10
  },
  secondaryActionBtn: {
    flex: 1,
    minWidth: 132,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 10
  },
  secondaryActionText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1
  },
  previewContainer: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 10,
    gap: 8,
    alignItems: 'center'
  },
  previewImage: {
    width: '100%',
    height: 190,
    borderRadius: 8
  },
  clearImageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 10
  },
  clearImageText: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600'
  },
  primaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.primary,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 16
  },
  primaryActionBtnMuted: {
    opacity: 0.65
  },
  primaryActionBtnDisabled: {
    opacity: 0.7
  },
  primaryActionText: {
    color: THEME.white,
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center'
  },
  processingBox: {
    alignItems: 'center',
    gap: 6,
    width: '100%'
  },
  inlineProgressBox: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(99, 102, 241, 0.35)',
    paddingVertical: 16,
    paddingHorizontal: 14,
    gap: 8
  },
  inlineCircleOuter: {
    width: 92,
    height: 92,
    borderRadius: 46,
    backgroundColor: 'rgba(99, 102, 241, 0.18)',
    borderWidth: 2,
    borderColor: THEME.primary,
    alignItems: 'center',
    justifyContent: 'center'
  },
  inlineCircleInner: {
    width: 74,
    height: 74,
    borderRadius: 37,
    backgroundColor: THEME.primary,
    alignItems: 'center',
    justifyContent: 'center'
  },
  inlineProgressNumber: {
    color: THEME.white,
    fontSize: 22,
    fontWeight: '800',
    fontVariant: ['tabular-nums']
  },
  progressTrack: {
    width: '100%',
    maxWidth: 220,
    height: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(148, 163, 184, 0.22)',
    overflow: 'hidden',
    marginTop: 2
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: THEME.accent
  },
  processingTitle: {
    color: THEME.accent,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center'
  },
  processingSubtitle: {
    color: THEME.textSecondary,
    fontSize: 12,
    textAlign: 'center'
  },
  rateLimitBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderWidth: 1,
    borderColor: THEME.warning,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  rateLimitText: {
    color: '#FDE68A',
    fontSize: 12,
    flexShrink: 1
  },
  errorBox: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderWidth: 1,
    borderColor: THEME.danger,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    width: '100%'
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 13,
    textAlign: 'center'
  }
});
