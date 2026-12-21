import crypto from 'node:crypto';
import { GoogleAuth } from 'google-auth-library';
import {
  AppConfig,
  TTS_CACHE_MAX_BYTES,
  TTS_CACHE_MAX_ENTRIES,
  TTS_CACHE_TTL_MS
} from '../config/env';

export type TtsLanguageInput = 'vi' | 'vi-VN' | 'en' | 'en-AU' | 'en-US';
export type TtsVoiceGender = 'female' | 'male' | 'neutral';

export interface TtsSynthesizeInput {
  text: string;
  language: TtsLanguageInput;
  voiceGender?: TtsVoiceGender;
}

export interface TtsSynthesizeResult {
  audioBuffer: Buffer;
  contentType: 'audio/mpeg';
  voiceName: string;
  languageCode: string;
  cacheHit: boolean;
  cacheKey: string;
}

export interface TtsGenerator {
  getCached(input: TtsSynthesizeInput): TtsSynthesizeResult | null;
  synthesize(input: TtsSynthesizeInput): Promise<TtsSynthesizeResult>;
}

interface VoiceSelection {
  languageCode: 'vi-VN' | 'en-AU' | 'en-US';
  ssmlGender: 'FEMALE' | 'MALE' | 'NEUTRAL';
  primaryVoice: string;
  fallbackVoice: string;
}

interface CachedTtsEntry {
  audioBuffer: Buffer;
  voiceName: string;
  languageCode: string;
  expiresAt: number;
}

/**
 * Strips markdown symbols and excessive whitespace so Cloud TTS reads scripts
 * naturally without speaking formatting punctuation, and ensures stable cache keys.
 */
