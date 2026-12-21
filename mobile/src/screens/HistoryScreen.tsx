import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Linking,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { AdSlotInlineCard } from '../components/AdSlotInlineCard';
import { ProVoiceSelector } from '../components/ProVoiceSelector';
import { SocialPostView } from '../components/SocialPostView';
import { VideoScriptView } from '../components/VideoScriptView';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { shouldShowInlineHistoryAd } from '../services/adService';
import { VoiceScriptApiClient } from '../services/apiClient';
import {
  AudioExportError,
  exportAndShareTtsAudio,
  formatAudioExportErrorMessage,
  saveTtsAudioToPhotos
} from '../services/audioExportService';
import { formatSeconds } from '../services/quotaHelpers';
import { formatSocialPostForCopy } from '../services/scriptFormatHelpers';
import { TtsAudioSection } from '../services/speechHelpers';
import { useSpeechPlayer } from '../services/useSpeechPlayer';
import { getWritingStyleLabel } from '../services/writingStyleHelpers';
import {
  GeneratedScriptItem,
  OutputLanguage,
  QuotaSnapshot,
  UiLanguage,
  VoicePreference
} from '../types/models';

interface HistoryScreenProps {
  api: VoiceScriptApiClient;
  quota: QuotaSnapshot;
  items: GeneratedScriptItem[];
  uiLang: UiLanguage;
  isPro: boolean;
  voicePreference: VoicePreference;
  onChangeVoicePreference: (next: VoicePreference) => void;
  onOpenUpgrade: () => void;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenItem: (item: GeneratedScriptItem) => void;
  onDeleteItem: (id: string) => void;
}

