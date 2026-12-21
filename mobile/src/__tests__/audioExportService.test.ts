import { beforeEach, describe, expect, it, vi } from 'vitest';

const virtualFiles = new Map<string, Uint8Array>();

const isAvailableAsyncMock = vi.fn<() => Promise<boolean>>();
const shareAsyncMock = vi.fn<
  (uri: string, options?: Record<string, unknown>) => Promise<void>
>();
const requestMediaPermsMock = vi.fn<
  (writeOnly?: boolean) => Promise<{ granted: boolean }>
>();
const saveToLibraryAsyncMock = vi.fn<(uri: string) => Promise<void>>();

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' }
}));

vi.mock('../config/appConfig', () => ({
  APP_CONFIG: {
    defaultApiBaseUrl: 'https://voicescript-ai.cloud.run'
  }
}));

vi.mock('expo-sharing', () => ({
  isAvailableAsync: () => isAvailableAsyncMock(),
  shareAsync: (uri: string, options?: Record<string, unknown>) =>
    shareAsyncMock(uri, options)
}));

vi.mock('expo-media-library', () => ({
  requestPermissionsAsync: (writeOnly?: boolean) =>
    requestMediaPermsMock(writeOnly),
  saveToLibraryAsync: (uri: string) => saveToLibraryAsyncMock(uri)
}));

vi.mock('expo-file-system', () => {
  class MockFile {
    readonly uri: string;
    constructor(_dir: { uri: string }, name: string) {
      this.uri = `file:///cache/${name}`;
    }
    get exists(): boolean {
      return virtualFiles.has(this.uri);
    }
    async write(data: Uint8Array): Promise<void> {
      virtualFiles.set(this.uri, new Uint8Array(data));
    }
    async bytes(): Promise<Uint8Array> {
      return virtualFiles.get(this.uri) ?? new Uint8Array();
    }
    async copy(dest: MockFile): Promise<void> {
      const data = virtualFiles.get(this.uri);
      if (!data) throw new Error('Source missing');
      virtualFiles.set(dest.uri, new Uint8Array(data));
    }
    delete(): void {
      virtualFiles.delete(this.uri);
    }
  }

  return {
    File: MockFile,
    Paths: { cache: { uri: 'file:///cache' } }
  };
});

import { VoiceScriptApiClient } from '../services/apiClient';
import {
  AudioExportError,
  exportAndShareTtsAudio,
  saveTtsAudioToPhotos
} from '../services/audioExportService';

