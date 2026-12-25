import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { VoiceScriptApiClient } from '../services/apiClient';
import {
  AudioExportError,
  exportAndShareTtsAudio,
  formatAudioExportErrorMessage,
  saveTtsAudioToPhotos
} from '../services/audioExportService';
import { formatLocalDateTime } from '../services/historyGrouping';
import { formatSeconds } from '../services/quotaHelpers';
import { formatSocialPostForCopy } from '../services/scriptFormatHelpers';
import { TtsAudioSection } from '../services/speechHelpers';
import { useDubbedVideoCreator } from '../services/useDubbedVideoCreator';
import { useSpeechPlayer } from '../services/useSpeechPlayer';
import { getWritingStyleLabel } from '../services/writingStyleHelpers';
import {
  GeneratedScriptItem,
  OutputLanguage,
  UiLanguage,
  VoicePreference
} from '../types/models';
import { DubbedVideoStatusCard } from './DubbedVideoStatusCard';
import { ProVoiceSelector } from './ProVoiceSelector';
import { SocialPostView } from './SocialPostView';
import { VideoScriptView } from './VideoScriptView';

interface HistoryDetailModalProps {
  visible: boolean;
  item: GeneratedScriptItem | null;
  api: VoiceScriptApiClient;
  uiLang: UiLanguage;
  isPro: boolean;
  voicePreference: VoicePreference;
  onChangeVoicePreference: (next: VoicePreference) => void;
  onOpenUpgrade: () => void;
  onClose: () => void;
  onDeleteItem: (id: string) => void;
}

/**
 * Full-detail slide-up sheet for a selected History record (Master–Detail pattern):
 * - Displays complete HOOK, NỘI DUNG CHÍNH, KẾT MỞ / SOFT CLOSING, and BÀI ĐĂNG MẠNG XÃ HỘI
 * - Full non-truncating action buttons: Copy Kịch bản, Copy Bài đăng, Nghe Audio, Tạo Video (for video records),
 *   Tải MP4, Tải MP3, Xóa
 */
