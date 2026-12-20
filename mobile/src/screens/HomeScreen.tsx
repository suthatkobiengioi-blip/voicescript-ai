import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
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
import { MicPermissionModal } from '../components/MicPermissionModal';
import { QuotaBanner } from '../components/QuotaBanner';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { ApiClientError, VoiceScriptApiClient } from '../services/apiClient';
import {
  formatSeconds,
  shouldAutoStopRecording
} from '../services/quotaHelpers';
import {
  GeneratedScriptItem,
  OutputLanguage,
  QuotaSnapshot,
  UiLanguage
} from '../types/models';

interface HomeScreenProps {
  api: VoiceScriptApiClient;
  quota: QuotaSnapshot;
  uiLang: UiLanguage;
  onResultReady: (script: GeneratedScriptItem, updatedQuota: QuotaSnapshot) => void;
  onOpenUpgrade: () => void;
}

export function HomeScreen({
  api,
  quota,
  uiLang,
  onResultReady,
  onOpenUpgrade
}: HomeScreenProps) {
  const t = getStrings(uiLang);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const [outputLanguage, setOutputLanguage] = useState<OutputLanguage>('vi');
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [rateLimitCountdown, setRateLimitCountdown] = useState(0);
  const [micModalVisible, setMicModalVisible] = useState(false);
  const [micDeniedPermanently, setMicDeniedPermanently] = useState(false);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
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

  const stopAndProcess = useCallback(async () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    stopTimer();
    setIsRecording(false);
    setIsProcessing(true);
    setErrorBanner(null);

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
        outputLanguage
      });

      setElapsedSeconds(0);
      elapsedRef.current = 0;
      onResultReady(response.script, response.quota);
    } catch (err: unknown) {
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
      } else {
        const detail =
          err instanceof Error && err.message ? ` (${err.message})` : '';
        console.warn('[VoiceScript AI] stopAndProcess error:', err);
        setErrorBanner(
          uiLang === 'vi'
            ? `Không thể hoàn tất ghi âm hoặc kết nối máy chủ AI${detail}. Vui lòng thử lại.`
            : `Could not finish recording or reach AI server${detail}. Please try again.`
        );
      }
    } finally {
      setIsProcessing(false);
      stoppingRef.current = false;
    }
  }, [api, onOpenUpgrade, onResultReady, outputLanguage, quota.plan, recorder, stopTimer, uiLang]);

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
    };
  }, [stopTimer]);

  const handlePressRecordButton = async () => {
    if (isProcessing) return;

    if (isRecording) {
      await stopAndProcess();
      return;
    }

    if (quota.isExhausted) {
      if (quota.plan === 'free') {
        onOpenUpgrade();
      } else {
        setErrorBanner(quota.fairUsePolicyNote[uiLang]);
      }
      return;
    }

    if (rateLimitCountdown > 0) {
      setErrorBanner(t.home.rateLimitNotice(rateLimitCountdown));
      return;
    }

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

  const maxMinutes = Math.round(quota.maxDurationSeconds / 60);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
    >
      <QuotaBanner
        quota={quota}
        uiLang={uiLang}
        onPressUpgrade={onOpenUpgrade}
      />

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

      <View style={styles.centerStage}>
        <Text style={styles.timerText}>
          {formatSeconds(elapsedSeconds)}{' '}
          <Text style={styles.timerMax}>
            / {formatSeconds(quota.maxDurationSeconds)}
          </Text>
        </Text>
        <Text style={styles.durationHint}>{t.home.maxDurationHint(maxMinutes)}</Text>

        <View
          style={[
            styles.outerRing,
            isRecording && styles.outerRingActive,
            quota.isExhausted && styles.outerRingDisabled
          ]}
        >
          <TouchableOpacity
            style={[
              styles.recordButton,
              isRecording && styles.recordButtonActive,
              (isProcessing || rateLimitCountdown > 0) && styles.recordButtonMuted
            ]}
            onPress={handlePressRecordButton}
            disabled={isProcessing}
            accessibilityRole="button"
            accessibilityLabel={
              isRecording ? t.home.tapToStop : t.home.tapToRecord
            }
          >
            {isProcessing ? (
              <ActivityIndicator size="large" color={THEME.white} />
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
            <Text style={styles.processingTitle}>{t.home.processingTitle}</Text>
            <Text style={styles.processingSubtitle}>
              {t.home.processingSubtitle}
            </Text>
          </View>
        ) : (
          <Text style={styles.promptLabel}>
            {quota.isExhausted && quota.plan === 'free'
              ? t.home.quotaExhaustedCta
              : isRecording
                ? t.home.tapToStop
                : t.home.tapToRecord}
          </Text>
        )}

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
      </View>

      <MicPermissionModal
        visible={micModalVisible}
        deniedPermanently={micDeniedPermanently}
        uiLang={uiLang}
        onAllow={handleAllowMicrophone}
        onClose={() => setMicModalVisible(false)}
      />
    </ScrollView>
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
    paddingBottom: 24,
    gap: 14
  },
  langCard: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 12,
    gap: 8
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
    paddingVertical: 10,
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
  centerStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14
  },
  timerText: {
    color: THEME.textPrimary,
    fontSize: 38,
    fontWeight: '800',
    fontVariant: ['tabular-nums']
  },
  timerMax: {
    color: THEME.textMuted,
    fontSize: 20,
    fontWeight: '600'
  },
  durationHint: {
    color: THEME.textSecondary,
    fontSize: 13
  },
  outerRing: {
    width: 176,
    height: 176,
    borderRadius: 88,
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderWidth: 2,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 8
  },
  outerRingActive: {
    backgroundColor: 'rgba(220, 38, 38, 0.28)',
    borderColor: THEME.recordIdle
  },
  outerRingDisabled: {
    backgroundColor: 'rgba(100, 116, 139, 0.14)',
    borderColor: THEME.border
  },
  recordButton: {
    width: 140,
    height: 140,
    borderRadius: 70,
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
  promptLabel: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center'
  },
  processingBox: {
    alignItems: 'center',
    gap: 4
  },
  processingTitle: {
    color: THEME.accent,
    fontSize: 15,
    fontWeight: '700'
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
