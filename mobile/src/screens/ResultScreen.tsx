import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { DubbedVideoStatusCard } from '../components/DubbedVideoStatusCard';
import { ProVoiceSelector } from '../components/ProVoiceSelector';
import { SocialPostView } from '../components/SocialPostView';
import { VideoScriptView } from '../components/VideoScriptView';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { VoiceScriptApiClient } from '../services/apiClient';
import {
  AudioExportError,
  formatAudioExportErrorMessage,
  saveTtsAudioToPhotos
} from '../services/audioExportService';
import { formatSeconds } from '../services/quotaHelpers';
import { formatSocialPostForCopy } from '../services/scriptFormatHelpers';
import { useDubbedVideoCreator } from '../services/useDubbedVideoCreator';
import { useSpeechPlayer } from '../services/useSpeechPlayer';
import { getWritingStyleLabel } from '../services/writingStyleHelpers';
import {
  GeneratedScriptItem,
  UiLanguage,
  VoicePreference
} from '../types/models';

interface ResultScreenProps {
  api: VoiceScriptApiClient;
  script: GeneratedScriptItem;
  uiLang: UiLanguage;
  isPro: boolean;
  voicePreference: VoicePreference;
  onChangeVoicePreference: (next: VoicePreference) => void;
  onOpenUpgrade: () => void;
  onBack: () => void;
}

