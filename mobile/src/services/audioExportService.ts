import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { OutputLanguage, UiLanguage, VoicePreference } from '../types/models';
import { ApiClientError, VoiceScriptApiClient } from './apiClient';
import {
  buildExportAudioFilename,
  buildExportVideoFilename,
  buildLocalTtsCacheFilename,
  buildLocalTtsVideoCacheFilename,
  prepareTextForTts,
  TtsAudioSection,
  TtsVoiceGender
} from './speechHelpers';

export interface ExportTtsAudioParams {
  api: VoiceScriptApiClient;
  text: string;
  outputLanguage: OutputLanguage;
  section: TtsAudioSection;
  voiceGender?: TtsVoiceGender;
  voicePreference?: VoicePreference;
  dialogTitle?: string;
}

export type AudioExportErrorCode =
  | 'EMPTY_TEXT'
  | 'SHARING_UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'PRO_REQUIRED'
  | 'NETWORK_TIMEOUT'
  | 'SERVER_ERROR'
  | 'MEDIA_SAVE_FAILED'
  | 'FETCH_FAILED';

export class AudioExportError extends Error {
  constructor(
    public readonly code: AudioExportErrorCode,
    message: string,
    public readonly httpStatus?: number,
    public readonly serverCode?: string
  ) {
    super(message);
    this.name = 'AudioExportError';
  }
}

/**
 * Formats a clear, diagnostic bilingual error message so users and QA immediately
 * know whether an export failure came from network timeout, backend HTTP status,
 * Photos/Gallery save failure, or device permissions.
 */
export function formatAudioExportErrorMessage(
  err: unknown,
  uiLang: UiLanguage,
  fallbackBody: string
): string {
  if (!(err instanceof AudioExportError)) {
    const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
    return `${fallbackBody}${detail}`;
  }

  switch (err.code) {
    case 'NETWORK_TIMEOUT':
      return uiLang === 'vi'
        ? 'Quá thời gian chờ máy chủ tạo tệp (timeout). Vui lòng kiểm tra mạng và thử lại.'
        : 'Request timed out while preparing the file. Please check your connection and try again.';
    case 'SERVER_ERROR': {
      const statusTag = err.httpStatus ? `HTTP ${err.httpStatus}` : 'Server';
      const codeTag = err.serverCode ? ` / ${err.serverCode}` : '';
      return uiLang === 'vi'
        ? `Máy chủ báo lỗi (${statusTag}${codeTag}): ${err.message}`
        : `Server error (${statusTag}${codeTag}): ${err.message}`;
    }
    case 'MEDIA_SAVE_FAILED':
      return uiLang === 'vi'
        ? `Đã tải xong tệp nhưng không thể lưu vào Thư viện ảnh (${err.message}).`
        : `File downloaded, but saving to Photos/Gallery failed (${err.message}).`;
    case 'FETCH_FAILED':
      return uiLang === 'vi'
        ? `Lỗi kết nối khi tải tệp (${err.message}). Vui lòng kiểm tra mạng và thử lại.`
        : `Connection error while downloading file (${err.message}). Please try again.`;
    default:
      return fallbackBody;
  }
}

function classifyFetchError(err: unknown, defaultMsg: string): AudioExportError {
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
      err.info.message || defaultMsg,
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
    err instanceof Error && err.message ? err.message : defaultMsg
  );
}

function resolveTtsExportRequest(params: ExportTtsAudioParams) {
  const voiceTier = params.voicePreference?.tier ?? 'standard';
  const voiceGender =
    params.voicePreference?.gender ?? params.voiceGender ?? 'female';
  const voiceRegion =
    voiceTier === 'pro' ? (params.voicePreference?.region ?? 'north') : undefined;
  const cleanedText = prepareTextForTts(params.text);

  const buildRequestPayload = () => {
    const req: {
      text: string;
      language: OutputLanguage;
      voiceGender: TtsVoiceGender;
      voiceTier?: 'standard' | 'pro';
      voiceRegion?: 'north' | 'south';
    } = {
      text: cleanedText,
      language: params.outputLanguage,
      voiceGender
    };
    if (params.voicePreference) {
      req.voiceTier = voiceTier;
      if (voiceTier === 'pro' && voiceRegion) {
        req.voiceRegion = voiceRegion;
      }
    }
    return req;
  };

  return {
    voiceTier,
    voiceGender,
    voiceRegion,
    cleanedText,
    buildRequestPayload
  };
}

/**
 * 1-tap Save to Photos (iOS) / Gallery (Android) using Expo SDK 58 `MediaLibrary.Asset.create`:
 * - Requests write-only Photo Library permission (`requestPermissionsAsync(true)`)
 * - Fetches (or reuses local cache of) the Photos-ready branded MP4 from `POST /api/tts/video`
 * - Saves directly into Photos / Gallery via `MediaLibrary.Asset.create(uri)` — NO Share Sheet.
 */
