import { useCallback, useEffect, useState } from 'react';
import { Alert, Linking } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { getStrings } from '../i18n/strings';
import { OutputLanguage, UiLanguage, VoicePreference } from '../types/models';
import { VoiceScriptApiClient } from './apiClient';
import {
  AudioExportError,
  formatAudioExportErrorMessage
} from './audioExportService';
import {
  getAvailableSourceVideo,
  saveSourceVideoForScript
} from './sourceVideoStore';
import { validateSelectedVideo } from './videoUploadHelpers';
import {
  DubbedVideoAsset,
  renderDubbedVideoFile,
  saveDubbedVideoToPhotos,
  shareDubbedVideo,
  VoiceoverRenderStage
} from './videoVoiceoverExport';

interface UseDubbedVideoCreatorParams {
  api: VoiceScriptApiClient;
  scriptId: string;
  scriptText: string;
  outputLanguage: OutputLanguage;
  voicePreference: VoicePreference;
  uiLang: UiLanguage;
  onOpenUpgrade: () => void;
}

export function useDubbedVideoCreator({
  api,
  scriptId,
  scriptText,
  outputLanguage,
  voicePreference,
  uiLang,
  onOpenUpgrade
}: UseDubbedVideoCreatorParams) {
  const t = getStrings(uiLang);
  const [stage, setStage] = useState<VoiceoverRenderStage>('idle');
  const [dubbedVideo, setDubbedVideo] = useState<DubbedVideoAsset | null>(null);
  const [savingToPhotos, setSavingToPhotos] = useState(false);
  const [savedToPhotos, setSavedToPhotos] = useState(false);
  const [sharingVideo, setSharingVideo] = useState(false);

  const isCreating =
    stage === 'picking_video' ||
    stage === 'synthesizing_tts' ||
    stage === 'merging_video';

  const reset = useCallback(() => {
    setStage('idle');
    setDubbedVideo(null);
    setSavingToPhotos(false);
    setSavedToPhotos(false);
    setSharingVideo(false);
  }, []);

  useEffect(() => {
    reset();
  }, [scriptId, reset]);

  const pickSourceVideoFromLibrary = useCallback(async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(t.home.videoPermissionTitle, t.home.videoPermissionBody, [
        { text: t.home.cancelBtn, style: 'cancel' },
        {
          text: t.home.openSettingsBtn,
          onPress: () => {
            void Linking.openSettings();
          }
        }
      ]);
      return null;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      allowsEditing: false,
      videoExportPreset: ImagePicker.VideoExportPreset.MediumQuality
    });

    if (result.canceled || !result.assets || result.assets.length === 0) {
      return null;
    }

    const asset = result.assets[0];
    const validation = validateSelectedVideo({
      fileSize: asset.fileSize,
      durationSeconds: 0,
      maxDurationSeconds: 0,
      mimeType: asset.mimeType,
      fileName: asset.fileName,
      uri: asset.uri
    });

    if (!validation.valid) {
      Alert.alert(
        t.result.createVideoErrorTitle,
        validation.reason === 'too_large'
          ? t.home.videoTooLarge
          : t.home.videoUnsupportedFormat
      );
      return null;
    }

    const picked = {
      uri: asset.uri,
      mimeType: asset.mimeType,
      fileName: asset.fileName
    };
    await saveSourceVideoForScript(scriptId, picked);
    return picked;
  }, [scriptId, t.home, t.result.createVideoErrorTitle]);

  const handleCreateVideo = useCallback(
    async (forceRepick = false) => {
      if (isCreating) return;
      setSavedToPhotos(false);
      setStage('picking_video');

      try {
        let source = forceRepick
          ? null
          : await getAvailableSourceVideo(scriptId);

        if (!source) {
          const picked = await pickSourceVideoFromLibrary();
          if (!picked) {
            setStage(dubbedVideo ? 'done' : 'idle');
            return;
          }
          source = {
            ...picked,
            savedAt: new Date().toISOString()
          };
        }

        const rendered = await renderDubbedVideoFile({
          api,
          scriptId,
          scriptText,
          outputLanguage,
          voicePreference,
          sourceVideo: source,
          onStageChange: setStage
        });

        setDubbedVideo(rendered);
      } catch (err: unknown) {
        setStage(dubbedVideo ? 'done' : 'idle');
        if (err instanceof AudioExportError && err.code === 'PRO_REQUIRED') {
          onOpenUpgrade();
          return;
        }
        if (
          err instanceof AudioExportError &&
          err.serverCode === 'INSUFFICIENT_CREDITS'
        ) {
          Alert.alert(t.result.createVideoErrorTitle, err.message, [
            { text: t.home.cancelBtn, style: 'cancel' },
            { text: t.home.upgradeNow, onPress: onOpenUpgrade }
          ]);
          return;
        }
        Alert.alert(
          t.result.createVideoErrorTitle,
          formatAudioExportErrorMessage(
            err,
            uiLang,
            t.result.createVideoErrorBody
          )
        );
      }
    },
    [
      api,
      dubbedVideo,
      isCreating,
      onOpenUpgrade,
      outputLanguage,
      pickSourceVideoFromLibrary,
      scriptId,
      scriptText,
      t.result.createVideoErrorBody,
      t.result.createVideoErrorTitle,
      uiLang,
      voicePreference
    ]
  );

  const handleSaveToPhotos = useCallback(async () => {
    if (!dubbedVideo || savingToPhotos || sharingVideo) return;
    setSavingToPhotos(true);
    try {
      await saveDubbedVideoToPhotos(dubbedVideo);
      setSavedToPhotos(true);
    } catch (err: unknown) {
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
      setSavingToPhotos(false);
    }
  }, [
    dubbedVideo,
    savingToPhotos,
    sharingVideo,
    t.home.cancelBtn,
    t.home.openSettingsBtn,
    t.result.downloadErrorBody,
    t.result.downloadErrorTitle,
    t.result.photosAddPermissionBody,
    t.result.photosAddPermissionTitle,
    uiLang
  ]);

  const handleShareVideo = useCallback(async () => {
    if (!dubbedVideo || savingToPhotos || sharingVideo) return;
    setSharingVideo(true);
    try {
      await shareDubbedVideo(dubbedVideo, t.result.shareDubbedDialogTitle);
    } catch (err: unknown) {
      if (
        err instanceof AudioExportError &&
        err.code === 'SHARING_UNAVAILABLE'
      ) {
        Alert.alert(
          t.result.createVideoErrorTitle,
          t.result.downloadUnavailableBody
        );
        return;
      }
      Alert.alert(
        t.result.createVideoErrorTitle,
        formatAudioExportErrorMessage(err, uiLang, t.result.createVideoErrorBody)
      );
    } finally {
      setSharingVideo(false);
    }
  }, [
    dubbedVideo,
    savingToPhotos,
    sharingVideo,
    t.result.createVideoErrorBody,
    t.result.createVideoErrorTitle,
    t.result.downloadUnavailableBody,
    t.result.shareDubbedDialogTitle,
    uiLang
  ]);

  return {
    stage,
    isCreating,
    dubbedVideo,
    savingToPhotos,
    savedToPhotos,
    sharingVideo,
    handleCreateVideo,
    handleSaveToPhotos,
    handleShareVideo,
    reset
  };
}
