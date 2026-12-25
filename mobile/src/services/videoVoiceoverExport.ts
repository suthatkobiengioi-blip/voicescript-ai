import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { OutputLanguage, VoicePreference } from '../types/models';
import { ApiClientError, VoiceScriptApiClient } from './apiClient';
import { AudioExportError } from './audioExportService';
import { prepareTextForTts } from './speechHelpers';

export type VoiceoverRenderStage =
  | 'idle'
  | 'picking_video'
  | 'synthesizing_tts'
  | 'merging_video'
  | 'done';

export interface DubbedVideoAsset {
  localUri: string;
  fileName: string;
  byteLength: number;
  voiceName?: string;
}

export interface RenderDubbedVideoParams {
  api: VoiceScriptApiClient;
  scriptId: string;
  scriptText: string;
  outputLanguage: OutputLanguage;
  voicePreference?: VoicePreference;
  sourceVideo: {
    uri: string;
    mimeType?: string | null;
    fileName?: string | null;
  };
  onStageChange?: (stage: VoiceoverRenderStage) => void;
}

function classifyDubError(err: unknown): AudioExportError {
  if (err instanceof AudioExportError) {
    return err;
  }
  if (err instanceof ApiClientError) {
    if (err.info.code === 'PRO_REQUIRED') {
      return new AudioExportError(
        'PRO_REQUIRED',
        err.info.message,
        err.status,
        err.info.code
      );
    }
    return new AudioExportError(
      'SERVER_ERROR',
      err.info.message || 'Server error while rendering video.',
      err.status,
      err.info.code
    );
  }
  if (
    err instanceof Error &&
    (err.name === 'AbortError' || /abort|timed?\s*out/i.test(err.message))
  ) {
    return new AudioExportError('NETWORK_TIMEOUT', err.message || 'Timeout');
  }
  return new AudioExportError(
    'FETCH_FAILED',
    err instanceof Error && err.message
      ? err.message
      : 'Failed to create voiceover video.'
  );
}

/**
 * Orchestrates creating a new dubbed MP4 video from the user's source video + AI voiceover:
 * 1) Strips script section headers (`[HOOK ...]`, etc.) via `prepareTextForTts`
 * 2) Uploads source video + voice options to `POST /api/video/render-with-voiceover`
 * 3) Transitions UI progress cleanly from TTS/upload -> ffmpeg merge -> ready MP4 file in local cache
 */
export async function renderDubbedVideoFile(
  params: RenderDubbedVideoParams
): Promise<DubbedVideoAsset> {
  const cleanedText = prepareTextForTts(params.scriptText);
  if (!cleanedText) {
    throw new AudioExportError('EMPTY_TEXT', 'Script text is empty.');
  }

  const voiceTier = params.voicePreference?.tier ?? 'standard';
  const voiceGender = params.voicePreference?.gender ?? 'female';
  const voiceRegion =
    voiceTier === 'pro'
      ? (params.voicePreference?.region ?? 'north')
      : undefined;

  params.onStageChange?.('synthesizing_tts');

  let movedToMerging = false;
  const mergeFallbackTimer = setTimeout(() => {
    if (!movedToMerging) {
      movedToMerging = true;
      params.onStageChange?.('merging_video');
    }
  }, 4500);

  let rendered;
  try {
    rendered = await params.api.renderVideoWithVoiceover({
      videoUri: params.sourceVideo.uri,
      mimeType: params.sourceVideo.mimeType,
      fileName: params.sourceVideo.fileName,
      scriptId: params.scriptId,
      text: cleanedText,
      language: params.outputLanguage,
      voiceGender,
      voiceTier: params.voicePreference ? voiceTier : undefined,
      voiceRegion,
      onUploadProgress: (loaded, total) => {
        if (total > 0 && loaded >= total && !movedToMerging) {
          movedToMerging = true;
          params.onStageChange?.('merging_video');
        }
      }
    });
  } catch (err: unknown) {
    throw classifyDubError(err);
  } finally {
    clearTimeout(mergeFallbackTimer);
  }

  const safeId = params.scriptId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
  const fileName = `toorex-video-${params.outputLanguage}-${safeId || 'dub'}.mp4`;

  if (Platform.OS === 'web') {
    const blob = new Blob([rendered.videoBytes.slice().buffer], {
      type: 'video/mp4'
    });
    const blobUrl = URL.createObjectURL(blob);
    params.onStageChange?.('done');
    return {
      localUri: blobUrl,
      fileName,
      byteLength: rendered.videoBytes.byteLength,
      voiceName: rendered.voiceName
    };
  }

  const outputFile = new File(Paths.cache, `${Date.now()}-${fileName}`);
  await outputFile.write(rendered.videoBytes);
  params.onStageChange?.('done');

  return {
    localUri: outputFile.uri,
    fileName,
    byteLength: rendered.videoBytes.byteLength,
    voiceName: rendered.voiceName
  };
}

/**
 * Saves a rendered local dubbed MP4 video directly into Photos (iOS) / Gallery (Android).
 */
export async function saveDubbedVideoToPhotos(
  asset: DubbedVideoAsset
): Promise<void> {
  if (Platform.OS === 'web') {
    const anchor = document.createElement('a');
    anchor.href = asset.localUri;
    anchor.download = asset.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return;
  }

  let permGranted: boolean;
  try {
    const perm = await MediaLibrary.requestPermissionsAsync(true);
    permGranted = Boolean(perm.granted);
  } catch (err: unknown) {
    throw new AudioExportError(
      'MEDIA_SAVE_FAILED',
      err instanceof Error ? err.message : 'Failed to request Photos permission.'
    );
  }

  if (!permGranted) {
    throw new AudioExportError(
      'PERMISSION_DENIED',
      'Photo library save permission was denied.'
    );
  }

  try {
    await MediaLibrary.Asset.create(asset.localUri);
  } catch (err: unknown) {
    throw new AudioExportError(
      'MEDIA_SAVE_FAILED',
      err instanceof Error
        ? err.message
        : 'Failed to write dubbed MP4 to Photos.'
    );
  }
}

/**
 * Opens the native iOS / Android share sheet for a rendered dubbed MP4 video.
 */
export async function shareDubbedVideo(
  asset: DubbedVideoAsset,
  dialogTitle: string
): Promise<void> {
  if (Platform.OS === 'web') {
    await saveDubbedVideoToPhotos(asset);
    return;
  }

  const canShare = await Sharing.isAvailableAsync();
  if (!canShare) {
    throw new AudioExportError(
      'SHARING_UNAVAILABLE',
      'Sharing is not available on this device.'
    );
  }

  await Sharing.shareAsync(asset.localUri, {
    mimeType: 'video/mp4',
    UTI: 'public.mpeg-4',
    dialogTitle
  });
}
