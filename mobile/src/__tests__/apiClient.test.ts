import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/appConfig', () => ({
  APP_CONFIG: {
    defaultApiBaseUrl: 'https://voicescript-ai.cloud.run'
  }
}));

import { VoiceScriptApiClient } from '../services/apiClient';

describe('VoiceScriptApiClient — text & image OCR upload', () => {
  const originalFetch = globalThis.fetch;
  const originalXhr = globalThis.XMLHttpRequest;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.XMLHttpRequest = originalXhr;
    vi.restoreAllMocks();
  });

  it('sends raw text as JSON to POST /api/content/process', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        script: { id: 'scr_1', inputType: 'text', outputLanguage: 'vi' },
        quota: { used: 1, limit: 2 }
      })
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const client = new VoiceScriptApiClient('https://voicescript-ai.cloud.run');
    client.setToken('tok_123');

    const res = await client.processTextContent({
      text: 'Ghi chú ý tưởng video 60 giây',
      outputLanguage: 'vi'
    });

    expect(res.script.id).toBe('scr_1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://voicescript-ai.cloud.run/api/content/process');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'Content-Type': 'application/json',
      Authorization: 'Bearer tok_123'
    });
    expect(JSON.parse(String(init.body))).toEqual({
      text: 'Ghi chú ý tưởng video 60 giây',
      outputLanguage: 'vi'
    });
  });

  it('uploads native file:// images via XMLHttpRequest instead of expo/fetch', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const sentHeaders: Record<string, string> = {};
    let openedUrl = '';
    let sentBody: unknown = null;
    const progressEvents: Array<[number, number]> = [];

    class MockXMLHttpRequest {
      status = 200;
      timeout = 0;
      responseText = JSON.stringify({
        script: { id: 'scr_img_1', inputType: 'image', outputLanguage: 'en' },
        quota: { used: 1, limit: 2 }
      });
      upload: {
        onprogress:
          | ((e: { lengthComputable: boolean; loaded: number; total: number }) => void)
          | null;
      } = { onprogress: null };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      ontimeout: (() => void) | null = null;

      open(_method: string, url: string) {
        openedUrl = url;
      }
      setRequestHeader(name: string, value: string) {
        sentHeaders[name] = value;
      }
      send(body: unknown) {
        sentBody = body;
        this.upload.onprogress?.({
          lengthComputable: true,
          loaded: 512,
          total: 1024
        });
        this.upload.onprogress?.({
          lengthComputable: true,
          loaded: 1024,
          total: 1024
        });
        this.onload?.();
      }
    }

    globalThis.XMLHttpRequest =
      MockXMLHttpRequest as unknown as typeof XMLHttpRequest;

    const client = new VoiceScriptApiClient('https://voicescript-ai.cloud.run');
    client.setToken('tok_img');

    const res = await client.processImageContent({
      imageUri: '/var/mobile/Containers/photo.jpg',
      mimeType: 'image/jpg',
      fileName: 'photo.jpg',
      outputLanguage: 'en',
      onUploadProgress: (loaded, total) => progressEvents.push([loaded, total])
    });

    expect(res.script.id).toBe('scr_img_1');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(openedUrl).toBe('https://voicescript-ai.cloud.run/api/content/process');
    expect(sentHeaders.Authorization).toBe('Bearer tok_img');
    expect(sentBody).toBeInstanceOf(FormData);
    expect(progressEvents).toEqual([
      [512, 1024],
      [1024, 1024]
    ]);
  });

  it('fetches MP3 audio bytes from POST /api/tts with Bearer auth', async () => {
    const mp3Stub = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0xff, 0xfb]);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) =>
          name === 'X-TTS-Voice'
            ? 'vi-VN-Neural2-A'
            : name === 'X-TTS-Cache'
              ? 'MISS'
              : null
      },
      arrayBuffer: async () => mp3Stub.buffer
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const client = new VoiceScriptApiClient('https://voicescript-ai.cloud.run');
    client.setToken('tok_tts');

    const result = await client.synthesizeSpeech({
      text: 'Xin chào VoiceScript AI',
      language: 'vi',
      voiceGender: 'female'
    });

    expect(result.audioBytes.byteLength).toBe(mp3Stub.byteLength);
    expect(result.voiceName).toBe('vi-VN-Neural2-A');
    expect(result.cacheStatus).toBe('MISS');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://voicescript-ai.cloud.run/api/tts');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer tok_tts',
      'Content-Type': 'application/json'
    });
  });

  it('sends voiceTier & voiceRegion for Pro TTS and propagates HTTP 403 PRO_REQUIRED', async () => {
    const mp3Stub = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0xff, 0xfb]);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: {
          get: (name: string) =>
            ({
              'X-TTS-Voice': 'Aoede',
              'X-TTS-Cache': 'MISS',
              'X-TTS-Tier': 'pro',
              'X-TTS-Model': 'gemini-2.5-flash-tts',
              'X-TTS-Region': 'south'
            })[name] ?? null
        },
        arrayBuffer: async () => mp3Stub.buffer
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: async () => ({
          error: {
            code: 'PRO_REQUIRED',
            message: 'Chỉ dành cho gói Pro',
            details: { upgradeRequired: true }
          }
        })
      });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const client = new VoiceScriptApiClient('https://voicescript-ai.cloud.run');
    client.setToken('tok_pro');

    const okRes = await client.synthesizeSpeech({
      text: 'Xin chào Sài Gòn',
      language: 'vi',
      voiceGender: 'female',
      voiceTier: 'pro',
      voiceRegion: 'south'
    });
    expect(okRes.voiceName).toBe('Aoede');
    expect(okRes.voiceTier).toBe('pro');
    expect(okRes.voiceRegion).toBe('south');

    const [, firstInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(firstInit.body))).toEqual({
      text: 'Xin chào Sài Gòn',
      language: 'vi',
      voiceGender: 'female',
      voiceTier: 'pro',
      voiceRegion: 'south'
    });

    await expect(
      client.synthesizeSpeech({
        text: 'Xin chào',
        language: 'vi',
        voiceGender: 'male',
        voiceTier: 'pro',
        voiceRegion: 'north'
      })
    ).rejects.toMatchObject({
      status: 403,
      info: {
        code: 'PRO_REQUIRED',
        details: { upgradeRequired: true }
      }
    });
  });

  it('forwards writingStyle on text and voice generation requests', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        script: {
          id: 'scr_style_1',
          inputType: 'text',
          outputLanguage: 'vi',
          writingStyle: 'soft_sell'
        },
        quota: { used: 1, limit: 2 }
      })
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const client = new VoiceScriptApiClient('https://voicescript-ai.cloud.run');
    client.setToken('tok_style');

    const res = await client.processTextContent({
      text: 'Ghi chú sản phẩm tự nhiên',
      outputLanguage: 'vi',
      writingStyle: 'soft_sell'
    });

    expect(res.script.writingStyle).toBe('soft_sell');
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      text: 'Ghi chú sản phẩm tự nhiên',
      outputLanguage: 'vi',
      writingStyle: 'soft_sell'
    });
  });
});