export function HistoryScreen({
  api,
  quota,
  items,
  uiLang,
  isPro,
  voicePreference,
  onChangeVoicePreference,
  onOpenUpgrade,
  refreshing,
  onRefresh,
  onOpenItem,
  onDeleteItem
}: HistoryScreenProps) {
  const t = getStrings(uiLang);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [exportingMp3Key, setExportingMp3Key] = useState<string | null>(null);
  const [savedToastVisible, setSavedToastVisible] = useState(false);
  const speech = useSpeechPlayer(api, { onProRequired: onOpenUpgrade });

  const isBusyExporting = savingKey !== null || exportingMp3Key !== null;

  const handleQuickCopy = async (key: string, text: string) => {
    await Clipboard.setStringAsync(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleVoiceChange = (next: VoicePreference) => {
    void speech.stop();
    onChangeVoicePreference(next);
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

  const handleOpenItem = (item: GeneratedScriptItem) => {
    void speech.stop();
    onOpenItem(item);
  };

  const confirmDelete = (id: string) => {
    Alert.alert(t.history.deleteConfirmTitle, t.history.deleteConfirmBody, [
      { text: t.history.cancel, style: 'cancel' },
      {
        text: t.history.delete,
        style: 'destructive',
        onPress: () => {
          void speech.stop();
          onDeleteItem(id);
        }
      }
    ]);
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{t.history.title}</Text>

      {savedToastVisible ? (
        <View style={styles.savedBanner}>
          <Ionicons name="checkmark-circle" size={15} color={THEME.success} />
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

      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={
          items.length > 0 ? (
            <ProVoiceSelector
              uiLang={uiLang}
              isPro={isPro}
              voicePreference={voicePreference}
              onChangeVoicePreference={handleVoiceChange}
              onOpenUpgrade={onOpenUpgrade}
              compact
            />
          ) : undefined
        }
        contentContainerStyle={
          items.length === 0 ? styles.emptyList : styles.listContent
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={THEME.accent}
          />
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons
              name="document-text-outline"
              size={44}
              color={THEME.textMuted}
            />
            <Text style={styles.emptyTitle}>{t.history.emptyTitle}</Text>
            <Text style={styles.emptySubtitle}>{t.history.emptySubtitle}</Text>
          </View>
        }
        renderItem={({ item, index }) => {
          const showInlineAfter =
            index === 0 && shouldShowInlineHistoryAd(quota, items.length);
          const scriptKey = `${item.id}:script`;
          const postKey = `${item.id}:post`;
          const videoAudioKey = `${item.id}:audio:video`;
          const socialAudioKey = `${item.id}:audio:social`;
          const dateStr = new Date(item.createdAt).toLocaleString();

          const isVideoActive = speech.activeId === videoAudioKey;
          const isSocialActive = speech.activeId === socialAudioKey;
          const isCardAudioActive = isVideoActive || isSocialActive;
          const isCardPlaying = isCardAudioActive && speech.status === 'playing';
          const isCardPaused = isCardAudioActive && speech.status === 'paused';

          const getAudioChipState = (active: boolean, idleLabel: string) => {
            if (active && speech.status === 'loading') {
              return {
                loading: true,
                icon: 'volume-high-outline' as keyof typeof Ionicons.glyphMap,
                label: t.result.loadingAudioBtn,
                highlighted: true
              };
            }
            if (active && speech.status === 'playing') {
              return {
                loading: false,
                icon: (speech.canPause ? 'pause' : 'stop') as keyof typeof Ionicons.glyphMap,
                label: speech.canPause ? t.result.pauseBtn : t.result.stopBtn,
                highlighted: true
              };
            }
            if (active && speech.status === 'paused') {
              return {
                loading: false,
                icon: 'play' as keyof typeof Ionicons.glyphMap,
                label: t.result.resumeBtn,
                highlighted: true
              };
            }
            return {
              loading: false,
              icon: 'volume-high-outline' as keyof typeof Ionicons.glyphMap,
              label: idleLabel,
              highlighted: false
            };
          };

          const videoChip = getAudioChipState(isVideoActive, t.history.listenScript);
          const socialChip = getAudioChipState(isSocialActive, t.history.listenPost);
          const showStopChip = (isCardPlaying && speech.canPause) || isCardPaused;

          return (
            <>
              <TouchableOpacity
                style={styles.card}
                onPress={() => handleOpenItem(item)}
                activeOpacity={0.85}
              >
              <View style={styles.cardTop}>
                <View style={styles.badges}>
                  <Text style={styles.langBadge}>
                    {item.outputLanguage.toUpperCase()}
                  </Text>
                  <View style={styles.styleBadge}>
                    <Text style={styles.styleBadgeText} numberOfLines={1}>
                      {getWritingStyleLabel(item.writingStyle, uiLang)}
                    </Text>
                  </View>
                  <Text style={styles.dateText}>
                    {dateStr} •{' '}
                    {item.inputType === 'text'
                      ? t.result.badgeText
                      : item.inputType === 'image'
                        ? t.result.badgeImage
                        : formatSeconds(item.durationSeconds)}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => confirmDelete(item.id)}
                  hitSlop={8}
                >
                  <Ionicons
                    name="trash-outline"
                    size={18}
                    color={THEME.textMuted}
                  />
                </TouchableOpacity>
              </View>

              <VideoScriptView
                scriptText={item.videoScript60s}
                outputLanguage={item.outputLanguage}
                compact
              />

              <SocialPostView
                postText={item.socialPost}
                compact
                compactLabel={
                  uiLang === 'vi' ? 'BÀI ĐĂNG MẠNG XÃ HỘI' : 'SOCIAL POST'
                }
              />

              <View style={styles.copyRow}>
                <TouchableOpacity
                  style={styles.copyChip}
                  onPress={() => handleQuickCopy(scriptKey, item.videoScript60s)}
                >
                  <Ionicons
                    name={copiedKey === scriptKey ? 'checkmark' : 'copy-outline'}
                    size={14}
                    color={THEME.accent}
                  />
                  <Text style={styles.copyChipText} numberOfLines={1}>
                    {copiedKey === scriptKey
                      ? t.history.copied
                      : t.history.copyScript}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.copyChip}
                  onPress={() =>
                    handleQuickCopy(
                      postKey,
                      formatSocialPostForCopy(item.socialPost)
                    )
                  }
                >
                  <Ionicons
                    name={copiedKey === postKey ? 'checkmark' : 'copy-outline'}
                    size={14}
                    color={THEME.accent}
                  />
                  <Text style={styles.copyChipText} numberOfLines={1}>
                    {copiedKey === postKey
                      ? t.history.copied
                      : t.history.copyPost}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.audioPairRow}>
                <TouchableOpacity
                  style={[
                    styles.copyChip,
                    videoChip.highlighted && styles.audioChipActive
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
                >
                  {videoChip.loading ? (
                    <ActivityIndicator size="small" color={THEME.white} />
                  ) : (
                    <Ionicons
                      name={videoChip.icon}
                      size={14}
                      color={videoChip.highlighted ? THEME.white : THEME.accent}
                    />
                  )}
                  <Text
                    style={[
                      styles.copyChipText,
                      videoChip.highlighted && styles.audioChipTextActive
                    ]}
                    numberOfLines={1}
                  >
                    {videoChip.label}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.downloadChip,
                    savingKey === `${item.id}:photo:video` &&
                      styles.downloadChipLoading,
                    savedKey === `${item.id}:photo:video` &&
                      styles.downloadChipSaved
                  ]}
                  onPress={() =>
                    void handleSaveToPhotos(
                      `${item.id}:photo:video`,
                      'script',
                      item.videoScript60s,
                      item.outputLanguage
                    )
                  }
                  disabled={isBusyExporting}
                  accessibilityRole="button"
                  accessibilityLabel={t.result.downloadBtn}
                >
                  {savingKey === `${item.id}:photo:video` ? (
                    <ActivityIndicator size="small" color={THEME.accent} />
                  ) : (
                    <Ionicons
                      name={
                        savedKey === `${item.id}:photo:video`
                          ? 'checkmark-circle'
                          : 'images-outline'
                      }
                      size={14}
                      color={
                        savedKey === `${item.id}:photo:video`
                          ? THEME.success
                          : THEME.accent
                      }
                    />
                  )}
                  <Text
                    style={[
                      styles.downloadChipText,
                      savedKey === `${item.id}:photo:video` &&
                        styles.downloadChipTextSaved
                    ]}
                    numberOfLines={1}
                  >
                    {savingKey === `${item.id}:photo:video`
                      ? t.result.downloadingBtn
                      : savedKey === `${item.id}:photo:video`
                        ? t.result.savedToPhotosBtn
                        : t.result.downloadShortBtn}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.mp3SubChip,
                    exportingMp3Key === `${item.id}:mp3:video` &&
                      styles.downloadChipLoading
                  ]}
                  onPress={() =>
                    void handleExportMp3(
                      `${item.id}:mp3:video`,
                      'script',
                      item.videoScript60s,
                      item.outputLanguage
                    )
                  }
                  disabled={isBusyExporting}
                  accessibilityRole="button"
                  accessibilityLabel={t.result.shareDialogTitle}
                >
                  {exportingMp3Key === `${item.id}:mp3:video` ? (
                    <ActivityIndicator size="small" color={THEME.textSecondary} />
                  ) : (
                    <Ionicons
                      name="share-outline"
                      size={13}
                      color={THEME.textSecondary}
                    />
                  )}
                  <Text style={styles.mp3SubChipText} numberOfLines={1}>
                    {t.result.mp3SecondaryBtn}
                  </Text>
                </TouchableOpacity>

                {isVideoActive && showStopChip ? (
                  <TouchableOpacity
                    style={styles.stopChip}
                    onPress={() => void speech.stop()}
                    accessibilityLabel={t.result.stopBtn}
                  >
                    <Ionicons name="stop" size={14} color="#FCA5A5" />
                    <Text style={styles.stopChipText} numberOfLines={1}>
                      {t.result.stopBtn}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              <View style={styles.audioPairRow}>
                <TouchableOpacity
                  style={[
                    styles.copyChip,
                    socialChip.highlighted && styles.audioChipActive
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
                >
                  {socialChip.loading ? (
                    <ActivityIndicator size="small" color={THEME.white} />
                  ) : (
                    <Ionicons
                      name={socialChip.icon}
                      size={14}
                      color={socialChip.highlighted ? THEME.white : THEME.accent}
                    />
                  )}
                  <Text
                    style={[
                      styles.copyChipText,
                      socialChip.highlighted && styles.audioChipTextActive
                    ]}
                    numberOfLines={1}
                  >
                    {socialChip.label}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.downloadChip,
                    savingKey === `${item.id}:photo:social` &&
                      styles.downloadChipLoading,
                    savedKey === `${item.id}:photo:social` &&
                      styles.downloadChipSaved
                  ]}
                  onPress={() =>
                    void handleSaveToPhotos(
                      `${item.id}:photo:social`,
                      'social',
                      item.socialPost,
                      item.outputLanguage
                    )
                  }
                  disabled={isBusyExporting}
                  accessibilityRole="button"
                  accessibilityLabel={t.result.downloadBtn}
                >
                  {savingKey === `${item.id}:photo:social` ? (
                    <ActivityIndicator size="small" color={THEME.accent} />
                  ) : (
                    <Ionicons
                      name={
                        savedKey === `${item.id}:photo:social`
                          ? 'checkmark-circle'
                          : 'images-outline'
                      }
                      size={14}
                      color={
                        savedKey === `${item.id}:photo:social`
                          ? THEME.success
                          : THEME.accent
                      }
                    />
                  )}
                  <Text
                    style={[
                      styles.downloadChipText,
                      savedKey === `${item.id}:photo:social` &&
                        styles.downloadChipTextSaved
                    ]}
                    numberOfLines={1}
                  >
                    {savingKey === `${item.id}:photo:social`
                      ? t.result.downloadingBtn
                      : savedKey === `${item.id}:photo:social`
                        ? t.result.savedToPhotosBtn
                        : t.result.downloadShortBtn}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.mp3SubChip,
                    exportingMp3Key === `${item.id}:mp3:social` &&
                      styles.downloadChipLoading
                  ]}
                  onPress={() =>
                    void handleExportMp3(
                      `${item.id}:mp3:social`,
                      'social',
                      item.socialPost,
                      item.outputLanguage
                    )
                  }
                  disabled={isBusyExporting}
                  accessibilityRole="button"
                  accessibilityLabel={t.result.shareDialogTitle}
                >
                  {exportingMp3Key === `${item.id}:mp3:social` ? (
                    <ActivityIndicator size="small" color={THEME.textSecondary} />
                  ) : (
                    <Ionicons
                      name="share-outline"
                      size={13}
                      color={THEME.textSecondary}
                    />
                  )}
                  <Text style={styles.mp3SubChipText} numberOfLines={1}>
                    {t.result.mp3SecondaryBtn}
                  </Text>
                </TouchableOpacity>

                {isSocialActive && showStopChip ? (
                  <TouchableOpacity
                    style={styles.stopChip}
                    onPress={() => void speech.stop()}
                    accessibilityLabel={t.result.stopBtn}
                  >
                    <Ionicons name="stop" size={14} color="#FCA5A5" />
                    <Text style={styles.stopChipText} numberOfLines={1}>
                      {t.result.stopBtn}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              </TouchableOpacity>
              {showInlineAfter ? (
                <View style={styles.inlineAdSpacing}>
                  <AdSlotInlineCard
                    quota={quota}
                    uiLang={uiLang}
                    onPressUpgrade={onOpenUpgrade}
                  />
                </View>
              ) : null}
            </>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.bg,
    paddingHorizontal: 18,
    paddingTop: 12
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 22,
    fontWeight: '800',
    marginBottom: 12
  },
  listContent: {
    gap: 12,
    paddingBottom: 24
  },
  inlineAdSpacing: {
    marginTop: 12
  },
  emptyList: {
    flexGrow: 1,
    justifyContent: 'center'
  },
  emptyBox: {
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 24
  },
  emptyTitle: {
    color: THEME.textPrimary,
    fontSize: 17,
    fontWeight: '700'
  },
  emptySubtitle: {
    color: THEME.textSecondary,
    fontSize: 13,
    textAlign: 'center'
  },
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.border,
    padding: 14,
    gap: 10
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8
  },
  badges: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1
  },
  langBadge: {
    backgroundColor: THEME.surfaceElevated,
    color: THEME.accent,
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6
  },
  styleBadge: {
    backgroundColor: 'rgba(99, 102, 241, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(99, 102, 241, 0.45)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6
  },
  styleBadgeText: {
    color: THEME.textPrimary,
    fontSize: 10,
    fontWeight: '700'
  },
  dateText: {
    color: THEME.textMuted,
    fontSize: 11,
    flexShrink: 1
  },
  copyRow: {
    flexDirection: 'row',
    gap: 8
  },
  audioPairRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8
  },
  downloadChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.4)',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10
  },
  downloadChipLoading: {
    opacity: 0.75
  },
  downloadChipSaved: {
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderColor: 'rgba(16, 185, 129, 0.5)'
  },
  downloadChipText: {
    color: THEME.accent,
    fontSize: 12,
    fontWeight: '700'
  },
  downloadChipTextSaved: {
    color: THEME.success
  },
  mp3SubChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 8
  },
  mp3SubChipText: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '700'
  },
  savedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.5)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10
  },
  savedBannerText: {
    color: '#A7F3D0',
    fontSize: 12,
    fontWeight: '700',
    flex: 1
  },
  copyChip: {
    flex: 1,
    minWidth: 110,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 8
  },
  copyChipText: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1
  },
  audioChipActive: {
    backgroundColor: THEME.primary,
    borderColor: THEME.primary
  },
  audioChipTextActive: {
    color: THEME.white
  },
  stopChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.45)',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10
  },
  stopChipText: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '700'
  },
  fallbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.45)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10
  },
  fallbackBannerText: {
    color: '#FDE68A',
    fontSize: 12,
    lineHeight: 16,
    flex: 1
  }
});
