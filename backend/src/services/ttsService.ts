import crypto from 'node:crypto';
import { GoogleAuth } from 'google-auth-library';
import {
  AppConfig,
  DEFAULT_GEMINI_TTS_MODEL,
  FALLBACK_GEMINI_TTS_MODEL,
  TTS_CACHE_MAX_BYTES,
  TTS_CACHE_MAX_ENTRIES,
  TTS_CACHE_TTL_MS
} from '../config/env';

export type TtsLanguageInput = 'vi' | 'vi-VN' | 'en' | 'en-AU' | 'en-US';
export type TtsVoiceGender = 'female' | 'male' | 'neutral';
export type TtsVoiceTier = 'standard' | 'pro';
export type TtsVoiceRegion = 'north' | 'south';

export interface TtsSynthesizeInput {
  text: string;
  language: TtsLanguageInput;
  voiceGender?: TtsVoiceGender;
  voiceTier?: TtsVoiceTier;
  voiceRegion?: TtsVoiceRegion;
}

export interface TtsSynthesizeResult {
  audioBuffer: Buffer;
  contentType: 'audio/mpeg';
  voiceName: string;
  languageCode: string;
  voiceTier: TtsVoiceTier;
  voiceRegion?: TtsVoiceRegion;
  modelUsed: string;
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

export interface ProGeminiVoiceSelection {
  languageCode: 'vi-VN' | 'en-AU' | 'en-US';
  voiceName: 'Kore' | 'Aoede' | 'Charon' | 'Puck' | 'Zephyr';
  gender: 'female' | 'male';
  region: TtsVoiceRegion;
  modelName: string;
  stylePrompt: string;
  chirp3FallbackVoice: string;
}

interface CachedTtsEntry {
  audioBuffer: Buffer;
  voiceName: string;
  languageCode: string;
  voiceTier: TtsVoiceTier;
  voiceRegion?: TtsVoiceRegion;
  modelUsed: string;
  expiresAt: number;
}

const MAX_GEMINI_TTS_UTF8_BYTES = 3900;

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
 * Ensures input.text never exceeds Gemini-TTS's 4,000-byte UTF-8 ceiling
 * (diacritic-heavy Vietnamese text can exceed 1.5 bytes per character).
 */
export function truncateToUtf8Bytes(
  text: string,
  maxBytes: number = MAX_GEMINI_TTS_UTF8_BYTES
): string {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) {
    return text;
  }

  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(text.slice(0, mid), 'utf8') <= maxBytes - 4) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return `${text.slice(0, low).trimEnd()}…`;
}

/**
 * Splits long voiceover scripts (e.g., 4–10 minute videos exceeding 3,500 UTF-8 bytes)
 * along paragraph/sentence/word boundaries so Cloud TTS synthesizes the full script
 * without truncation or 400 payload-size errors.
 */
export function splitTextIntoTtsChunks(
  text: string,
  maxUtf8Bytes = 2400
): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  if (Buffer.byteLength(cleaned, 'utf8') <= maxUtf8Bytes) {
    return [cleaned];
  }

  const chunks: string[] = [];
  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  let current = '';

  const flushCurrent = () => {
    if (current.trim()) {
      chunks.push(current.trim());
      current = '';
    }
  };

  const pushSentence = (sentence: string) => {
    const s = sentence.trim();
    if (!s) return;
    if (Buffer.byteLength(s, 'utf8') > maxUtf8Bytes) {
      // Split overly long sentence by words
      flushCurrent();
      const words = s.split(/\s+/);
      let piece = '';
      for (const word of words) {
        const candidate = piece ? `${piece} ${word}` : word;
        if (Buffer.byteLength(candidate, 'utf8') <= maxUtf8Bytes) {
          piece = candidate;
        } else {
          if (piece) chunks.push(piece);
          piece =
            Buffer.byteLength(word, 'utf8') <= maxUtf8Bytes
              ? word
              : truncateToUtf8Bytes(word, maxUtf8Bytes);
        }
      }
      if (piece) chunks.push(piece);
      return;
    }

    const candidate = current ? `${current} ${s}` : s;
    if (Buffer.byteLength(candidate, 'utf8') <= maxUtf8Bytes) {
      current = candidate;
    } else {
      flushCurrent();
      current = s;
    }
  };

  for (const para of paragraphs) {
    if (Buffer.byteLength(para, 'utf8') <= maxUtf8Bytes) {
      const candidate = current ? `${current}\n\n${para}` : para;
      if (Buffer.byteLength(candidate, 'utf8') <= maxUtf8Bytes) {
        current = candidate;
      } else {
        flushCurrent();
        current = para;
      }
      continue;
    }
    const sentences = para.match(/[^.!?…\n]+[.!?…]*|\S+/g) || [para];
    for (const sentence of sentences) {
      pushSentence(sentence);
    }
    flushCurrent();
  }

  flushCurrent();
  return chunks;
}

