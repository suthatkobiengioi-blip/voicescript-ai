import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { AppConfig, TTS_CACHE_TTL_MS } from '../config/env';

const execFileAsync = promisify(execFile);

export interface RenderMp4Input {
  audioBuffer: Buffer;
  cacheKey: string;
}

export interface RenderMp4Result {
  videoBuffer: Buffer;
  contentType: 'video/mp4';
  cacheHit: boolean;
}

export interface TtsVideoGenerator {
  getCached(cacheKey: string): RenderMp4Result | null;
  renderMp4FromAudio(input: RenderMp4Input): Promise<RenderMp4Result>;
}

interface CachedVideoEntry {
  videoBuffer: Buffer;
  expiresAt: number;
}

const DEFAULT_VIDEO_CACHE_MAX_ENTRIES = 30;
const DEFAULT_VIDEO_CACHE_MAX_BYTES = 25 * 1024 * 1024; // 25 MB bounded LRU cache

/**
 * Resolves the bundled static Linux x64 ffmpeg binary (works natively on Cloud Run
 * nodejs22 base image without a custom Dockerfile), falling back to system `ffmpeg`.
 */
export function resolveFfmpegBinaryPath(): string {
  const candidates = [
    path.resolve(
      __dirname,
      '../../node_modules/@ffmpeg-installer/linux-x64/ffmpeg'
    ),
    path.resolve(
      process.cwd(),
      'node_modules/@ffmpeg-installer/linux-x64/ffmpeg'
    )
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      try {
        fs.chmodSync(candidate, 0o755);
      } catch {
        // Ignore chmod errors on read-only mounts if already executable
      }
      return candidate;
    }
  }

  return 'ffmpeg';
}

export function resolveCoverImagePath(): string {
  const candidates = [
    path.resolve(__dirname, '../../assets/voicescript-audio-cover.png'),
    path.resolve(process.cwd(), 'assets/voicescript-audio-cover.png')
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    'VoiceScript AI branded cover image (assets/voicescript-audio-cover.png) not found.'
  );
}

/**
 * Minimal deterministic ISO-BMFF MP4 container stub used strictly in mock unit tests.
 */
function buildMockMp4Buffer(seed: string): Buffer {
  // ISO Base Media File Format ftyp box ("ftypisom")
  const ftypHeader = Buffer.from([
    0x00, 0x00, 0x00, 0x18, // box size = 24 bytes
    0x66, 0x74, 0x79, 0x70, // 'ftyp'
    0x69, 0x73, 0x6f, 0x6d, // major_brand 'isom'
    0x00, 0x00, 0x02, 0x00, // minor_version
    0x69, 0x73, 0x6f, 0x6d, // compatible_brands 'isom'
    0x6d, 0x70, 0x34, 0x31  // compatible_brands 'mp41'
  ]);
  const digest = crypto.createHash('sha256').update(`mp4:${seed}`).digest();
  return Buffer.concat([ftypHeader, digest]);
}

/**
 * Muxes cached TTS MP3 audio with the minimalist VoiceScript AI vertical branded cover
 * into an iOS Photos / Android Gallery compatible H.264 + AAC + faststart MP4 file.
 * Includes a bounded in-memory LRU cache keyed by the TTS SHA-256 cacheKey.
 */
export class FfmpegTtsVideoService implements TtsVideoGenerator {
  private readonly cache = new Map<string, CachedVideoEntry>();
  private totalCachedBytes = 0;

  constructor(
    private readonly config: AppConfig,
    private readonly nowMsFn: () => number = () => Date.now(),
    private readonly maxEntries: number = DEFAULT_VIDEO_CACHE_MAX_ENTRIES,
    private readonly maxBytes: number = DEFAULT_VIDEO_CACHE_MAX_BYTES,
    private readonly ttlMs: number = TTS_CACHE_TTL_MS
  ) {}