export function normalizeTtsText(rawText: string): string {
  return rawText
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Selects the highest-naturalness Google Cloud Neural2 voice for Vietnamese and
 * English (Australia/US), with a WaveNet fallback voice if Neural2 is unavailable.
 */
export function resolveTtsVoice(
  language: TtsLanguageInput,
  voiceGender: TtsVoiceGender = 'female'
): VoiceSelection {
  const isMale = voiceGender === 'male';

  if (language === 'vi' || language === 'vi-VN') {
    return {
      languageCode: 'vi-VN',
      ssmlGender: isMale ? 'MALE' : 'FEMALE',
      primaryVoice: isMale ? 'vi-VN-Neural2-D' : 'vi-VN-Neural2-A',
      fallbackVoice: isMale ? 'vi-VN-Wavenet-B' : 'vi-VN-Wavenet-A'
    };
  }

  if (language === 'en-US') {
    return {
      languageCode: 'en-US',
      ssmlGender: isMale ? 'MALE' : 'FEMALE',
      primaryVoice: isMale ? 'en-US-Neural2-D' : 'en-US-Neural2-F',
      fallbackVoice: isMale ? 'en-US-Wavenet-D' : 'en-US-Wavenet-F'
    };
  }

  // Default English locale: Australia (en-AU)
  return {
    languageCode: 'en-AU',
    ssmlGender: isMale ? 'MALE' : 'FEMALE',
    primaryVoice: isMale ? 'en-AU-Neural2-B' : 'en-AU-Neural2-A',
    fallbackVoice: isMale ? 'en-AU-Wavenet-B' : 'en-AU-Wavenet-A'
  };
}

/**
 * Minimal synthetic MP3 frame payload used strictly in offline/mock unit tests.
 */
function buildMockMp3Buffer(seed: string): Buffer {
  const header = Buffer.from([
    0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, // ID3v2.3 header
    0xff, 0xfb, 0x90, 0x00 // MPEG1 Layer3 frame sync
  ]);
  const digest = crypto.createHash('sha256').update(seed).digest();
  return Buffer.concat([header, digest]);
}

/**
 * Google Cloud Text-to-Speech service authenticated via internal IAM / ADC
 * (Cloud Run service account metadata credentials — NEVER uses hardcoded API keys).
 * Includes a bounded in-memory LRU cache keyed by SHA-256 hash to prevent duplicate
 * Cloud TTS charges when users replay the same script.
 */
export class GoogleCloudTtsService implements TtsGenerator {
  private readonly auth: GoogleAuth;
  private readonly cache = new Map<string, CachedTtsEntry>();
  private totalCachedBytes = 0;

  constructor(
    private readonly config: AppConfig,
    private readonly nowMsFn: () => number = () => Date.now(),
    private readonly maxEntries: number = TTS_CACHE_MAX_ENTRIES,
    private readonly maxBytes: number = TTS_CACHE_MAX_BYTES,
    private readonly ttlMs: number = TTS_CACHE_TTL_MS
  ) {
    this.auth = new GoogleAuth({
      scopes: ['https://www.googleapis.com/auth/cloud-platform']
    });
  }

  private buildCacheKey(
    languageCode: string,
    voiceName: string,
    normalizedText: string
  ): string {
    return crypto
      .createHash('sha256')
      .update(`${languageCode}|${voiceName}|${normalizedText}`)
      .digest('hex');
  }

  private pruneExpired(): void {
    const now = this.nowMsFn();
    for (const [key, entry] of this.cache.entries()) {
      if (entry.expiresAt <= now) {
        this.totalCachedBytes -= entry.audioBuffer.length;
        this.cache.delete(key);
      }
    }
  }

  private putCache(key: string, entry: CachedTtsEntry): void {
    this.pruneExpired();

    if (entry.audioBuffer.length > this.maxBytes) {
      return;
    }

    const existing = this.cache.get(key);
    if (existing) {
      this.totalCachedBytes -= existing.audioBuffer.length;
      this.cache.delete(key);
    }

    while (
      this.cache.size >= this.maxEntries ||
      this.totalCachedBytes + entry.audioBuffer.length > this.maxBytes
    ) {
      const oldestKey = this.cache.keys().next().value as string | undefined;
      if (!oldestKey) break;
      const oldest = this.cache.get(oldestKey);
      if (oldest) {
        this.totalCachedBytes -= oldest.audioBuffer.length;
      }
      this.cache.delete(oldestKey);
    }

    this.cache.set(key, entry);
    this.totalCachedBytes += entry.audioBuffer.length;
  }

  getCached(input: TtsSynthesizeInput): TtsSynthesizeResult | null {
    const normalizedText = normalizeTtsText(input.text);
    if (!normalizedText) return null;

    const voice = resolveTtsVoice(input.language, input.voiceGender ?? 'female');
    const cacheKey = this.buildCacheKey(
      voice.languageCode,
      voice.primaryVoice,
      normalizedText
    );

    const cached = this.cache.get(cacheKey);
    if (!cached) return null;

    if (cached.expiresAt <= this.nowMsFn()) {
      this.totalCachedBytes -= cached.audioBuffer.length;
      this.cache.delete(cacheKey);
      return null;
    }

    // Refresh LRU order on cache hit
    this.cache.delete(cacheKey);
    this.cache.set(cacheKey, cached);

    return {
      audioBuffer: cached.audioBuffer,
      contentType: 'audio/mpeg',
      voiceName: cached.voiceName,
      languageCode: cached.languageCode,
      cacheHit: true,
      cacheKey
    };
  }

  private async requestCloudTtsApi(
    accessToken: string,
    text: string,
    languageCode: string,
    voiceName: string,
    ssmlGender: 'FEMALE' | 'MALE' | 'NEUTRAL'
  ): Promise<{ ok: boolean; status: number; audioBuffer?: Buffer; errorText?: string }> {
    const response = await fetch(
      'https://texttospeech.googleapis.com/v1/text:synthesize',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'x-goog-user-project': this.config.gcpProjectId
        },
        body: JSON.stringify({
          input: { text },
          voice: {
            languageCode,
            name: voiceName,
            ssmlGender
          },
          audioConfig: {
            audioEncoding: 'MP3',
            speakingRate: 1.0,
            pitch: 0.0
          }
        })
      }
    );

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      return { ok: false, status: response.status, errorText };
    }

    const payload = (await response.json()) as { audioContent?: string };
    if (!payload.audioContent) {
      return {
        ok: false,
        status: 502,
        errorText: 'Cloud TTS returned empty audioContent.'
      };
    }

    return {
      ok: true,
      status: 200,
      audioBuffer: Buffer.from(payload.audioContent, 'base64')
    };
  }

  async synthesize(input: TtsSynthesizeInput): Promise<TtsSynthesizeResult> {
    const normalizedText = normalizeTtsText(input.text);
    if (!normalizedText) {
      throw new Error('Text for TTS synthesis is empty.');
    }

    const voice = resolveTtsVoice(input.language, input.voiceGender ?? 'female');
    const cacheKey = this.buildCacheKey(
      voice.languageCode,
      voice.primaryVoice,
      normalizedText
    );

    const existing = this.getCached(input);
    if (existing) {
      return existing;
    }

    if (this.config.aiMode === 'mock') {
      const audioBuffer = buildMockMp3Buffer(cacheKey);
      this.putCache(cacheKey, {
        audioBuffer,
        voiceName: `${voice.primaryVoice} (mock)`,
        languageCode: voice.languageCode,
        expiresAt: this.nowMsFn() + this.ttlMs
      });

      return {
        audioBuffer,
        contentType: 'audio/mpeg',
        voiceName: `${voice.primaryVoice} (mock)`,
        languageCode: voice.languageCode,
        cacheHit: false,
        cacheKey
      };
    }

    const client = await this.auth.getClient();
    const tokenResp = await client.getAccessToken();
    const accessToken =
      typeof tokenResp === 'string' ? tokenResp : tokenResp?.token;

    if (!accessToken) {
      throw new Error(
        'Failed to obtain Google Cloud IAM access token for Text-to-Speech.'
      );
    }

    let chosenVoice = voice.primaryVoice;
    let apiResult = await this.requestCloudTtsApi(
      accessToken,
      normalizedText,
      voice.languageCode,
      voice.primaryVoice,
      voice.ssmlGender
    );

    // Automatically fall back from Neural2 to WaveNet if the specific Neural2 voice is rejected
    if (!apiResult.ok && apiResult.status === 400) {
      chosenVoice = voice.fallbackVoice;
      apiResult = await this.requestCloudTtsApi(
        accessToken,
        normalizedText,
        voice.languageCode,
        voice.fallbackVoice,
        voice.ssmlGender
      );
    }

    if (!apiResult.ok || !apiResult.audioBuffer) {
      throw new Error(
        `Google Cloud TTS failed (HTTP ${apiResult.status}): ${apiResult.errorText || 'Unknown error'}`
      );
    }

    this.putCache(cacheKey, {
      audioBuffer: apiResult.audioBuffer,
      voiceName: chosenVoice,
      languageCode: voice.languageCode,
      expiresAt: this.nowMsFn() + this.ttlMs
    });

    return {
      audioBuffer: apiResult.audioBuffer,
      contentType: 'audio/mpeg',
      voiceName: chosenVoice,
      languageCode: voice.languageCode,
      cacheHit: false,
      cacheKey
    };
  }
}