/**
 * Selects the standard Google Cloud Neural2 voice for Free/default playback,
 * with a WaveNet fallback voice if Neural2 is unavailable.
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
 * Maps Pro / Subscribe Gemini-TTS voice preferences to studio-grade prebuilt
 * Gemini-TTS voices and natural-language regional style prompts:
 * - Vietnamese (vi-VN) 4 combinations:
 *   - Female + North (Miền Bắc): Kore
 *   - Female + South (Miền Nam): Aoede
 *   - Male + North (Miền Bắc): Charon
 *   - Male + South (Miền Nam): Puck
 * - English (en-AU / en-US):
 *   - Female: Zephyr
 *   - Male: Charon
 */
export function resolveProGeminiVoice(
  language: TtsLanguageInput,
  voiceGender: TtsVoiceGender = 'female',
  voiceRegion: TtsVoiceRegion = 'north',
  modelName: string = DEFAULT_GEMINI_TTS_MODEL
): ProGeminiVoiceSelection {
  const gender: 'female' | 'male' = voiceGender === 'male' ? 'male' : 'female';
  const region: TtsVoiceRegion = voiceRegion === 'south' ? 'south' : 'north';

  if (language === 'vi' || language === 'vi-VN') {
    if (gender === 'female' && region === 'north') {
      return {
        languageCode: 'vi-VN',
        voiceName: 'Kore',
        gender,
        region,
        modelName,
        stylePrompt:
          'Đọc bằng giọng nữ Miền Bắc (Hà Nội) chuẩn xác, trong trẻo, tự nhiên, tốc độ vừa phải và ngắt nghỉ truyền cảm như người sáng tạo nội dung chuyên nghiệp.',
        chirp3FallbackVoice: 'vi-VN-Chirp3-HD-Kore'
      };
    }

    if (gender === 'female' && region === 'south') {
      return {
        languageCode: 'vi-VN',
        voiceName: 'Aoede',
        gender,
        region,
        modelName,
        stylePrompt:
          'Đọc bằng giọng nữ Miền Nam (Sài Gòn) ngọt ngào, ấm áp, tự nhiên, thân thiện và ngắt nghỉ mượt mà như người kể chuyện gần gũi.',
        chirp3FallbackVoice: 'vi-VN-Chirp3-HD-Aoede'
      };
    }

    if (gender === 'male' && region === 'north') {
      return {
        languageCode: 'vi-VN',
        voiceName: 'Charon',
        gender,
        region,
        modelName,
        stylePrompt:
          'Đọc bằng giọng nam Miền Bắc (Hà Nội) trầm ấm, rõ ràng, đĩnh đạc, tự nhiên và cuốn hút với nhịp điệu mạch lạc.',
        chirp3FallbackVoice: 'vi-VN-Chirp3-HD-Charon'
      };
    }

    return {
      languageCode: 'vi-VN',
      voiceName: 'Puck',
      gender,
      region,
      modelName,
      stylePrompt:
        'Đọc bằng giọng nam Miền Nam (Sài Gòn) gần gũi, năng động, tự nhiên, ấm áp và ngắt nghỉ linh hoạt.',
      chirp3FallbackVoice: 'vi-VN-Chirp3-HD-Puck'
    };
  }

  const languageCode = language === 'en-US' ? 'en-US' : 'en-AU';
  const voiceName = gender === 'male' ? 'Charon' : 'Zephyr';
  const accentLabel =
    languageCode === 'en-US' ? 'American English' : 'Australian English';

  return {
    languageCode,
    voiceName,
    gender,
    region,
    modelName,
    stylePrompt:
      gender === 'male'
        ? `Speak in a calm, confident, natural ${accentLabel} male voice with clear pacing and expressive pauses.`
        : `Speak in a warm, natural, engaging ${accentLabel} female voice with clear pacing and expressive pauses.`,
    chirp3FallbackVoice: `${languageCode}-Chirp3-HD-${voiceName}`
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
 * Supports both:
 * - Standard tier: Cloud TTS Neural2 / WaveNet MP3
 * - Pro tier: Cloud TTS Gemini-TTS (gemini-2.5-flash-tts) with studio-grade prebuilt
 *   voices (Kore, Aoede, Charon, Puck, Zephyr) + regional style prompt + native MP3 output
 * Includes a bounded in-memory LRU cache keyed by SHA-256(tier|lang|voice|gender|region|text).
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

  private resolveCacheDescriptor(
    input: TtsSynthesizeInput,
    normalizedText: string
  ): {
    tier: TtsVoiceTier;
    languageCode: 'vi-VN' | 'en-AU' | 'en-US';
    voiceName: string;
    gender: TtsVoiceGender;
    region?: TtsVoiceRegion;
    standardVoice: VoiceSelection;
    proVoice?: ProGeminiVoiceSelection;
    cacheKey: string;
  } {
    const tier: TtsVoiceTier = input.voiceTier === 'pro' ? 'pro' : 'standard';
    const gender: TtsVoiceGender = input.voiceGender ?? 'female';
    const standardVoice = resolveTtsVoice(input.language, gender);

    if (tier === 'pro') {
      const proVoice = resolveProGeminiVoice(
        input.language,
        gender,
        input.voiceRegion ?? 'north',
        this.config.geminiTtsModel
      );
      const cacheKey = this.buildCacheKey({
        tier,
        languageCode: proVoice.languageCode,
        voiceName: proVoice.voiceName,
        voiceGender: proVoice.gender,
        voiceRegion: proVoice.region,
        normalizedText
      });

      return {
        tier,
        languageCode: proVoice.languageCode,
        voiceName: proVoice.voiceName,
        gender: proVoice.gender,
        region: proVoice.region,
        standardVoice,
        proVoice,
        cacheKey
      };
    }

    const cacheKey = this.buildCacheKey({
      tier,
      languageCode: standardVoice.languageCode,
      voiceName: standardVoice.primaryVoice,
      voiceGender: gender,
      voiceRegion: undefined,
      normalizedText
    });

    return {
      tier,
      languageCode: standardVoice.languageCode,
      voiceName: standardVoice.primaryVoice,
      gender,
      region: undefined,
      standardVoice,
      cacheKey
    };
  }

  buildCacheKey(params: {
    tier: TtsVoiceTier;
    languageCode: string;
    voiceName: string;
    voiceGender: TtsVoiceGender;
    voiceRegion?: TtsVoiceRegion;
    normalizedText: string;
  }): string {
    const regionPart = params.voiceRegion ?? 'default';
    return crypto
      .createHash('sha256')
      .update(
        `${params.tier}|${params.languageCode}|${params.voiceName}|${params.voiceGender}|${regionPart}|${params.normalizedText}`
      )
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

    const desc = this.resolveCacheDescriptor(input, normalizedText);
    const cached = this.cache.get(desc.cacheKey);
    if (!cached) return null;

    if (cached.expiresAt <= this.nowMsFn()) {
      this.totalCachedBytes -= cached.audioBuffer.length;
      this.cache.delete(desc.cacheKey);
      return null;
    }

    // Refresh LRU order on cache hit
    this.cache.delete(desc.cacheKey);
    this.cache.set(desc.cacheKey, cached);

    return {
      audioBuffer: cached.audioBuffer,
      contentType: 'audio/mpeg',
      voiceName: cached.voiceName,
      languageCode: cached.languageCode,
      voiceTier: cached.voiceTier,
      voiceRegion: cached.voiceRegion,
      modelUsed: cached.modelUsed,
      cacheHit: true,
      cacheKey: desc.cacheKey
    };
  }

  private async requestCloudTtsApi(
    accessToken: string,
    body: Record<string, unknown>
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
        body: JSON.stringify(body)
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

    const existing = this.getCached(input);
    if (existing) {
      return existing;
    }

    const desc = this.resolveCacheDescriptor(input, normalizedText);

    if (this.config.aiMode === 'mock') {
      const audioBuffer = buildMockMp3Buffer(desc.cacheKey);
      const mockModel =
        desc.tier === 'pro'
          ? `${this.config.geminiTtsModel} (mock)`
          : 'cloud-tts-neural2 (mock)';
      const mockVoice =
        desc.tier === 'pro'
          ? desc.voiceName
          : `${desc.voiceName} (mock)`;

      this.putCache(desc.cacheKey, {
        audioBuffer,
        voiceName: mockVoice,
        languageCode: desc.languageCode,
        voiceTier: desc.tier,
        voiceRegion: desc.region,
        modelUsed: mockModel,
        expiresAt: this.nowMsFn() + this.ttlMs
      });

      return {
        audioBuffer,
        contentType: 'audio/mpeg',
        voiceName: mockVoice,
        languageCode: desc.languageCode,
        voiceTier: desc.tier,
        voiceRegion: desc.region,
        modelUsed: mockModel,
        cacheHit: false,
        cacheKey: desc.cacheKey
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

    const synthesizeSingleChunk = async (
      chunkText: string
    ): Promise<{
      audioBuffer: Buffer;
      voiceName: string;
      modelUsed: string;
    }> => {
      let chosenVoice = desc.voiceName;
      let modelUsed =
        desc.tier === 'pro' ? this.config.geminiTtsModel : 'cloud-tts-neural2';
      let apiResult: {
        ok: boolean;
        status: number;
        audioBuffer?: Buffer;
        errorText?: string;
      };

      if (desc.tier === 'pro' && desc.proVoice) {
        const safeText = truncateToUtf8Bytes(chunkText);
        const pro = desc.proVoice;

        // 1. Primary: Cloud TTS Gemini-TTS (GA gemini-2.5-flash-tts) with regional prompt & MP3 output
        apiResult = await this.requestCloudTtsApi(accessToken, {
          input: {
            text: safeText,
            prompt: pro.stylePrompt
          },
          voice: {
            languageCode: pro.languageCode,
            name: pro.voiceName,
            modelName: pro.modelName
          },
          audioConfig: {
            audioEncoding: 'MP3'
          }
        });

        // 2. Fallback on 429 quota / transient error: Gemini-TTS Lite (separate quota bucket)
        if (
          !apiResult.ok &&
          pro.modelName !== FALLBACK_GEMINI_TTS_MODEL
        ) {
          console.warn(
            `[VoiceScript AI TTS] Primary ${pro.modelName} failed (HTTP ${apiResult.status}); retrying with ${FALLBACK_GEMINI_TTS_MODEL}`
          );
          modelUsed = FALLBACK_GEMINI_TTS_MODEL;
          apiResult = await this.requestCloudTtsApi(accessToken, {
            input: {
              text: safeText,
              prompt: pro.stylePrompt
            },
            voice: {
              languageCode: pro.languageCode,
              name: pro.voiceName,
              modelName: FALLBACK_GEMINI_TTS_MODEL
            },
            audioConfig: {
              audioEncoding: 'MP3'
            }
          });
        }

        // 3. Fallback to Cloud TTS Chirp 3 HD (exact same voice persona, no Vertex RPM cap)
        if (!apiResult.ok) {
          console.warn(
            `[VoiceScript AI TTS] Gemini-TTS fallback failed (HTTP ${apiResult.status}); falling back to ${pro.chirp3FallbackVoice}`
          );
          chosenVoice = pro.chirp3FallbackVoice;
          modelUsed = 'cloud-tts-chirp3-hd';
          apiResult = await this.requestCloudTtsApi(accessToken, {
            input: { text: safeText },
            voice: {
              languageCode: pro.languageCode,
              name: pro.chirp3FallbackVoice
            },
            audioConfig: {
              audioEncoding: 'MP3'
            }
          });
        }

        // 4. Final safety net: Neural2
        if (!apiResult.ok) {
          chosenVoice = desc.standardVoice.primaryVoice;
          modelUsed = 'cloud-tts-neural2';
          apiResult = await this.requestCloudTtsApi(accessToken, {
            input: { text: safeText },
            voice: {
              languageCode: desc.standardVoice.languageCode,
              name: desc.standardVoice.primaryVoice,
              ssmlGender: desc.standardVoice.ssmlGender
            },
            audioConfig: {
              audioEncoding: 'MP3',
              speakingRate: 1.0,
              pitch: 0.0
            }
          });
        }
      } else {
        // Standard Free voice: Google Cloud Neural2 with WaveNet fallback
        apiResult = await this.requestCloudTtsApi(accessToken, {
          input: { text: chunkText },
          voice: {
            languageCode: desc.standardVoice.languageCode,
            name: desc.standardVoice.primaryVoice,
            ssmlGender: desc.standardVoice.ssmlGender
          },
          audioConfig: {
            audioEncoding: 'MP3',
            speakingRate: 1.0,
            pitch: 0.0
          }
        });

        if (!apiResult.ok && apiResult.status === 400) {
          chosenVoice = desc.standardVoice.fallbackVoice;
          modelUsed = 'cloud-tts-wavenet';
          apiResult = await this.requestCloudTtsApi(accessToken, {
            input: { text: chunkText },
            voice: {
              languageCode: desc.standardVoice.languageCode,
              name: desc.standardVoice.fallbackVoice,
              ssmlGender: desc.standardVoice.ssmlGender
            },
            audioConfig: {
              audioEncoding: 'MP3',
              speakingRate: 1.0,
              pitch: 0.0
            }
          });
        }
      }

      if (!apiResult.ok || !apiResult.audioBuffer) {
        throw new Error(
          `Google Cloud TTS failed (HTTP ${apiResult.status}): ${apiResult.errorText || 'Unknown error'}`
        );
      }

      return {
        audioBuffer: apiResult.audioBuffer,
        voiceName: chosenVoice,
        modelUsed
      };
    };

    const chunks =
      Buffer.byteLength(normalizedText, 'utf8') > 3200
        ? splitTextIntoTtsChunks(normalizedText, 2400)
        : [normalizedText];

    const audioBuffers: Buffer[] = [];
    let finalVoice = desc.voiceName;
    let finalModel =
      desc.tier === 'pro' ? this.config.geminiTtsModel : 'cloud-tts-neural2';

    for (const chunk of chunks) {
      const synthesized = await synthesizeSingleChunk(chunk);
      audioBuffers.push(synthesized.audioBuffer);
      finalVoice = synthesized.voiceName;
      finalModel = synthesized.modelUsed;
    }

    const combinedAudio =
      audioBuffers.length === 1
        ? audioBuffers[0]
        : Buffer.concat(audioBuffers);

    this.putCache(desc.cacheKey, {
      audioBuffer: combinedAudio,
      voiceName: finalVoice,
      languageCode: desc.languageCode,
      voiceTier: desc.tier,
      voiceRegion: desc.region,
      modelUsed: finalModel,
      expiresAt: this.nowMsFn() + this.ttlMs
    });

    return {
      audioBuffer: combinedAudio,
      contentType: 'audio/mpeg',
      voiceName: finalVoice,
      languageCode: desc.languageCode,
      voiceTier: desc.tier,
      voiceRegion: desc.region,
      modelUsed: finalModel,
      cacheHit: false,
      cacheKey: desc.cacheKey
    };
  }
}