  private pruneExpired(): void {
    const now = this.nowMsFn();
    for (const [key, entry] of this.cache.entries()) {
      if (entry.expiresAt <= now) {
        this.totalCachedBytes -= entry.videoBuffer.length;
        this.cache.delete(key);
      }
    }
  }

  private putCache(key: string, videoBuffer: Buffer): void {
    this.pruneExpired();

    if (videoBuffer.length > this.maxBytes) {
      return;
    }

    const existing = this.cache.get(key);
    if (existing) {
      this.totalCachedBytes -= existing.videoBuffer.length;
      this.cache.delete(key);
    }

    while (
      this.cache.size >= this.maxEntries ||
      this.totalCachedBytes + videoBuffer.length > this.maxBytes
    ) {
      const oldestKey = this.cache.keys().next().value as string | undefined;
      if (!oldestKey) break;
      const oldest = this.cache.get(oldestKey);
      if (oldest) {
        this.totalCachedBytes -= oldest.videoBuffer.length;
      }
      this.cache.delete(oldestKey);
    }

    this.cache.set(key, {
      videoBuffer,
      expiresAt: this.nowMsFn() + this.ttlMs
    });
    this.totalCachedBytes += videoBuffer.length;
  }

  getCached(cacheKey: string): RenderMp4Result | null {
    const cached = this.cache.get(cacheKey);
    if (!cached) return null;

    if (cached.expiresAt <= this.nowMsFn()) {
      this.totalCachedBytes -= cached.videoBuffer.length;
      this.cache.delete(cacheKey);
      return null;
    }

    // Refresh LRU order
    this.cache.delete(cacheKey);
    this.cache.set(cacheKey, cached);

    return {
      videoBuffer: cached.videoBuffer,
      contentType: 'video/mp4',
      cacheHit: true
    };
  }

  async renderMp4FromAudio(input: RenderMp4Input): Promise<RenderMp4Result> {
    const existing = this.getCached(input.cacheKey);
    if (existing) {
      return existing;
    }

    if (this.config.aiMode === 'mock') {
      const videoBuffer = buildMockMp4Buffer(input.cacheKey);
      this.putCache(input.cacheKey, videoBuffer);
      return {
        videoBuffer,
        contentType: 'video/mp4',
        cacheHit: false
      };
    }

    const ffmpegPath = resolveFfmpegBinaryPath();
    const coverPath = resolveCoverImagePath();
    const uniqueId = crypto.randomUUID();
    const tmpAudioPath = path.join(os.tmpdir(), `vs-tts-${uniqueId}.mp3`);
    const tmpVideoPath = path.join(os.tmpdir(), `vs-tts-${uniqueId}.mp4`);

    try {
      await fsp.writeFile(tmpAudioPath, input.audioBuffer);

      await execFileAsync(
        ffmpegPath,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-loop',
          '1',
          '-framerate',
          '1',
          '-i',
          coverPath,
          '-i',
          tmpAudioPath,
          '-c:v',
          'libx264',
          '-tune',
          'stillimage',
          '-preset',
          'ultrafast',
          '-crf',
          '28',
          '-pix_fmt',
          'yuv420p',
          '-profile:v',
          'main',
          '-level',
          '4.0',
          '-r',
          '5',
          '-threads',
          '2',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-movflags',
          '+faststart',
          '-shortest',
          '-y',
          tmpVideoPath
        ],
        {
          timeout: 60_000,
          maxBuffer: 4 * 1024 * 1024
        }
      );

      const videoBuffer = await fsp.readFile(tmpVideoPath);
      if (videoBuffer.length === 0) {
        throw new Error('FFmpeg produced an empty MP4 file.');
      }

      this.putCache(input.cacheKey, videoBuffer);

      return {
        videoBuffer,
        contentType: 'video/mp4',
        cacheHit: false
      };
    } finally {
      await Promise.allSettled([
        fsp.unlink(tmpAudioPath),
        fsp.unlink(tmpVideoPath)
      ]);
    }
  }
}