describe('audioExportService — 1-tap Save to Photos & secondary MP3 sharing', () => {
  beforeEach(() => {
    virtualFiles.clear();
    isAvailableAsyncMock.mockReset().mockResolvedValue(true);
    shareAsyncMock.mockReset().mockResolvedValue(undefined);
    requestMediaPermsMock.mockReset().mockResolvedValue({ granted: true });
    saveToLibraryAsyncMock.mockReset().mockResolvedValue(undefined);
  });

  it('strips structural script headers before calling POST /api/tts and reuses cache on repeat download', async () => {
    const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0xff, 0xfb]);
    const synthesizeSpeech = vi.fn().mockResolvedValue({
      audioBytes: mp3Bytes,
      voiceName: 'vi-VN-Neural2-A',
      cacheStatus: 'MISS'
    });
    const fakeApi = { synthesizeSpeech } as unknown as VoiceScriptApiClient;

    // 1st download: fetches from POST /api/tts with structural headers stripped
    await exportAndShareTtsAudio({
      api: fakeApi,
      text: '[HOOK 0-5s] Xin chào mọi người!\n\n[NỘI DUNG CHÍNH 6-48s] Đây là ý chính.\n\n[KẾT MỞ 49-60s] Hãy bắt đầu từ điều giản dị.',
      outputLanguage: 'vi',
      section: 'script',
      dialogTitle: 'Lưu hoặc chia sẻ file Audio MP3'
    });

    expect(synthesizeSpeech).toHaveBeenCalledTimes(1);
    expect(synthesizeSpeech).toHaveBeenCalledWith({
      text: 'Xin chào mọi người!\n\nĐây là ý chính.\n\nHãy bắt đầu từ điều giản dị.',
      language: 'vi',
      voiceGender: 'female'
    });
    expect(shareAsyncMock).toHaveBeenCalledWith(
      'file:///cache/voicescript-script-vi.mp3',
      {
        mimeType: 'audio/mpeg',
        UTI: 'public.mp3',
        dialogTitle: 'Lưu hoặc chia sẻ file Audio MP3'
      }
    );

    // 2nd download with different header labels for the same spoken text: hits exact same local cache
    await exportAndShareTtsAudio({
      api: fakeApi,
      text: 'Hook: Xin chào mọi người!\nNội dung chính: Đây là ý chính.\nKết: Hãy bắt đầu từ điều giản dị.',
      outputLanguage: 'vi',
      section: 'script'
    });

    expect(synthesizeSpeech).toHaveBeenCalledTimes(1);
    expect(shareAsyncMock).toHaveBeenCalledTimes(2);
  });

  it('throws friendly AudioExportError when sharing is unavailable or backend TTS fails', async () => {
    const fakeApi = {
      synthesizeSpeech: vi.fn().mockRejectedValue(new Error('Network offline'))
    } as unknown as VoiceScriptApiClient;

    await expect(
      exportAndShareTtsAudio({
        api: fakeApi,
        text: 'Hello VoiceScript AI',
        outputLanguage: 'en',
        section: 'social'
      })
    ).rejects.toMatchObject({
      name: 'AudioExportError',
      code: 'FETCH_FAILED'
    });

    isAvailableAsyncMock.mockResolvedValue(false);
    await expect(
      exportAndShareTtsAudio({
        api: fakeApi,
        text: 'Hello VoiceScript AI',
        outputLanguage: 'en',
        section: 'social'
      })
    ).rejects.toBeInstanceOf(AudioExportError);
  });

  it('uses distinct local cache entries per Pro voice (gender/region) and propagates PRO_REQUIRED', async () => {
    const { ApiClientError } = await import('../services/apiClient');
    const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0xff, 0xfb]);
    const synthesizeSpeech = vi.fn().mockResolvedValue({
      audioBytes: mp3Bytes,
      voiceName: 'Aoede',
      cacheStatus: 'MISS'
    });
    const fakeApi = { synthesizeSpeech } as unknown as VoiceScriptApiClient;

    await exportAndShareTtsAudio({
      api: fakeApi,
      text: 'Xin chào giọng đọc cao cấp.',
      outputLanguage: 'vi',
      section: 'script',
      voicePreference: { tier: 'pro', gender: 'female', region: 'north' }
    });

    await exportAndShareTtsAudio({
      api: fakeApi,
      text: 'Xin chào giọng đọc cao cấp.',
      outputLanguage: 'vi',
      section: 'script',
      voicePreference: { tier: 'pro', gender: 'male', region: 'south' }
    });

    // Different region/gender must NOT collide in cache -> 2 API calls
    expect(synthesizeSpeech).toHaveBeenCalledTimes(2);
    expect(synthesizeSpeech).toHaveBeenNthCalledWith(1, {
      text: 'Xin chào giọng đọc cao cấp.',
      language: 'vi',
      voiceGender: 'female',
      voiceTier: 'pro',
      voiceRegion: 'north'
    });
    expect(synthesizeSpeech).toHaveBeenNthCalledWith(2, {
      text: 'Xin chào giọng đọc cao cấp.',
      language: 'vi',
      voiceGender: 'male',
      voiceTier: 'pro',
      voiceRegion: 'south'
    });

    const lockedApi = {
      synthesizeSpeech: vi.fn().mockRejectedValue(
        new ApiClientError(403, {
          code: 'PRO_REQUIRED',
          message: 'Pro required'
        })
      )
    } as unknown as VoiceScriptApiClient;

    await expect(
      exportAndShareTtsAudio({
        api: lockedApi,
        text: 'Nội dung mới chưa cache.',
        outputLanguage: 'vi',
        section: 'social',
        voicePreference: { tier: 'pro', gender: 'female', region: 'south' }
      })
    ).rejects.toMatchObject({
      name: 'AudioExportError',
      code: 'PRO_REQUIRED'
    });
  });

  it('saves MP4 directly into Photos/Gallery in 1 tap without Share Sheet and reuses local MP4 cache', async () => {
    const mp4Stub = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70
    ]);
    const synthesizeSpeechVideo = vi.fn().mockResolvedValue({
      videoBytes: mp4Stub,
      voiceName: 'Aoede',
      cacheStatus: 'HIT',
      videoCacheStatus: 'MISS'
    });
    const fakeApi = { synthesizeSpeechVideo } as unknown as VoiceScriptApiClient;

    await saveTtsAudioToPhotos({
      api: fakeApi,
      text: '[HOOK 0-3s] Chào buổi sáng Sài Gòn!\n[KẾT MỞ 49-60s] Bắt đầu ngày mới nhẹ nhàng.',
      outputLanguage: 'vi',
      section: 'script',
      voicePreference: { tier: 'pro', gender: 'female', region: 'south' }
    });

    expect(requestMediaPermsMock).toHaveBeenCalledWith(true);
    expect(synthesizeSpeechVideo).toHaveBeenCalledTimes(1);
    expect(synthesizeSpeechVideo).toHaveBeenCalledWith({
      text: 'Chào buổi sáng Sài Gòn!\n\nBắt đầu ngày mới nhẹ nhàng.',
      language: 'vi',
      voiceGender: 'female',
      voiceTier: 'pro',
      voiceRegion: 'south'
    });
    expect(saveToLibraryAsyncMock).toHaveBeenCalledWith(
      'file:///cache/voicescript-script-vi.mp4'
    );
    expect(shareAsyncMock).not.toHaveBeenCalled();

    // 2nd tap reuses local cached MP4 without hitting backend again
    await saveTtsAudioToPhotos({
      api: fakeApi,
      text: 'Hook: Chào buổi sáng Sài Gòn!\nKết: Bắt đầu ngày mới nhẹ nhàng.',
      outputLanguage: 'vi',
      section: 'script',
      voicePreference: { tier: 'pro', gender: 'female', region: 'south' }
    });
    expect(synthesizeSpeechVideo).toHaveBeenCalledTimes(1);
    expect(saveToLibraryAsyncMock).toHaveBeenCalledTimes(2);

    // Denied Photo Library permission throws PERMISSION_DENIED cleanly
    requestMediaPermsMock.mockResolvedValueOnce({ granted: false });
    await expect(
      saveTtsAudioToPhotos({
        api: fakeApi,
        text: 'Nội dung thử quyền ảnh.',
        outputLanguage: 'vi',
        section: 'social'
      })
    ).rejects.toMatchObject({
      name: 'AudioExportError',
      code: 'PERMISSION_DENIED'
    });
  });
});