export async function saveTtsAudioToPhotos(
  params: ExportTtsAudioParams
): Promise<void> {
  const {
    voiceTier,
    voiceGender,
    voiceRegion,
    cleanedText,
    buildRequestPayload
  } = resolveTtsExportRequest(params);

  if (!cleanedText) {
    throw new AudioExportError('EMPTY_TEXT', 'Text content is empty.');
  }

  const exportFilename = buildExportVideoFilename(
    params.section,
    params.outputLanguage
  );

  // Web fallback: direct browser download of the .mp4 file
  if (Platform.OS === 'web') {
    let synthesized;
    try {
      synthesized = await params.api.synthesizeSpeechVideo(
        buildRequestPayload()
      );
    } catch (err: unknown) {
      throw classifyFetchError(err, 'Failed to prepare MP4 video.');
    }

    const blob = new Blob([synthesized.videoBytes.slice().buffer], {
      type: 'video/mp4'
    });
    const blobUrl = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = exportFilename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    }
    return;
  }

  // Request write-only Photo Library permission (NSPhotoLibraryAddUsageDescription on iOS)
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

  const cacheFilename = buildLocalTtsVideoCacheFilename(
    cleanedText,
    params.outputLanguage,
    voiceGender,
    voiceTier,
    voiceRegion
  );
  const cacheFile = new File(Paths.cache, cacheFilename);

  if (!cacheFile.exists) {
    try {
      const synthesized = await params.api.synthesizeSpeechVideo(
        buildRequestPayload()
      );
      await cacheFile.write(synthesized.videoBytes);
    } catch (err: unknown) {
      try {
        if (cacheFile.exists) cacheFile.delete();
      } catch {
        // Ignore cleanup failure
      }
      throw classifyFetchError(err, 'Failed to fetch MP4 video.');
    }
  }

  const exportFile = new File(Paths.cache, exportFilename);
  try {
    if (exportFile.exists) {
      exportFile.delete();
    }
    await cacheFile.copy(exportFile);
  } catch {
    try {
      const cachedBytes = await cacheFile.bytes();
      await exportFile.write(cachedBytes);
    } catch (copyErr: unknown) {
      throw new AudioExportError(
        'MEDIA_SAVE_FAILED',
        copyErr instanceof Error
          ? copyErr.message
          : 'Failed to prepare local MP4 file.'
      );
    }
  }

  // Expo SDK 58 removed MediaLibrary.saveToLibraryAsync at runtime; Asset.create() is the official API
  try {
    await MediaLibrary.Asset.create(exportFile.uri);
  } catch (err: unknown) {
    // Evict local cache in case the file was corrupted/incompatible so the next tap retries cleanly
    try {
      if (cacheFile.exists) cacheFile.delete();
    } catch {
      // Ignore cleanup failure
    }
    throw new AudioExportError(
      'MEDIA_SAVE_FAILED',
      err instanceof Error && err.message
        ? err.message
        : 'MediaLibrary.Asset.create failed.'
    );
  }
}

/**
 * Secondary option: exports raw .mp3 via native iOS/Android Share Sheet (`expo-sharing`),
 * reusing the exact same local MP3 cache entry as `useSpeechPlayer`.
 */
export async function exportAndShareTtsAudio(
  params: ExportTtsAudioParams
): Promise<void> {
  const {
    voiceTier,
    voiceGender,
    voiceRegion,
    cleanedText,
    buildRequestPayload
  } = resolveTtsExportRequest(params);

  if (!cleanedText) {
    throw new AudioExportError('EMPTY_TEXT', 'Text content is empty.');
  }

  const exportFilename = buildExportAudioFilename(
    params.section,
    params.outputLanguage
  );

  // Web fallback: trigger direct browser download of the MP3 blob
  if (Platform.OS === 'web') {
    let synthesized;
    try {
      synthesized = await params.api.synthesizeSpeech(buildRequestPayload());
    } catch (err: unknown) {
      throw classifyFetchError(err, 'Failed to fetch MP3 audio.');
    }

    const blob = new Blob([synthesized.audioBytes.slice().buffer], {
      type: 'audio/mpeg'
    });
    const blobUrl = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = exportFilename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    }
    return;
  }

  const sharingAvailable = await Sharing.isAvailableAsync();
  if (!sharingAvailable) {
    throw new AudioExportError(
      'SHARING_UNAVAILABLE',
      'Native file sharing is unavailable on this device.'
    );
  }

  const cacheFilename = buildLocalTtsCacheFilename(
    cleanedText,
    params.outputLanguage,
    voiceGender,
    voiceTier,
    voiceRegion
  );
  const cacheFile = new File(Paths.cache, cacheFilename);

  if (!cacheFile.exists) {
    try {
      const synthesized = await params.api.synthesizeSpeech(
        buildRequestPayload()
      );
      await cacheFile.write(synthesized.audioBytes);
    } catch (err: unknown) {
      throw classifyFetchError(err, 'Failed to fetch MP3 audio.');
    }
  }

  // Write to a clean human-friendly filename so iOS Files / AirDrop / Android shows it clearly
  const exportFile = new File(Paths.cache, exportFilename);
  try {
    if (exportFile.exists) {
      exportFile.delete();
    }
    await cacheFile.copy(exportFile);
  } catch {
    const cachedBytes = await cacheFile.bytes();
    await exportFile.write(cachedBytes);
  }

  await Sharing.shareAsync(exportFile.uri, {
    mimeType: 'audio/mpeg',
    UTI: 'public.mp3',
    dialogTitle: params.dialogTitle || exportFilename
  });
}
