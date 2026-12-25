import React from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../config/theme';
import { getStrings } from '../i18n/strings';
import { formatVideoFileSize } from '../services/videoUploadHelpers';
import {
  DubbedVideoAsset,
  VoiceoverRenderStage
} from '../services/videoVoiceoverExport';
import { UiLanguage } from '../types/models';

interface DubbedVideoStatusCardProps {
  uiLang: UiLanguage;
  stage: VoiceoverRenderStage;
  isCreating: boolean;
  dubbedVideo: DubbedVideoAsset | null;
  savingToPhotos: boolean;
  savedToPhotos: boolean;
  sharingVideo: boolean;
  onSaveToPhotos: () => void;
  onShareVideo: () => void;
  onRecreateWithOtherVideo: () => void;
}

/**
 * Clean inline status card showing AI voiceover video creation progress
 * (TTS generation -> ffmpeg merge -> ready) and 1-tap Save to Photos / Share actions.
 * Uses 100% centralized THEME tokens (Option 3 Royal Blue & Sunset Amber on iOS Light Theme).
 */
export function DubbedVideoStatusCard({
  uiLang,
  stage,
  isCreating,
  dubbedVideo,
  savingToPhotos,
  savedToPhotos,
  sharingVideo,
  onSaveToPhotos,
  onShareVideo,
  onRecreateWithOtherVideo
}: DubbedVideoStatusCardProps) {
  const t = getStrings(uiLang).result;

  if (isCreating) {
    const stageMessage =
      stage === 'picking_video'
        ? t.videoStagePicking
        : stage === 'merging_video'
          ? t.videoStageMerging
          : t.videoStageTts;

    return (
      <View style={styles.progressBox}>
        <ActivityIndicator size="small" color={THEME.primary} />
        <Text style={styles.progressText}>{stageMessage}</Text>
      </View>
    );
  }

  if (!dubbedVideo) {
    return null;
  }

  const sizeLabel = formatVideoFileSize(dubbedVideo.byteLength) ?? 'MP4';

  return (
    <View style={styles.readyCard}>
      <View style={styles.readyHeader}>
        <Ionicons name="checkmark-circle" size={18} color={THEME.success} />
        <View style={styles.readyTitleWrap}>
          <Text style={styles.readyTitle}>{t.videoReadyTitle}</Text>
          <Text style={styles.readySub}>{t.videoReadySub(sizeLabel)}</Text>
        </View>
      </View>

      <View style={styles.readyActionsRow}>
        <TouchableOpacity
          style={[
            styles.saveBtn,
            savedToPhotos && styles.saveBtnDone,
            (savingToPhotos || sharingVideo) && styles.btnBusy
          ]}
          onPress={onSaveToPhotos}
          disabled={savingToPhotos || sharingVideo}
          accessibilityRole="button"
        >
          {savingToPhotos ? (
            <ActivityIndicator size="small" color={THEME.white} />
          ) : (
            <Ionicons
              name={savedToPhotos ? 'checkmark-circle' : 'download-outline'}
              size={15}
              color={THEME.white}
            />
          )}
          <Text
            style={styles.saveBtnText}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
          >
            {savedToPhotos ? t.savedDubbedBtn : t.saveDubbedToPhotosBtn}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.shareBtn,
            (savingToPhotos || sharingVideo) && styles.btnBusy
          ]}
          onPress={onShareVideo}
          disabled={savingToPhotos || sharingVideo}
          accessibilityRole="button"
        >
          {sharingVideo ? (
            <ActivityIndicator size="small" color={THEME.primary} />
          ) : (
            <Ionicons name="share-outline" size={15} color={THEME.primary} />
          )}
          <Text
            style={styles.shareBtnText}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
          >
            {t.shareDubbedVideoBtn}
          </Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        style={styles.recreateLink}
        onPress={onRecreateWithOtherVideo}
        disabled={savingToPhotos || sharingVideo}
        accessibilityRole="button"
      >
        <Ionicons
          name="swap-horizontal-outline"
          size={13}
          color={THEME.textSecondary}
        />
        <Text style={styles.recreateLinkText}>{t.recreateDubbedBtn}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  progressBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: THEME.primarySoft,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  progressText: {
    color: THEME.primaryText,
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
    lineHeight: 17
  },
  readyCard: {
    backgroundColor: THEME.successSoft,
    borderWidth: 1,
    borderColor: THEME.successSoftBorder,
    borderRadius: 12,
    padding: 12,
    gap: 10
  },
  readyHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8
  },
  readyTitleWrap: {
    flex: 1,
    gap: 2
  },
  readyTitle: {
    color: THEME.successText,
    fontSize: 13,
    fontWeight: '800'
  },
  readySub: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17
  },
  readyActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  saveBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: THEME.primary,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 10
  },
  saveBtnDone: {
    backgroundColor: THEME.success
  },
  saveBtnText: {
    color: THEME.white,
    fontSize: 12,
    fontWeight: '700'
  },
  shareBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.primarySoftBorder,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 10
  },
  shareBtnText: {
    color: THEME.primaryText,
    fontSize: 12,
    fontWeight: '700'
  },
  btnBusy: {
    opacity: 0.7
  },
  recreateLink: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    paddingTop: 2
  },
  recreateLinkText: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '600'
  }
});
