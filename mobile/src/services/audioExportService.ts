import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { OutputLanguage, VoicePreference } from '../types/models';
import { ApiClientError, VoiceScriptApiClient } from './apiClient';
import {
  buildExportAudioFilename,
  buildLocalTtsCacheFilename,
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

export class AudioExportError extends Error {
  constructor(
    public readonly code:
      | 'EMPTY_TEXT'
      | 'SHARING_UNAVAILABLE'
      | 'PRO_REQUIRED'
      | 'FETCH_FAILED',
    message: string
  ) {
    super(message);
    this.name = 'AudioExportError';
  }
}

/**
 * Ensures the MP3 for the requested script/post & selected voice exists in local
 * cache (reusing the exact same expo-file-system cache entry as useSpeechPlayer,
 * or fetching once via POST /api/tts if not yet cached), copies it to a clear
 * human-readable filename (e.g. voicescript-script-vi.mp3), and opens the
 * native iOS/Android Save/Share sheet (or triggers a direct download on Web).
 */
export async function exportAndShareTtsAudio(
  params: ExportTtsAudioParams
): Promise<void> {
  const voiceTier = params.voicePreference?.tier ?? 'standard';
  const voiceGender =
    params.voicePreference?.gender ?? params.voiceGender ?? 'female';
  const voiceRegion =
    voiceTier === 'pro' ? (params.voicePreference?.region ?? 'north') : undefined;
  const cleanedText = prepareTextForTts(params.text);

  if (!cleanedText) {
    throw new AudioExportError('EMPTY_TEXT', 'Text content is empty.');
  }

  const exportFilename = buildExportAudioFilename(
    params.section,
    params.outputLanguage
  );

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

  // Web fallback: trigger direct browser download of the MP3 blob
  if (Platform.OS === 'web') {
    let synthesized;
    try {
      synthesized = await params.api.synthesizeSpeech(buildRequestPayload());
    } catch (err: unknown) {
      if (err instanceof ApiClientError && err.info.code === 'PRO_REQUIRED') {
        throw new AudioExportError('PRO_REQUIRED', err.info.message);
      }
      throw new AudioExportError(
        'FETCH_FAILED',
        err instanceof Error ? err.message : 'Failed to fetch MP3 audio.'
      );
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
      if (err instanceof ApiClientError && err.info.code === 'PRO_REQUIRED') {
        throw new AudioExportError('PRO_REQUIRED', err.info.message);
      }
      throw new AudioExportError(
        'FETCH_FAILED',
        err instanceof Error ? err.message : 'Failed to fetch MP3 audio.'
      );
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
