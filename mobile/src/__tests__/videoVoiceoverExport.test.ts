import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockWrite = vi.fn();
const mockMediaRequestPerm = vi.fn();
const mockMediaCreateAsset = vi.fn();
const mockSharingIsAvailable = vi.fn();
const mockSharingShareAsync = vi.fn();

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' }
}));

vi.mock('../config/appConfig', () => ({
  APP_CONFIG: {
    defaultApiBaseUrl: 'https://voicescript-ai.cloud.run'
  }
}));

vi.mock('expo-file-system', () => ({
  Paths: { cache: '/tmp/toorex-cache', document: '/tmp/toorex-doc' },
  File: class MockFile {
    uri: string;
    exists = false;
    constructor(base: string, name?: string) {
      this.uri = name ? `${base}/${name}` : base;
    }
    async write(data: Uint8Array | string) {
      mockWrite(this.uri, data);
      this.exists = true;
    }
    async text() {
      return '{}';
    }
  }
}));

vi.mock('expo-media-library', () => ({
  requestPermissionsAsync: (...args: unknown[]) =>
    mockMediaRequestPerm(...args),
  Asset: {
    create: (...args: unknown[]) => mockMediaCreateAsset(...args)
  }
}));

vi.mock('expo-sharing', () => ({
  isAvailableAsync: () => mockSharingIsAvailable(),
  shareAsync: (...args: unknown[]) => mockSharingShareAsync(...args)
}));

import { ApiClientError, VoiceScriptApiClient } from '../services/apiClient';
import { AudioExportError } from '../services/audioExportService';
import {
  renderDubbedVideoFile,
  saveDubbedVideoToPhotos,
  shareDubbedVideo,
  VoiceoverRenderStage
} from '../services/videoVoiceoverExport';

describe('videoVoiceoverExport — Create Video (Source Video + AI Voiceover)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMediaRequestPerm.mockResolvedValue({ granted: true });
    mockMediaCreateAsset.mockResolvedValue({ id: 'asset-1' });
    mockSharingIsAvailable.mockResolvedValue(true);
    mockSharingShareAsync.mockResolvedValue(undefined);
  });

  it('strips [HOOK] headers, transitions TTS -> Merging -> Done, writes MP4, and supports Save & Share', async () => {
    const stages: VoiceoverRenderStage[] = [];
    const mockMp4Bytes = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]);

    const fakeApi = {
      renderVideoWithVoiceover: vi.fn(async (params) => {
        params.onUploadProgress?.(100, 100);
        return {
          videoBytes: mockMp4Bytes,
          voiceName: 'vi-VN-Neural2-A',
          cacheStatus: 'MISS'
        };
      })
    } as unknown as VoiceScriptApiClient;

    const asset = await renderDubbedVideoFile({
      api: fakeApi,
      scriptId: 'scr_vid_001',
      scriptText:
        '[HOOK 0–3s] Ý tưởng hay bắt đầu từ một khung hình.\n\n[NỘI DUNG CHÍNH 4–48s] Ghép giọng AI tự nhiên vào video gốc.\n\n[KẾT MỞ 49–60s] Sự rõ ràng luôn chạm tới người xem.',
      outputLanguage: 'vi',
      voicePreference: { tier: 'pro', gender: 'male', region: 'south' },
      sourceVideo: {
        uri: 'file:///var/tmp/clip.mp4',
        mimeType: 'video/mp4',
        fileName: 'clip.mp4'
      },
      onStageChange: (stage) => stages.push(stage)
    });

    expect(fakeApi.renderVideoWithVoiceover).toHaveBeenCalledTimes(1);
    const callArg = (
      fakeApi.renderVideoWithVoiceover as unknown as ReturnType<typeof vi.fn>
    ).mock.calls[0][0];
    expect(callArg.text).not.toContain('[HOOK');
    expect(callArg.text).not.toContain('[NỘI DUNG CHÍNH');
    expect(callArg.text).not.toContain('[KẾT MỞ');
    expect(callArg.voiceTier).toBe('pro');
    expect(callArg.voiceRegion).toBe('south');

    expect(stages).toEqual(['synthesizing_tts', 'merging_video', 'done']);
    expect(asset.byteLength).toBe(mockMp4Bytes.byteLength);
    expect(asset.fileName).toContain('toorex-video-vi-scr_vid_001.mp4');
    expect(mockWrite).toHaveBeenCalledTimes(1);

    await saveDubbedVideoToPhotos(asset);
    expect(mockMediaRequestPerm).toHaveBeenCalledWith(true);
    expect(mockMediaCreateAsset).toHaveBeenCalledWith(asset.localUri);

    await shareDubbedVideo(asset, 'Share Video');
    expect(mockSharingShareAsync).toHaveBeenCalledWith(asset.localUri, {
      mimeType: 'video/mp4',
      UTI: 'public.mpeg-4',
      dialogTitle: 'Share Video'
    });
  });

  it('propagates PRO_REQUIRED as AudioExportError so UI opens UpgradeModal', async () => {
    const fakeApi = {
      renderVideoWithVoiceover: vi.fn(async () => {
        throw new ApiClientError(403, {
          code: 'PRO_REQUIRED',
          message: 'Pro voice required'
        });
      })
    } as unknown as VoiceScriptApiClient;

    await expect(
      renderDubbedVideoFile({
        api: fakeApi,
        scriptId: 'scr_free_001',
        scriptText: 'Hello world script',
        outputLanguage: 'en',
        voicePreference: { tier: 'pro', gender: 'female', region: 'north' },
        sourceVideo: { uri: 'file:///tmp/in.mp4', mimeType: 'video/mp4' }
      })
    ).rejects.toMatchObject({
      name: 'AudioExportError',
      code: 'PRO_REQUIRED'
    } satisfies Partial<AudioExportError>);
  });
});
