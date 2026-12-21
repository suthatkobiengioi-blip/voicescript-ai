import { beforeEach, describe, expect, it, vi } from 'vitest';

const virtualFiles = new Map<string, Uint8Array>();

const isAvailableAsyncMock = vi.fn<() => Promise<boolean>>();
const shareAsyncMock = vi.fn<
  (uri: string, options?: Record<string, unknown>) => Promise<void>
>();

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' }
}));

vi.mock('expo-sharing', () => ({
  isAvailableAsync: () => isAvailableAsyncMock(),
  shareAsync: (uri: string, options?: Record<string, unknown>) =>
    shareAsyncMock(uri, options)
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
  exportAndShareTtsAudio
} from '../services/audioExportService';

describe('audioExportService — MP3 cache reuse & expo-sharing', () => {
  beforeEach(() => {
    virtualFiles.clear();
    isAvailableAsyncMock.mockReset().mockResolvedValue(true);
    shareAsyncMock.mockReset().mockResolvedValue(undefined);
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
});