export function ResultScreen({
  api,
  script,
  uiLang,
  isPro,
  voicePreference,
  onChangeVoicePreference,
  onOpenUpgrade,
  onBack
}: ResultScreenProps) {
  const t = getStrings(uiLang);
  const [copiedSection, setCopiedSection] = useState<'video' | 'social' | null>(
    null
  );
  const [savingPhotoSection, setSavingPhotoSection] = useState<
    'video' | 'social' | null
  >(null);
  const [savedPhotoSection, setSavedPhotoSection] = useState<
    'video' | 'social' | null
  >(null);
  const [savedToastVisible, setSavedToastVisible] = useState(false);
  const speech = useSpeechPlayer(api, { onProRequired: onOpenUpgrade });
  const dubbedVideo = useDubbedVideoCreator({
    api,
    scriptId: script.id,
    scriptText: script.videoScript60s,
    outputLanguage: script.outputLanguage,
    voicePreference,
    uiLang,
    onOpenUpgrade
  });

  const isBusyExporting = savingPhotoSection !== null;

  const handleCopy = async (section: 'video' | 'social', text: string) => {
    await Clipboard.setStringAsync(text);
    setCopiedSection(section);
    setTimeout(() => setCopiedSection(null), 2000);
  };

  const handleBack = () => {
    void speech.stop();
    onBack();
  };

  const handleVoiceChange = (next: VoicePreference) => {
    void speech.stop();
    onChangeVoicePreference(next);
  };

  const handleSaveToPhotos = async (
    section: 'video' | 'social',
    text: string
  ) => {
    if (isBusyExporting) return;
    setSavingPhotoSection(section);

    try {
      await saveTtsAudioToPhotos({
        api,
        text,
        outputLanguage: script.outputLanguage,
        section: section === 'video' ? 'script' : 'social',
        voicePreference
      });
      setSavedPhotoSection(section);
      setSavedToastVisible(true);
      setTimeout(() => {
        setSavedPhotoSection((prev) => (prev === section ? null : prev));
        setSavedToastVisible(false);
      }, 3000);
    } catch (err: unknown) {
      if (err instanceof AudioExportError && err.code === 'PRO_REQUIRED') {
        onOpenUpgrade();
        return;
      }
      if (err instanceof AudioExportError && err.code === 'PERMISSION_DENIED') {
        Alert.alert(
          t.result.photosAddPermissionTitle,
          t.result.photosAddPermissionBody,
          [
            { text: t.home.cancelBtn, style: 'cancel' },
            {
              text: t.home.openSettingsBtn,
              onPress: () => {
                void Linking.openSettings();
              }
            }
          ]
        );
        return;
      }
      Alert.alert(
        t.result.downloadErrorTitle,
        formatAudioExportErrorMessage(err, uiLang, t.result.downloadErrorBody)
      );
    } finally {
      setSavingPhotoSection(null);
    }
  };

  const renderActionGrid = (
    section: 'video' | 'social',
    text: string,
    copyText: string
  ) => {
    const isActive = speech.activeId === section;
    const isLoading = isActive && speech.status === 'loading';
    const isPlaying = isActive && speech.status === 'playing';
    const isPaused = isActive && speech.status === 'paused';
    const isSavingPhotos = savingPhotoSection === section;
    const isSavedPhotos = savedPhotoSection === section;
    const isCopied = copiedSection === section;
    const showCreateVideo = section === 'video' && script.inputType === 'video';

    const copyLabel = isCopied
      ? t.result.copiedBtn
      : section === 'video'
        ? t.history.copyScript
        : t.history.copyPost;

    const primaryIcon: keyof typeof Ionicons.glyphMap = isPlaying
      ? speech.canPause
        ? 'pause'
        : 'stop'
      : isPaused
        ? 'play'
        : 'volume-high-outline';

    const primaryLabel = isLoading
      ? t.result.loadingAudioBtn
      : isPlaying
        ? speech.canPause
          ? t.result.pauseBtn
          : t.result.stopBtn
        : isPaused
          ? t.result.resumeBtn
          : t.history.listenAudio;

    const showStopBtn = (isPlaying && speech.canPause) || isPaused;

    return (
      <View style={styles.actionStack}>
        {/* Row 1: [ Copy Kịch bản / Copy Bài đăng ] | [ Nghe Audio ] */}
        <View style={styles.actionRow}>
          <TouchableOpacity
            style={styles.actionBtn}
            onPress={() => void handleCopy(section, copyText)}
            accessibilityRole="button"
            accessibilityLabel={copyLabel}
          >
            <Ionicons
              name={isCopied ? 'checkmark-circle' : 'copy-outline'}
              size={15}
              color={isCopied ? THEME.success : THEME.accent}
            />
            <Text
              style={styles.actionBtnText}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
            >
              {copyLabel}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.actionBtn,
              styles.audioBtn,
              (isLoading || isPlaying || isPaused) && styles.audioBtnActive
            ]}
            onPress={() =>
              void speech.playOrTogglePause(
                section,
                text,
                script.outputLanguage,
                voicePreference.gender,
                voicePreference
              )
            }
            disabled={isLoading}
            accessibilityRole="button"
            accessibilityLabel={primaryLabel}
          >
            {isLoading ? (
              <ActivityIndicator size="small" color={THEME.white} />
            ) : (
              <Ionicons
                name={primaryIcon}
                size={15}
                color={isPlaying || isPaused ? THEME.white : THEME.accent}
              />
            )}
            <Text
              style={[
                styles.actionBtnText,
                styles.audioBtnText,
                (isLoading || isPlaying || isPaused) && styles.audioBtnTextActive
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
            >
              {primaryLabel}
            </Text>
          </TouchableOpacity>

          {showStopBtn ? (
            <TouchableOpacity
              style={styles.stopBtn}
              onPress={() => void speech.stop()}
              accessibilityRole="button"
              accessibilityLabel={t.result.stopBtn}
            >
              <Ionicons name="stop" size={14} color={THEME.danger} />
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Row 2: [ Tạo Video ] | [ Tải Audio ] (video input) or full-width [ Tải Audio ] */}
        <View style={styles.actionRow}>
          {showCreateVideo ? (
            <TouchableOpacity
              style={[
                styles.actionBtn,
                styles.createVideoBtn,
                dubbedVideo.isCreating && styles.downloadBtnLoading
              ]}
              onPress={() => void dubbedVideo.handleCreateVideo(false)}
              disabled={dubbedVideo.isCreating}
              accessibilityRole="button"
              accessibilityLabel={t.result.createVideoBtn}
            >
              {dubbedVideo.isCreating ? (
                <ActivityIndicator size="small" color={THEME.secondaryText} />
              ) : (
                <Ionicons
                  name="film-outline"
                  size={15}
                  color={THEME.secondaryText}
                />
              )}
              <Text
                style={styles.createVideoBtnText}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
              >
                {dubbedVideo.isCreating
                  ? t.result.creatingVideoBtn
                  : t.result.createVideoBtn}
              </Text>
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            style={[
              styles.actionBtn,
              styles.downloadBtn,
              isSavingPhotos && styles.downloadBtnLoading,
              isSavedPhotos && styles.downloadBtnSaved
            ]}
            onPress={() => void handleSaveToPhotos(section, text)}
            disabled={isBusyExporting}
            accessibilityRole="button"
            accessibilityLabel={t.result.downloadBtn}
          >
            {isSavingPhotos ? (
              <ActivityIndicator size="small" color={THEME.accent} />
            ) : (
              <Ionicons
                name={isSavedPhotos ? 'checkmark-circle' : 'download-outline'}
                size={15}
                color={isSavedPhotos ? THEME.success : THEME.accent}
              />
            )}
            <Text
              style={[
                styles.actionBtnText,
                styles.downloadBtnText,
                isSavedPhotos && styles.downloadBtnTextSaved
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
            >
              {isSavingPhotos
                ? t.result.downloadingBtn
                : isSavedPhotos
                  ? t.result.savedToPhotosBtn
                  : t.result.downloadBtn}
            </Text>
          </TouchableOpacity>
        </View>

        {isPlaying || isPaused ? (
          <Text style={styles.speechStateText}>
            {isPlaying
              ? speech.engine === 'fallback'
                ? t.result.speakingFallbackLabel
                : t.result.speakingLabel
              : t.result.pausedLabel}
          </Text>
        ) : null}
      </View>
    );
  };

  const effectiveVideoDuration =
    script.videoDurationSeconds ?? script.durationSeconds;

  const sourceMetaLabel =
    script.inputType === 'text'
      ? t.result.badgeText
      : script.inputType === 'image'
        ? t.result.badgeImage
        : script.inputType === 'video'
          ? effectiveVideoDuration > 0
            ? `${t.result.badgeVideo} • ${formatSeconds(effectiveVideoDuration)}`
            : t.result.badgeVideo
          : formatSeconds(script.durationSeconds);

  const showVideoWordCount =
    script.inputType === 'video' &&
    typeof script.wordCount === 'number' &&
    script.wordCount > 0;

  const transcriptHeading =
    script.inputType === 'video'
      ? t.result.transcriptTitleVideo
      : script.inputType === 'image'
        ? t.result.transcriptTitleImage
        : script.inputType === 'text'
          ? t.result.transcriptTitleText
          : t.result.transcriptTitle;

  const isNonAudio =
    script.inputType === 'text' ||
    script.inputType === 'image' ||
    script.inputType === 'video';

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={handleBack} hitSlop={8}>
          <Ionicons name="arrow-back" size={22} color={THEME.textPrimary} />
          <Text style={styles.backText}>{t.result.back}</Text>
        </TouchableOpacity>
        <View style={styles.metaPill}>
          <Text style={styles.metaText}>
            {script.outputLanguage.toUpperCase()} • {sourceMetaLabel}
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.titleRow}>
          <Text style={styles.screenTitle}>{t.result.title}</Text>
          <View style={styles.badgeGroup}>
            {showVideoWordCount ? (
              <View style={styles.wordCountBadge}>
                <Ionicons
                  name="document-text-outline"
                  size={13}
                  color={THEME.textSecondary}
                />
                <Text style={styles.wordCountBadgeText} numberOfLines={1}>
                  {t.result.wordCountLabel(script.wordCount!)}
                </Text>
              </View>
            ) : null}
            <View style={styles.styleBadge}>
              <Ionicons name="color-wand-outline" size={13} color={THEME.accent} />
              <Text style={styles.styleBadgeText} numberOfLines={1}>
                {getWritingStyleLabel(script.writingStyle, uiLang)}
              </Text>
            </View>
          </View>
        </View>

        {savedToastVisible ? (
          <View style={styles.savedBanner}>
            <Ionicons
              name="checkmark-circle"
              size={16}
              color={THEME.success}
            />
            <Text style={styles.savedBannerText}>
              {t.result.savedToPhotosToast}
            </Text>
          </View>
        ) : null}

        {speech.fallbackNotice ? (
          <View style={styles.fallbackBanner}>
            <Ionicons
              name="information-circle-outline"
              size={16}
              color={THEME.warning}
            />
            <Text style={styles.fallbackBannerText}>
              {t.result.fallbackNotice}
            </Text>
          </View>
        ) : null}

        <ProVoiceSelector
          uiLang={uiLang}
          isPro={isPro}
          voicePreference={voicePreference}
          onChangeVoicePreference={handleVoiceChange}
          onOpenUpgrade={onOpenUpgrade}
          showRegion={script.outputLanguage === 'vi'}
          compact
        />

        {/* Output 1: 60-second short video script with engaging Hook */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Ionicons name="videocam" size={16} color={THEME.accent} />
            <Text style={styles.cardTitle}>{t.result.videoCardTitle}</Text>
          </View>
          {renderActionGrid('video', script.videoScript60s, script.videoScript60s)}
          {script.inputType === 'video' ? (
            <DubbedVideoStatusCard
              uiLang={uiLang}
              stage={dubbedVideo.stage}
              isCreating={dubbedVideo.isCreating}
              dubbedVideo={dubbedVideo.dubbedVideo}
              savingToPhotos={dubbedVideo.savingToPhotos}
              savedToPhotos={dubbedVideo.savedToPhotos}
              sharingVideo={dubbedVideo.sharingVideo}
              onSaveToPhotos={() => void dubbedVideo.handleSaveToPhotos()}
              onShareVideo={() => void dubbedVideo.handleShareVideo()}
              onRecreateWithOtherVideo={() =>
                void dubbedVideo.handleCreateVideo(true)
              }
            />
          ) : null}
          <VideoScriptView
            scriptText={script.videoScript60s}
            outputLanguage={script.outputLanguage}
          />
        </View>

        {/* Output 2: Short 3-4 sentence social media post (2 airy paragraphs) */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Ionicons name="share-social" size={16} color={THEME.accent} />
            <Text style={styles.cardTitle}>{t.result.socialCardTitle}</Text>
          </View>
          {renderActionGrid(
            'social',
            script.socialPost,
            formatSocialPostForCopy(script.socialPost)
          )}
          <SocialPostView postText={script.socialPost} />
        </View>

        {script.transcript ? (
          <View style={styles.transcriptCard}>
            <Text style={styles.transcriptTitle}>{transcriptHeading}</Text>
            <Text style={styles.transcriptBody}>{script.transcript}</Text>
          </View>
        ) : null}

        <TouchableOpacity style={styles.newBtn} onPress={handleBack}>
          <Ionicons
            name={isNonAudio ? 'add-circle-outline' : 'mic'}
            size={18}
            color={THEME.white}
          />
          <Text style={styles.newBtnText}>
            {isNonAudio ? t.result.createNewBtn : t.result.recordNewBtn}
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.groupedBg
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 12,
    backgroundColor: THEME.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: THEME.border
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  backText: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '600'
  },
  metaPill: {
    backgroundColor: THEME.surfaceElevated,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999
  },
  metaText: {
    color: THEME.accent,
    fontSize: 12,
    fontWeight: '700'
  },
  scroll: {
    padding: 18,
    gap: 14,
    paddingBottom: 32
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8
  },
  screenTitle: {
    color: THEME.textPrimary,
    fontSize: 22,
    fontWeight: '800',
    flexShrink: 1
  },
  badgeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6
  },
  wordCountBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.border,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999
  },
  wordCountBadgeText: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '700'
  },
  styleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.primarySoft,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999
  },
  styleBadgeText: {
    color: THEME.primaryText,
    fontSize: 12,
    fontWeight: '700'
  },
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 16,
    gap: 12
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7
  },
  cardTitle: {
    color: THEME.primary,
    fontSize: 14,
    fontWeight: '800',
    flex: 1
  },
  actionStack: {
    gap: 8
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 11,
    paddingHorizontal: 10,
    paddingVertical: 10,
    minHeight: 42
  },
  actionBtnText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1
  },
  audioBtn: {
    backgroundColor: THEME.primarySoft,
    borderColor: THEME.primarySoftBorder
  },
  audioBtnActive: {
    backgroundColor: THEME.primary,
    borderColor: THEME.primary
  },
  audioBtnText: {
    color: THEME.primaryText
  },
  audioBtnTextActive: {
    color: THEME.white
  },
  stopBtn: {
    width: 42,
    height: 42,
    borderRadius: 11,
    backgroundColor: THEME.dangerSoft,
    borderWidth: 1,
    borderColor: THEME.dangerSoftBorder,
    alignItems: 'center',
    justifyContent: 'center'
  },
  speechStateText: {
    color: THEME.primary,
    fontSize: 12,
    fontWeight: '600'
  },
  transcriptCard: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 14,
    padding: 14,
    gap: 6
  },
  transcriptTitle: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '700'
  },
  transcriptBody: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 19
  },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.primary,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16
  },
  newBtnText: {
    color: THEME.white,
    fontSize: 16,
    fontWeight: '700'
  },
  fallbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: THEME.warningSoft,
    borderWidth: 1,
    borderColor: THEME.warningSoftBorder,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9
  },
  fallbackBannerText: {
    color: THEME.warningText,
    fontSize: 12,
    lineHeight: 17,
    flex: 1
  },
  createVideoBtn: {
    backgroundColor: THEME.secondarySoftStrong,
    borderColor: THEME.secondaryBright
  },
  createVideoBtnText: {
    color: THEME.secondaryText,
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1
  },
  downloadBtn: {
    backgroundColor: THEME.primarySoft,
    borderColor: THEME.primarySoftBorder
  },
  downloadBtnLoading: {
    opacity: 0.75
  },
  downloadBtnSaved: {
    backgroundColor: THEME.successSoft,
    borderColor: THEME.successSoftBorder
  },
  downloadBtnText: {
    color: THEME.primaryText
  },
  downloadBtnTextSaved: {
    color: THEME.successText
  },
  savedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: THEME.successSoft,
    borderWidth: 1,
    borderColor: THEME.successSoftBorder,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9
  },
  savedBannerText: {
    color: THEME.successText,
    fontSize: 13,
    fontWeight: '700',
    flex: 1
  }
});
