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
  formatCreditCostTag,
  getInputModeCreditCost,
  hasEnoughCreditsForMode,
  isCreditExhaustedError,
  resolveCreditSnapshot
} from '../services/creditHelpers';
import {
  advanceProcessingProgress,
  computeUploadProgressPercent,
  UPLOAD_PROGRESS_START
} from '../services/progressHelpers';
import {
  formatSeconds,
  shouldAutoStopRecording,
  shouldShowHomeQuotaBanner
} from '../services/quotaHelpers';
import { saveSourceVideoForScript } from '../services/sourceVideoStore';
import {
  formatVideoFileSize,
  normalizeVideoDurationSeconds,
  resolveVideoDisplayName,
  validateSelectedVideo
} from '../services/videoUploadHelpers';
import { WRITING_STYLE_OPTIONS } from '../services/writingStyleHelpers';
import {
  ContentInputType,
  CreditSnapshot,
  GeneratedScriptItem,
  OutputLanguage,
  QuotaSnapshot,
  UiLanguage,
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

interface SelectedVideoAsset {
  uri: string;
  mimeType?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  durationSeconds: number;
}

interface HomeScreenProps {
  api: VoiceScriptApiClient;
  quota: QuotaSnapshot;
  credits?: CreditSnapshot | null;
  uiLang: UiLanguage;
  writingStyle: WritingStyle;
  onChangeWritingStyle: (style: WritingStyle) => void;
  onResultReady: (
    script: GeneratedScriptItem,
    updatedQuota: QuotaSnapshot,
    updatedCredits?: CreditSnapshot
  ) => void;
  onOpenUpgrade: () => void;
}

export function HomeScreen({
  api,
  quota,
  credits,
  uiLang,
  writingStyle,
  onChangeWritingStyle,
  onResultReady,
  onOpenUpgrade
}: HomeScreenProps) {
  const t = getStrings(uiLang);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const wallet = resolveCreditSnapshot(credits, quota);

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
  const [selectedVideo, setSelectedVideo] = useState<SelectedVideoAsset | null>(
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

        if (isCreditExhaustedError(err.info.code) && quota.plan === 'free') {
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
      console.warn('[Toorex] request error:', err);
      setErrorBanner(
        uiLang === 'vi' ? `${fallbackVi}${detail}.` : `${fallbackEn}${detail}.`
      );
    },
    [onOpenUpgrade, quota.plan, uiLang]
  );

  const checkPreSubmitGuards = useCallback((): boolean => {
    if (isProcessing) return false;

    if (!hasEnoughCreditsForMode(inputMode, wallet)) {
      const needed = getInputModeCreditCost(inputMode, wallet);
      setErrorBanner(
        t.home.insufficientCreditsNotice(needed, wallet.balance)
      );
      if (quota.plan === 'free') {
        onOpenUpgrade();
      }
      return false;
    }

    if (rateLimitCountdown > 0) {
      setErrorBanner(t.home.rateLimitNotice(rateLimitCountdown));
      return false;
    }

    return true;
  }, [
    inputMode,
    isProcessing,
    onOpenUpgrade,
    quota.plan,
    rateLimitCountdown,
    t.home,
    wallet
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
      onResultReady(response.script, response.quota, response.credits);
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
      onResultReady(response.script, response.quota, response.credits);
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
      onResultReady(response.script, response.quota, response.credits);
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

  const handlePickVideoFromLibrary = async () => {
    if (isProcessing) return;
    setErrorBanner(null);

    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showPermissionAlert(
          t.home.videoPermissionTitle,
          t.home.videoPermissionBody
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['videos'],
        allowsEditing: false,
        videoExportPreset: ImagePicker.VideoExportPreset.MediumQuality
      });

      if (result.canceled || !result.assets || result.assets.length === 0) {
        return;
      }

      const asset = result.assets[0];
      const durationSeconds = normalizeVideoDurationSeconds(asset.duration);
      const validation = validateSelectedVideo({
        fileSize: asset.fileSize,
        durationSeconds,
        maxDurationSeconds: quota.maxDurationSeconds,
        mimeType: asset.mimeType,
        fileName: asset.fileName,
        uri: asset.uri
      });

      if (!validation.valid) {
        if (validation.reason === 'too_large') {
          setErrorBanner(t.home.videoTooLarge);
        } else if (validation.reason === 'too_long') {
          setErrorBanner(
            t.home.videoTooLong(Math.round(quota.maxDurationSeconds / 60))
          );
        } else {
          setErrorBanner(t.home.videoUnsupportedFormat);
        }
        return;
      }

      setErrorBanner(null);
      setSelectedVideo({
        uri: asset.uri,
        mimeType: asset.mimeType,
        fileName: asset.fileName,
        fileSize: asset.fileSize,
        durationSeconds
      });
    } catch (err: unknown) {
      handleApiError(
        err,
        'Không thể mở thư viện video',
        'Could not open Video Library'
      );
    }
  };

  const handleSubmitVideo = async () => {
    if (!checkPreSubmitGuards()) return;

    if (!selectedVideo) {
      setErrorBanner(t.home.videoRequired);
      return;
    }

    const validation = validateSelectedVideo({
      fileSize: selectedVideo.fileSize,
      durationSeconds: selectedVideo.durationSeconds,
      maxDurationSeconds: quota.maxDurationSeconds,
      mimeType: selectedVideo.mimeType,
      fileName: selectedVideo.fileName,
      uri: selectedVideo.uri
    });
    if (!validation.valid) {
      if (validation.reason === 'too_large') {
        setErrorBanner(t.home.videoTooLarge);
      } else if (validation.reason === 'too_long') {
        setErrorBanner(
          t.home.videoTooLong(Math.round(quota.maxDurationSeconds / 60))
        );
      } else {
        setErrorBanner(t.home.videoUnsupportedFormat);
      }
      return;
    }

    setIsProcessing(true);
    setErrorBanner(null);
    startProcessingProgress();

    try {
      const response = await api.processVideoContent({
        videoUri: selectedVideo.uri,
        mimeType: selectedVideo.mimeType,
        fileName: selectedVideo.fileName,
        durationSeconds: selectedVideo.durationSeconds,
        outputLanguage,
        writingStyle,
        onUploadProgress: handleUploadProgress
      });
      await saveSourceVideoForScript(response.script.id, {
        uri: selectedVideo.uri,
        mimeType: selectedVideo.mimeType,
        fileName: selectedVideo.fileName
      });
      await completeProcessingProgress();
      setSelectedVideo(null);
      onResultReady(response.script, response.quota, response.credits);
    } catch (err: unknown) {
      resetProcessingProgress();
      handleApiError(
        err,
        'Không thể phân tích video hoặc kết nối máy chủ AI. Vui lòng thử lại',
        'Could not process video or reach AI server. Please try again'
      );
    } finally {
      resetProcessingProgress();
      setIsProcessing(false);
    }
  };

  const maxMinutes = Math.round(quota.maxDurationSeconds / 60);
  const processingSubtitle =
    inputMode === 'video'
      ? t.home.processingVideoSubtitle
      : inputMode === 'text'
        ? t.home.processingTextSubtitle
        : inputMode === 'image'
          ? t.home.processingImageSubtitle
          : t.home.processingSubtitle;

  const currentModeCost = getInputModeCreditCost(inputMode, wallet);
  const isInsufficientForMode = !hasEnoughCreditsForMode(inputMode, wallet);
  const isFreeExhausted = isInsufficientForMode && quota.plan === 'free';
  const audioCostHint = wallet.isUnlimited
    ? t.home.maxDurationHint(maxMinutes)
    : `${t.home.maxDurationHint(maxMinutes)} • ${formatCreditCostTag(
        getInputModeCreditCost('audio', wallet),
        false,
        uiLang
      )}`;
  const costSuffix = (mode: ContentInputType) =>
    wallet.isUnlimited
      ? ''
      : ` (${getInputModeCreditCost(mode, wallet)} cr)`;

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
        {shouldShowHomeQuotaBanner(quota) ? (
          <QuotaBanner
            quota={quota}
            credits={wallet}
            uiLang={uiLang}
            onPressUpgrade={onOpenUpgrade}
          />
        ) : null}

        {/* 4-mode input switcher: Record | Text | Image | Video */}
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
              },
              {
                key: 'video' as ContentInputType,
                label: t.home.modeVideo,
                icon: 'videocam-outline' as const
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
                  size={13}
                  color={active ? THEME.white : THEME.textSecondary}
                />
                <Text
                  style={[
                    styles.modeTabText,
                    active && styles.modeTabTextActive
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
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

        {/* Balanced 2x3 flexWrap grid showing all 6 Writing Styles at a glance */}
        <View style={styles.styleCard}>
          <Text style={styles.langLabel}>{t.writingStyles.label}</Text>
          <View style={styles.styleChipsGrid}>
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
                    size={12}
                    color={active ? THEME.white : THEME.accent}
                  />
                  <Text
                    style={[
                      styles.styleChipText,
                      active && styles.styleChipTextActive
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}
                  >
                    {label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {inputMode === 'audio' ? (
          <View style={styles.centerStage}>
            <Text style={styles.timerText}>
              {formatSeconds(elapsedSeconds)}{' '}
              <Text style={styles.timerMax}>
                / {formatSeconds(quota.maxDurationSeconds)}
              </Text>
            </Text>
            <Text style={styles.durationHint} numberOfLines={1} adjustsFontSizeToFit>
              {audioCostHint}
            </Text>

            <View
              style={[
                styles.outerRing,
                isRecording && styles.outerRingActive,
                isProcessing && styles.outerRingProcessing,
                isInsufficientForMode && !isProcessing && styles.outerRingDisabled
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
                      : `${t.home.tapToRecord} (${currentModeCost} cr)`
                }
              >
                {isProcessing ? (
                  <Text style={styles.circleProgressText} numberOfLines={1}>
                    {processingProgress}%
                  </Text>
                ) : (
                  <Ionicons
                    name={isRecording ? 'stop' : 'mic'}
                    size={50}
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
                    : `${t.home.generateBtn}${costSuffix('text')}`}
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
                    : `${t.home.generateFromImageBtn}${costSuffix('image')}`}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        ) : null}

        {inputMode === 'video' ? (
          <View style={styles.inputCard}>
            <Text style={styles.inputCardTitle}>{t.home.videoCardTitle}</Text>
            <Text style={styles.inputCardHint}>
              {t.home.videoCardHint(maxMinutes)}
            </Text>

            {selectedVideo ? (
              <View style={styles.videoPreviewCard}>
                <View style={styles.videoPreviewHeader}>
                  <View style={styles.videoIconBox}>
                    <Ionicons
                      name="videocam"
                      size={22}
                      color={THEME.primary}
                    />
                  </View>
                  <View style={styles.videoMetaCol}>
                    <Text
                      style={styles.videoFileName}
                      numberOfLines={1}
                      ellipsizeMode="middle"
                    >
                      {resolveVideoDisplayName(
                        selectedVideo.fileName,
                        selectedVideo.uri,
                        t.home.videoFileFallbackName
                      )}
                    </Text>
                    <View style={styles.videoMetaPills}>
                      {selectedVideo.durationSeconds > 0 ? (
                        <View style={styles.videoMetaPill}>
                          <Ionicons
                            name="time-outline"
                            size={12}
                            color={THEME.primaryText}
                          />
                          <Text style={styles.videoMetaPillText}>
                            {t.home.videoDurationLabel}:{' '}
                            {formatSeconds(selectedVideo.durationSeconds)}
                          </Text>
                        </View>
                      ) : null}
                      {formatVideoFileSize(selectedVideo.fileSize) ? (
                        <View style={styles.videoMetaPill}>
                          <Ionicons
                            name="cloud-upload-outline"
                            size={12}
                            color={THEME.primaryText}
                          />
                          <Text style={styles.videoMetaPillText}>
                            {t.home.videoSizeLabel}:{' '}
                            {formatVideoFileSize(selectedVideo.fileSize)}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                </View>

                <View style={styles.videoActionsRow}>
                  <TouchableOpacity
                    style={styles.videoSecondaryBtn}
                    onPress={handlePickVideoFromLibrary}
                    disabled={isProcessing}
                    accessibilityRole="button"
                  >
                    <Ionicons
                      name="swap-horizontal-outline"
                      size={15}
                      color={THEME.primary}
                    />
                    <Text
                      style={styles.videoSecondaryBtnText}
                      numberOfLines={1}
                    >
                      {t.home.changeVideoBtn}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.videoRemoveBtn}
                    onPress={() => {
                      setSelectedVideo(null);
                      setErrorBanner(null);
                    }}
                    disabled={isProcessing}
                    accessibilityRole="button"
                  >
                    <Ionicons
                      name="trash-outline"
                      size={15}
                      color={THEME.danger}
                    />
                    <Text style={styles.videoRemoveBtnText} numberOfLines={1}>
                      {t.home.removeVideoBtn}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.videoUploadDropzone}
                onPress={handlePickVideoFromLibrary}
                disabled={isProcessing}
                activeOpacity={0.8}
                accessibilityRole="button"
              >
                <View style={styles.videoUploadCircle}>
                  <Ionicons
                    name="cloud-upload-outline"
                    size={26}
                    color={THEME.primary}
                  />
                </View>
                <Text style={styles.videoUploadTitle}>
                  {t.home.pickVideoBtn}
                </Text>
              </TouchableOpacity>
            )}

            {isProcessing ? (
              renderInlineProgressCard()
            ) : (
              <TouchableOpacity
                style={[
                  styles.primaryActionBtn,
                  !selectedVideo &&
                    !isFreeExhausted &&
                    styles.primaryActionBtnMuted,
                  rateLimitCountdown > 0 && styles.primaryActionBtnDisabled
                ]}
                onPress={handleSubmitVideo}
                disabled={isProcessing}
                accessibilityRole="button"
              >
                <Ionicons name="sparkles" size={18} color={THEME.white} />
                <Text style={styles.primaryActionText}>
                  {isFreeExhausted
                    ? t.home.quotaExhaustedCta
                    : `${t.home.generateFromVideoBtn}${costSuffix('video')}`}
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
    paddingTop: 6,
    paddingBottom: 16,
    gap: 9
  },
  modeBar: {
    flexDirection: 'row',
    backgroundColor: THEME.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 2,
    gap: 2
  },
  modeTab: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 8,
    paddingHorizontal: 3,
    borderRadius: 10
  },
  modeTabActive: {
    backgroundColor: THEME.primary
  },
  modeTabText: {
    color: THEME.textSecondary,
    fontSize: 11.5,
    fontWeight: '700',
    flexShrink: 1
  },
  modeTabTextActive: {
    color: THEME.white
  },
  videoUploadDropzone: {
    backgroundColor: THEME.primarySoft,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: THEME.primarySoftBorder,
    borderRadius: 14,
    paddingVertical: 22,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10
  },
  videoUploadCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    alignItems: 'center',
    justifyContent: 'center'
  },
  videoUploadTitle: {
    color: THEME.primaryText,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center'
  },
  videoPreviewCard: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 12,
    gap: 10
  },
  videoPreviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  videoIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: THEME.primarySoft,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  videoMetaCol: {
    flex: 1,
    minWidth: 0,
    gap: 5
  },
  videoFileName: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '700'
  },
  videoMetaPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6
  },
  videoMetaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: THEME.primarySoft,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3
  },
  videoMetaPillText: {
    color: THEME.primaryText,
    fontSize: 11,
    fontWeight: '600'
  },
  videoActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  videoSecondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10
  },
  videoSecondaryBtnText: {
    color: THEME.primaryText,
    fontSize: 12,
    fontWeight: '700'
  },
  videoRemoveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: THEME.dangerSoft,
    borderWidth: 1,
    borderColor: THEME.dangerSoftBorder,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12
  },
  videoRemoveBtnText: {
    color: THEME.dangerText,
    fontSize: 12,
    fontWeight: '700'
  },
  langCard: {
    backgroundColor: THEME.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.border,
    paddingVertical: 8,
    paddingHorizontal: 11,
    gap: 6
  },
  langLabel: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '600'
  },
  langPills: {
    flexDirection: 'row',
    gap: 8
  },
  langPill: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    alignItems: 'center'
  },
  langPillActive: {
    backgroundColor: THEME.primarySoft,
    borderColor: THEME.primary
  },
  langPillText: {
    color: THEME.textSecondary,
    fontSize: 13,
    fontWeight: '600'
  },
  langPillTextActive: {
    color: THEME.primary,
    fontWeight: '700'
  },
  styleCard: {
    backgroundColor: THEME.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.border,
    paddingVertical: 8,
    paddingHorizontal: 8,
    gap: 6
  },
  styleChipsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 6
  },
  styleChip: {
    width: '49%',
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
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
    fontSize: 11,
    fontWeight: '700',
    flexShrink: 1
  },
  styleChipTextActive: {
    color: THEME.white
  },
  centerStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 2
  },
  timerText: {
    color: THEME.textPrimary,
    fontSize: 32,
    fontWeight: '800',
    fontVariant: ['tabular-nums']
  },
  timerMax: {
    color: THEME.textMuted,
    fontSize: 17,
    fontWeight: '600'
  },
  durationHint: {
    color: THEME.textSecondary,
    fontSize: 12
  },
  outerRing: {
    width: 148,
    height: 148,
    borderRadius: 74,
    backgroundColor: THEME.recordRingIdle,
    borderWidth: 2,
    borderColor: THEME.recordRingIdleBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 2
  },
  outerRingActive: {
    backgroundColor: THEME.recordRingActive,
    borderColor: THEME.recordIdle
  },
  outerRingProcessing: {
    backgroundColor: THEME.primarySoft,
    borderColor: THEME.primary
  },
  outerRingDisabled: {
    backgroundColor: THEME.surfaceElevated,
    borderColor: THEME.border
  },
  recordButton: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: THEME.recordIdle,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6
  },
  recordButtonActive: {
    backgroundColor: THEME.recordActive,
    borderRadius: 30
  },
  recordButtonMuted: {
    backgroundColor: THEME.primary
  },
  circleProgressText: {
    color: THEME.white,
    fontSize: 30,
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
    backgroundColor: THEME.surfaceSubtle,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    paddingVertical: 16,
    paddingHorizontal: 14,
    gap: 8
  },
  inlineCircleOuter: {
    width: 92,
    height: 92,
    borderRadius: 46,
    backgroundColor: THEME.primarySoft,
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
    backgroundColor: THEME.progressTrack,
    overflow: 'hidden',
    marginTop: 2
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: THEME.primary
  },
  processingTitle: {
    color: THEME.primary,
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
    backgroundColor: THEME.warningSoft,
    borderWidth: 1,
    borderColor: THEME.warningSoftBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  rateLimitText: {
    color: THEME.warningText,
    fontSize: 12,
    flexShrink: 1
  },
  errorBox: {
    backgroundColor: THEME.dangerSoft,
    borderWidth: 1,
    borderColor: THEME.dangerSoftBorder,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    width: '100%'
  },
  errorText: {
    color: THEME.dangerText,
    fontSize: 13,
    textAlign: 'center'
  }
});