export function HistoryDetailModal({
  visible,
  item,
  api,
  uiLang,
  isPro,
  voicePreference,
  onChangeVoicePreference,
  onOpenUpgrade,
  onClose,
  onDeleteItem
}: HistoryDetailModalProps) {
  const t = getStrings(uiLang);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [exportingMp3Key, setExportingMp3Key] = useState<string | null>(null);
  const [savedToastVisible, setSavedToastVisible] = useState(false);
  const [voiceExpanded, setVoiceExpanded] = useState(false);

  const speech = useSpeechPlayer(api, { onProRequired: onOpenUpgrade });
  const dubbedVideo = useDubbedVideoCreator({
    api,
    scriptId: item?.id ?? '',
    scriptText: item?.videoScript60s ?? '',
    outputLanguage: item?.outputLanguage ?? 'vi',
    voicePreference,
    uiLang,
    onOpenUpgrade
  });
  const isBusyExporting = savingKey !== null || exportingMp3Key !== null;

  const stopSpeech = speech.stop;
  const resetDubbedVideo = dubbedVideo.reset;

  useEffect(() => {
    if (!visible) {
      void stopSpeech();
      setVoiceExpanded(false);
      resetDubbedVideo();
    }
  }, [visible, item?.id, stopSpeech, resetDubbedVideo]);

  if (!item) {
    return null;
  }

  const handleClose = () => {
    void speech.stop();
    onClose();
  };

  const handleVoiceChange = (next: VoicePreference) => {
    void speech.stop();
    onChangeVoicePreference(next);
  };

  const handleCopy = async (key: string, text: string) => {
    await Clipboard.setStringAsync(text);
    setCopiedKey(key);
    setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const handleSaveToPhotos = async (
    key: string,
    section: TtsAudioSection,
    text: string,
    outputLanguage: OutputLanguage
  ) => {
    if (isBusyExporting) return;
    setSavingKey(key);

    try {
      await saveTtsAudioToPhotos({
        api,
        text,
        outputLanguage,
        section,
        voicePreference
      });
      setSavedKey(key);
      setSavedToastVisible(true);
      setTimeout(() => {
        setSavedKey((prev) => (prev === key ? null : prev));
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
      setSavingKey(null);
    }
  };

  const handleExportMp3 = async (
    key: string,
    section: TtsAudioSection,
    text: string,
    outputLanguage: OutputLanguage
  ) => {
    if (isBusyExporting) return;
    setExportingMp3Key(key);

    try {
      await exportAndShareTtsAudio({
        api,
        text,
        outputLanguage,
        section,
        voicePreference,
        dialogTitle: t.result.shareDialogTitle
      });
    } catch (err: unknown) {
      if (err instanceof AudioExportError && err.code === 'PRO_REQUIRED') {
        onOpenUpgrade();
        return;
      }
      const body =
        err instanceof AudioExportError && err.code === 'SHARING_UNAVAILABLE'
          ? t.result.downloadUnavailableBody
          : formatAudioExportErrorMessage(
              err,
              uiLang,
              t.result.downloadErrorBody
            );
      Alert.alert(t.result.downloadErrorTitle, body);
    } finally {
      setExportingMp3Key(null);
    }
  };

  const handleConfirmDelete = () => {
    Alert.alert(t.history.deleteConfirmTitle, t.history.deleteConfirmBody, [
      { text: t.history.cancel, style: 'cancel' },
      {
        text: t.history.delete,
        style: 'destructive',
        onPress: () => {
          void speech.stop();
          onDeleteItem(item.id);
          onClose();
        }
      }
    ]);
  };

  const scriptKey = `${item.id}:detail:script`;
  const postKey = `${item.id}:detail:post`;
  const videoAudioKey = `${item.id}:detail:audio:video`;
  const socialAudioKey = `${item.id}:detail:audio:social`;
  const videoPhotoKey = `${item.id}:detail:photo:script`;
  const socialPhotoKey = `${item.id}:detail:photo:social`;
  const videoMp3Key = `${item.id}:detail:mp3:script`;
  const socialMp3Key = `${item.id}:detail:mp3:social`;

  const isVideoActive = speech.activeId === videoAudioKey;
  const isSocialActive = speech.activeId === socialAudioKey;

  const getAudioControl = (active: boolean) => {
    if (active && speech.status === 'loading') {
      return {
        loading: true,
        icon: 'volume-high-outline' as keyof typeof Ionicons.glyphMap,
        label: t.result.loadingAudioBtn
      };
    }
    if (active && speech.status === 'playing') {
      return {
        loading: false,
        icon: (speech.canPause
          ? 'pause'
          : 'stop') as keyof typeof Ionicons.glyphMap,
        label: speech.canPause ? t.result.pauseBtn : t.result.stopBtn
      };
    }
    if (active && speech.status === 'paused') {
      return {
        loading: false,
        icon: 'play' as keyof typeof Ionicons.glyphMap,
        label: t.result.resumeBtn
      };
    }
    return {
      loading: false,
      icon: 'volume-high-outline' as keyof typeof Ionicons.glyphMap,
      label: t.history.listenAudio
    };
  };

  const videoAudioCtrl = getAudioControl(isVideoActive);
  const socialAudioCtrl = getAudioControl(isSocialActive);
  const showStop =
    speech.status === 'playing' || speech.status === 'paused';

  const typeMeta =
    item.inputType === 'text'
      ? { icon: 'document-text-outline' as const, label: t.history.typeText }
      : item.inputType === 'image'
        ? { icon: 'image-outline' as const, label: t.history.typeImage }
        : item.inputType === 'video'
          ? {
              icon: 'videocam-outline' as const,
              label:
                item.durationSeconds > 0
                  ? `${t.history.typeVideo} ${formatSeconds(item.durationSeconds)}`
                  : t.history.typeVideo
            }
          : {
              icon: 'mic-outline' as const,
              label: `${t.history.typeAudio} ${formatSeconds(item.durationSeconds)}`
            };

  const activeGenderLabel =
    voicePreference.gender === 'male'
      ? t.voiceSelector.male
      : t.voiceSelector.female;
  const activeRegionLabel =
    voicePreference.region === 'south'
      ? t.voiceSelector.south
      : t.voiceSelector.north;
  const activeVoiceSummary = isPro
    ? `${activeGenderLabel} • ${activeRegionLabel}`
    : t.voiceSelector.standardBadge;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={handleClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          {/* Sticky Modal Header */}
          <View style={styles.modalHeader}>
            <View style={styles.headerTitleWrap}>
              <Text
                style={styles.modalTitle}
                numberOfLines={1}
                ellipsizeMode="tail"
              >
                {t.history.detailTitle}
              </Text>
              <Text style={styles.modalTimestamp} numberOfLines={1}>
                {formatLocalDateTime(item.createdAt)}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={handleClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t.history.closeDetail}
            >
              <Ionicons name="close" size={22} color={THEME.textPrimary} />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Meta badges row */}
            <View style={styles.metaRow}>
              <View style={styles.metaPill}>
                <Ionicons name={typeMeta.icon} size={13} color={THEME.accent} />
                <Text style={styles.metaPillText}>{typeMeta.label}</Text>
              </View>
              <View style={styles.metaPill}>
                <Text style={styles.metaPillText}>
                  {item.outputLanguage === 'vi'
                    ? `🇻🇳 ${t.home.viLabel}`
                    : `🇦🇺 ${t.home.enLabel}`}
                </Text>
              </View>
              {item.writingStyle ? (
                <View style={[styles.metaPill, styles.styleMetaPill]}>
                  <Text style={styles.styleMetaText}>
                    {getWritingStyleLabel(item.writingStyle, uiLang)}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Collapsible compact voice selector */}
            <TouchableOpacity
              style={styles.voiceToggleRow}
              onPress={() => setVoiceExpanded((prev) => !prev)}
              activeOpacity={0.75}
              accessibilityRole="button"
            >
              <View style={styles.voiceToggleLeft}>
                <Ionicons
                  name={isPro ? 'sparkles' : 'volume-medium-outline'}
                  size={14}
                  color={isPro ? THEME.secondary : THEME.accent}
                />
                <Text
                  style={styles.voiceToggleText}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {t.history.voiceToggleLabel}: {activeVoiceSummary}
                </Text>
              </View>
              <Ionicons
                name={voiceExpanded ? 'chevron-up' : 'chevron-down'}
                size={16}
                color={THEME.textSecondary}
              />
            </TouchableOpacity>

            {voiceExpanded ? (
              <ProVoiceSelector
                uiLang={uiLang}
                isPro={isPro}
                voicePreference={voicePreference}
                onChangeVoicePreference={handleVoiceChange}
                onOpenUpgrade={onOpenUpgrade}
                showRegion={item.outputLanguage === 'vi'}
                compact
              />
            ) : null}

            {savedToastVisible ? (
              <View style={styles.savedBanner}>
                <Ionicons
                  name="checkmark-circle"
                  size={15}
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
                  size={15}
                  color={THEME.warning}
                />
                <Text style={styles.fallbackBannerText}>
                  {t.result.fallbackNotice}
                </Text>
              </View>
            ) : null}

            {/* Section 1: Complete 60s Video Script (HOOK + NỘI DUNG CHÍNH + KẾT MỞ) */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <Ionicons name="videocam" size={16} color={THEME.accent} />
                <Text style={styles.sectionTitle} numberOfLines={1}>
                  {t.result.videoCardTitle}
                </Text>
              </View>

              <VideoScriptView
                scriptText={item.videoScript60s}
                outputLanguage={item.outputLanguage}
              />

              {/* Action buttons (2 clean rows, auto-fit so zero ellipsis clipping) */}
              <View style={styles.actionStack}>
                <View style={styles.actionRow}>
                  <TouchableOpacity
                    style={styles.actionBtn}
                    onPress={() => void handleCopy(scriptKey, item.videoScript60s)}
                    accessibilityRole="button"
                  >
                    <Ionicons
                      name={
                        copiedKey === scriptKey
                          ? 'checkmark-circle'
                          : 'copy-outline'
                      }
                      size={15}
                      color={
                        copiedKey === scriptKey ? THEME.success : THEME.accent
                      }
                    />
                    <Text
                      style={styles.actionBtnText}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      {copiedKey === scriptKey
                        ? t.history.copied
                        : t.history.copyScript}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.actionBtn,
                      styles.audioBtn,
                      isVideoActive && styles.audioBtnActive
                    ]}
                    onPress={() =>
                      void speech.playOrTogglePause(
                        videoAudioKey,
                        item.videoScript60s,
                        item.outputLanguage,
                        voicePreference.gender,
                        voicePreference
                      )
                    }
                    disabled={videoAudioCtrl.loading}
                    accessibilityRole="button"
                  >
                    {videoAudioCtrl.loading ? (
                      <ActivityIndicator size="small" color={THEME.white} />
                    ) : (
                      <Ionicons
                        name={videoAudioCtrl.icon}
                        size={15}
                        color={isVideoActive ? THEME.white : THEME.accent}
                      />
                    )}
                    <Text
                      style={[
                        styles.actionBtnText,
                        isVideoActive && styles.actionBtnTextActive
                      ]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      {videoAudioCtrl.label}
                    </Text>
                  </TouchableOpacity>

                  {isVideoActive && showStop ? (
                    <TouchableOpacity
                      style={styles.stopBtn}
                      onPress={() => void speech.stop()}
                      accessibilityRole="button"
                      accessibilityLabel={t.result.stopBtn}
                    >
                      <Ionicons name="stop" size={14} color={THEME.danger} />
                    </TouchableOpacity>
                  ) : null}

                  {item.inputType === 'video' ? (
                    <TouchableOpacity
                      style={[
                        styles.actionBtn,
                        styles.createVideoBtn,
                        dubbedVideo.isCreating && styles.createVideoBtnBusy
                      ]}
                      onPress={() => void dubbedVideo.handleCreateVideo(false)}
                      disabled={dubbedVideo.isCreating}
                      accessibilityRole="button"
                      accessibilityLabel={t.result.createVideoBtn}
                    >
                      {dubbedVideo.isCreating ? (
                        <ActivityIndicator
                          size="small"
                          color={THEME.secondaryText}
                        />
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
                        minimumFontScale={0.78}
                      >
                        {dubbedVideo.isCreating
                          ? t.result.creatingVideoBtn
                          : t.result.createVideoBtn}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>

                <View style={styles.actionRow}>
                  <TouchableOpacity
                    style={[
                      styles.actionBtn,
                      styles.saveBtn,
                      savedKey === videoPhotoKey && styles.saveBtnSuccess
                    ]}
                    onPress={() =>
                      void handleSaveToPhotos(
                        videoPhotoKey,
                        'script',
                        item.videoScript60s,
                        item.outputLanguage
                      )
                    }
                    disabled={isBusyExporting}
                    accessibilityRole="button"
                  >
                    {savingKey === videoPhotoKey ? (
                      <ActivityIndicator size="small" color={THEME.accent} />
                    ) : (
                      <Ionicons
                        name={
                          savedKey === videoPhotoKey
                            ? 'checkmark-circle'
                            : 'download-outline'
                        }
                        size={15}
                        color={
                          savedKey === videoPhotoKey
                            ? THEME.success
                            : THEME.accent
                        }
                      />
                    )}
                    <Text
                      style={[
                        styles.actionBtnText,
                        savedKey === videoPhotoKey && styles.saveBtnTextSuccess
                      ]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      {savingKey === videoPhotoKey
                        ? t.result.downloadingBtn
                        : savedKey === videoPhotoKey
                          ? t.result.savedToPhotosBtn
                          : t.history.saveMp4Btn}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.mp3Btn}
                    onPress={() =>
                      void handleExportMp3(
                        videoMp3Key,
                        'script',
                        item.videoScript60s,
                        item.outputLanguage
                      )
                    }
                    disabled={isBusyExporting}
                    accessibilityRole="button"
                  >
                    {exportingMp3Key === videoMp3Key ? (
                      <ActivityIndicator size="small" color={THEME.textSecondary} />
                    ) : (
                      <Ionicons
                        name="download-outline"
                        size={15}
                        color={THEME.textPrimary}
                      />
                    )}
                    <Text
                      style={styles.mp3BtnText}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      {t.result.mp3SecondaryBtn}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {item.inputType === 'video' ? (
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
            </View>

            {/* Section 2: Social Media Post */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <Ionicons name="share-social" size={16} color={THEME.accent} />
                <Text style={styles.sectionTitle} numberOfLines={1}>
                  {t.result.socialCardTitle}
                </Text>
              </View>

              <SocialPostView postText={item.socialPost} />

              <View style={styles.actionStack}>
                <View style={styles.actionRow}>
                  <TouchableOpacity
                    style={styles.actionBtn}
                    onPress={() =>
                      void handleCopy(
                        postKey,
                        formatSocialPostForCopy(item.socialPost)
                      )
                    }
                    accessibilityRole="button"
                  >
                    <Ionicons
                      name={
                        copiedKey === postKey
                          ? 'checkmark-circle'
                          : 'copy-outline'
                      }
                      size={15}
                      color={
                        copiedKey === postKey ? THEME.success : THEME.accent
                      }
                    />
                    <Text
                      style={styles.actionBtnText}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      {copiedKey === postKey
                        ? t.history.copied
                        : t.history.copyPost}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.actionBtn,
                      styles.audioBtn,
                      isSocialActive && styles.audioBtnActive
                    ]}
                    onPress={() =>
                      void speech.playOrTogglePause(
                        socialAudioKey,
                        item.socialPost,
                        item.outputLanguage,
                        voicePreference.gender,
                        voicePreference
                      )
                    }
                    disabled={socialAudioCtrl.loading}
                    accessibilityRole="button"
                  >
                    {socialAudioCtrl.loading ? (
                      <ActivityIndicator size="small" color={THEME.white} />
                    ) : (
                      <Ionicons
                        name={socialAudioCtrl.icon}
                        size={15}
                        color={isSocialActive ? THEME.white : THEME.accent}
                      />
                    )}
                    <Text
                      style={[
                        styles.actionBtnText,
                        isSocialActive && styles.actionBtnTextActive
                      ]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      {socialAudioCtrl.label}
                    </Text>
                  </TouchableOpacity>

                  {isSocialActive && showStop ? (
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

                <View style={styles.actionRow}>
                  <TouchableOpacity
                    style={[
                      styles.actionBtn,
                      styles.saveBtn,
                      savedKey === socialPhotoKey && styles.saveBtnSuccess
                    ]}
                    onPress={() =>
                      void handleSaveToPhotos(
                        socialPhotoKey,
                        'social',
                        item.socialPost,
                        item.outputLanguage
                      )
                    }
                    disabled={isBusyExporting}
                    accessibilityRole="button"
                  >
                    {savingKey === socialPhotoKey ? (
                      <ActivityIndicator size="small" color={THEME.accent} />
                    ) : (
                      <Ionicons
                        name={
                          savedKey === socialPhotoKey
                            ? 'checkmark-circle'
                            : 'download-outline'
                        }
                        size={15}
                        color={
                          savedKey === socialPhotoKey
                            ? THEME.success
                            : THEME.accent
                        }
                      />
                    )}
                    <Text
                      style={[
                        styles.actionBtnText,
                        savedKey === socialPhotoKey && styles.saveBtnTextSuccess
                      ]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      {savingKey === socialPhotoKey
                        ? t.result.downloadingBtn
                        : savedKey === socialPhotoKey
                          ? t.result.savedToPhotosBtn
                          : t.history.saveMp4Btn}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.mp3Btn}
                    onPress={() =>
                      void handleExportMp3(
                        socialMp3Key,
                        'social',
                        item.socialPost,
                        item.outputLanguage
                      )
                    }
                    disabled={isBusyExporting}
                    accessibilityRole="button"
                  >
                    {exportingMp3Key === socialMp3Key ? (
                      <ActivityIndicator size="small" color={THEME.textSecondary} />
                    ) : (
                      <Ionicons
                        name="download-outline"
                        size={15}
                        color={THEME.textPrimary}
                      />
                    )}
                    <Text
                      style={styles.mp3BtnText}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      {t.result.mp3SecondaryBtn}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            {/* Footer Delete action */}
            <TouchableOpacity
              style={styles.deleteBtn}
              onPress={handleConfirmDelete}
              accessibilityRole="button"
            >
              <Ionicons name="trash-outline" size={16} color={THEME.danger} />
              <Text
                style={styles.deleteBtnText}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
              >
                {t.history.delete}
              </Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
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
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: THEME.border,
    height: '92%',
    overflow: 'hidden'
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 12,
    backgroundColor: THEME.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: THEME.border,
    gap: 12
  },
  headerTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2
  },
  modalTitle: {
    color: THEME.textPrimary,
    fontSize: 17,
    fontWeight: '800'
  },
  modalTimestamp: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600'
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  scroll: {
    flex: 1
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
    gap: 14
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8
  },
  metaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4
  },
  metaPillText: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '600'
  },
  styleMetaPill: {
    backgroundColor: THEME.primarySoft,
    borderColor: THEME.primarySoftBorder
  },
  styleMetaText: {
    color: THEME.primaryText,
    fontSize: 12,
    fontWeight: '700'
  },
  voiceToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.border,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8
  },
  voiceToggleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
    minWidth: 0
  },
  voiceToggleText: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1
  },
  savedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: THEME.successSoft,
    borderWidth: 1,
    borderColor: THEME.successSoftBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  savedBannerText: {
    color: THEME.successText,
    fontSize: 12,
    fontWeight: '700',
    flex: 1
  },
  fallbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: THEME.warningSoft,
    borderWidth: 1,
    borderColor: THEME.warningSoftBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  fallbackBannerText: {
    color: THEME.warningText,
    fontSize: 12,
    flex: 1,
    lineHeight: 17
  },
  sectionCard: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 14,
    gap: 12
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7
  },
  sectionTitle: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '800',
    flex: 1
  },
  actionStack: {
    gap: 8,
    marginTop: 2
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
    minHeight: 40
  },
  actionBtnText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1
  },
  actionBtnTextActive: {
    color: THEME.white
  },
  audioBtn: {
    borderColor: THEME.primarySoftBorder,
    backgroundColor: THEME.primarySoft
  },
  audioBtnActive: {
    backgroundColor: THEME.primary,
    borderColor: THEME.primary
  },
  createVideoBtn: {
    borderColor: THEME.secondaryBright,
    backgroundColor: THEME.secondarySoftStrong
  },
  createVideoBtnBusy: {
    opacity: 0.75
  },
  createVideoBtnText: {
    color: THEME.secondaryText,
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1
  },
  stopBtn: {
    width: 40,
    height: 40,
    borderRadius: 11,
    backgroundColor: THEME.dangerSoft,
    borderWidth: 1,
    borderColor: THEME.dangerSoftBorder,
    alignItems: 'center',
    justifyContent: 'center'
  },
  saveBtn: {
    borderColor: THEME.primarySoftBorder,
    backgroundColor: THEME.primarySoft
  },
  saveBtnSuccess: {
    borderColor: THEME.successSoftBorder,
    backgroundColor: THEME.successSoft
  },
  saveBtnTextSuccess: {
    color: THEME.successText
  },
  mp3Btn: {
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
    minHeight: 40
  },
  mp3BtnText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1
  },
  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: THEME.dangerSoft,
    borderWidth: 1,
    borderColor: THEME.dangerSoftBorder,
    borderRadius: 12,
    paddingVertical: 12,
    marginTop: 2
  },
  deleteBtnText: {
    color: THEME.danger,
    fontSize: 14,
    fontWeight: '700'
  }
});
