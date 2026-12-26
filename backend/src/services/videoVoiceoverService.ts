import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { AppConfig } from '../config/env';
import { resolveFfmpegBinaryPath } from './ttsVideoService';

const execFileAsync = promisify(execFile);

export type VideoVoiceoverEncodeMode = 'stream_copy' | 'reencode';

export interface RenderVideoVoiceoverInput {
  videoBuffer: Buffer;
  videoMimeType: string;
  audioBuffer: Buffer;
}

export interface RenderVideoVoiceoverResult {
  videoBuffer: Buffer;
  contentType: 'video/mp4';
}

export interface RenderVideoVoiceoverFromFileInput {
  inputVideoPath: string;
  videoMimeType: string;
  audioBuffer: Buffer;
  outputVideoPath: string;
  expectedDurationSeconds?: number;
  onProgress?: (fraction: number, detail?: string) => void | Promise<void>;
}

export interface RenderVideoVoiceoverFromFileResult {
  sizeBytes: number;
  contentType: 'video/mp4';
  encodeMode?: VideoVoiceoverEncodeMode;
  durationMs?: number;
}

export interface VideoVoiceoverRenderer {
  renderVideoWithVoiceover(
    input: RenderVideoVoiceoverInput
  ): Promise<RenderVideoVoiceoverResult>;
  renderVideoWithVoiceoverFromFile?(
    input: RenderVideoVoiceoverFromFileInput
  ): Promise<RenderVideoVoiceoverFromFileResult>;
}

export interface VideoStreamProbeInfo {
  videoCodec: string | null;
  pixFmt: string | null;
  durationSeconds: number | null;
}

/**
 * Parses `ffmpeg -hide_banner -i <file>` output to extract video codec, pixel format,
 * and duration so we can safely select zero-reencode stream copy (`-c:v copy`) for H.264 MP4/MOV.
 */
export function parseFfmpegStreamInfo(stderr: string): VideoStreamProbeInfo {
  const videoLineMatch = stderr.match(/Stream\s+#\d+:\d+[^\n]*Video:\s*([^\n]+)/i);
  let videoCodec: string | null = null;
  let pixFmt: string | null = null;

  if (videoLineMatch) {
    const details = videoLineMatch[1];
    const codecMatch = details.match(/^([a-z0-9_]+)/i);
    if (codecMatch) {
      videoCodec = codecMatch[1].toLowerCase();
    }
    const pixMatch = details.match(/\b(yuv420p(?:10le)?|yuvj420p|yuv422p|yuv444p|nv12|rgb24)\b/i);
    if (pixMatch) {
      pixFmt = pixMatch[1].toLowerCase();
    }
  }

  let durationSeconds: number | null = null;
  const durMatch = stderr.match(/Duration:\s*(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)/i);
  if (durMatch) {
    const secs =
      Number(durMatch[1]) * 3600 +
      Number(durMatch[2]) * 60 +
      Number(durMatch[3]);
    if (Number.isFinite(secs) && secs > 0) {
      durationSeconds = secs;
    }
  }

  return { videoCodec, pixFmt, durationSeconds };
}

async function probeMediaInfoWithFfmpeg(
  ffmpegBin: string,
  filePath: string
): Promise<VideoStreamProbeInfo> {
  try {
    const { stderr, stdout } = await execFileAsync(
      ffmpegBin,
      ['-hide_banner', '-i', filePath],
      { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }
    );
    return parseFfmpegStreamInfo(`${stdout}\n${stderr}`);
  } catch (err: unknown) {
    // `ffmpeg -i <file>` without output exits with code 1 after writing stream metadata to stderr
    const e = err as { stderr?: string; stdout?: string };
    return parseFfmpegStreamInfo(`${e.stdout ?? ''}\n${e.stderr ?? ''}`);
  }
}

export function canUseFastH264StreamCopy(
  mimeType: string,
  info: VideoStreamProbeInfo
): boolean {
  if (info.videoCodec !== 'h264') return false;
  // Require standard 8-bit 4:2:0 pixel format (or unspecified) for universal iOS/Safari/Chrome playback
  if (info.pixFmt && info.pixFmt !== 'yuv420p' && info.pixFmt !== 'yuvj420p') {
    return false;
  }
  const cleanMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (cleanMime === 'video/webm') return false;
  return true;
}

/**
 * Executes ffmpeg via `spawn` (no `execFile` maxBuffer overflow!) with `-progress pipe:1`,
 * emitting throttled progress ratios and enforcing a hard timeout.
 */
async function runFfmpegStreaming(
  ffmpegBin: string,
  args: string[],
  options: {
    timeoutMs: number;
    expectedDurationSeconds?: number;
    onProgress?: (fraction: number, detail?: string) => void | Promise<void>;
    modeLabel: string;
  }
): Promise<void> {
  const fullArgs = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostats',
    '-progress',
    'pipe:1',
    ...args
  ];

  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpegBin, fullArgs, {
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stderrTail = '';
    let stdoutBuf = '';
    let settled = false;
    let timedOut = false;
    let lastProgressSentAt = 0;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore
      }
    }, options.timeoutMs);

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    };

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail += chunk.toString('utf8');
      if (stderrTail.length > 4096) {
        stderrTail = stderrTail.slice(-4096);
      }
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      if (!options.onProgress) return;
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (
          trimmed.startsWith('out_time_us=') ||
          trimmed.startsWith('out_time_ms=')
        ) {
          const rawVal = Number(trimmed.split('=')[1]);
          if (Number.isFinite(rawVal) && rawVal > 0) {
            const elapsedSeconds = rawVal / 1_000_000;
            const now = Date.now();
            if (now - lastProgressSentAt >= 1500) {
              lastProgressSentAt = now;
              const target =
                options.expectedDurationSeconds &&
                options.expectedDurationSeconds > 0
                  ? options.expectedDurationSeconds
                  : 60;
              const ratio = Math.max(0.02, Math.min(0.98, elapsedSeconds / target));
              void Promise.resolve(
                options.onProgress(ratio, options.modeLabel)
              ).catch(() => {});
            }
          }
        }
      }
    });

    child.on('error', (err) => {
      finish(err);
    });

    child.on('close', (code, signal) => {
      if (timedOut) {
        finish(
          new Error(
            `ffmpeg (${options.modeLabel}) timed out after ${Math.round(
              options.timeoutMs / 1000
            )}s`
          )
        );
        return;
      }
      if (code === 0) {
        finish();
        return;
      }
      finish(
        new Error(
          `ffmpeg (${options.modeLabel}) exited with code ${code ?? 'null'} signal ${
            signal ?? 'none'
          }: ${stderrTail.trim() || 'no stderr'}`
        )
      );
    });
  });
}

/**
 * Deterministic ISO-BMFF MP4 container stub used strictly in mock/unit-test mode.
 */
function buildMockDubbedMp4Buffer(seed: string): Buffer {
  const ftypHeader = Buffer.from([
    0x00, 0x00, 0x00, 0x18, // box size = 24 bytes
    0x66, 0x74, 0x79, 0x70, // 'ftyp'
    0x69, 0x73, 0x6f, 0x6d, // 'isom'
    0x00, 0x00, 0x02, 0x00,
    0x69, 0x73, 0x6f, 0x6d,
    0x6d, 0x70, 0x34, 0x31
  ]);
  const digest = crypto.createHash('sha256').update(`dub:${seed}`).digest();
  return Buffer.concat([ftypHeader, digest]);
}

/**
 * Merges a user-uploaded source video with synthesized AI voiceover MP3 audio via
 * the bundled static Linux x64 ffmpeg binary:
 * - Fast path: zero-reencode H.264 stream copy (`-c:v copy`) for H.264 MP4/MOV/M4V —
 *   completes a 4.5-minute 50 MB clip in ~2–5 seconds instead of ~180 seconds with
 *   minimal RAM and original video quality.
 * - Safe fallback: streaming `libx264` (`-preset ultrafast`, `-crf 26`, bounded bitrate)
 *   for non-H.264 inputs (VP8/VP9/HEVC/AV1) with live `-progress pipe:1` heartbeats.
 * - Always cleans up temporary files in `/tmp` inside `finally`.
 */
export class FfmpegVideoVoiceoverService implements VideoVoiceoverRenderer {
  constructor(private readonly config: AppConfig) {}

  async renderVideoWithVoiceoverFromFile(
    input: RenderVideoVoiceoverFromFileInput
  ): Promise<RenderVideoVoiceoverFromFileResult> {
    if (!input.audioBuffer || input.audioBuffer.length === 0) {
      throw new Error('Cannot render dubbed video from an empty audio buffer.');
    }

    const startedMs = Date.now();

    if (this.config.aiMode === 'mock') {
      const srcStat = await fsp.stat(input.inputVideoPath);
      const seed = crypto
        .createHash('sha256')
        .update(`${input.inputVideoPath}:${srcStat.size}`)
        .update(input.audioBuffer)
        .digest('hex');
      const mockBuf = buildMockDubbedMp4Buffer(seed);
      await fsp.writeFile(input.outputVideoPath, mockBuf);
      if (input.onProgress) {
        await input.onProgress(1, 'stream_copy');
      }
      return {
        sizeBytes: mockBuf.length,
        contentType: 'video/mp4',
        encodeMode: 'stream_copy',
        durationMs: Date.now() - startedMs
      };
    }

    const tempAudioDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'toorex-voiceover-audio-')
    );
    const inputAudioPath = path.join(tempAudioDir, 'voiceover.mp3');
    const ffmpegBin = resolveFfmpegBinaryPath();

    try {
      await fsp.writeFile(inputAudioPath, input.audioBuffer);

      const [videoInfo, audioInfo] = await Promise.all([
        probeMediaInfoWithFfmpeg(ffmpegBin, input.inputVideoPath),
        probeMediaInfoWithFfmpeg(ffmpegBin, inputAudioPath)
      ]);
      const targetDuration =
        audioInfo.durationSeconds ??
        input.expectedDurationSeconds ??
        videoInfo.durationSeconds ??
        60;

      // 1. Fast Path: H.264 stream copy (zero video re-encoding -> 30–50x faster on long videos)
      if (canUseFastH264StreamCopy(input.videoMimeType, videoInfo)) {
        try {
          await runFfmpegStreaming(
            ffmpegBin,
            [
              '-y',
              '-stream_loop',
              '-1',
              '-i',
              input.inputVideoPath,
              '-i',
              inputAudioPath,
              '-map',
              '0:v:0',
              '-map',
              '1:a:0',
              '-c:v',
              'copy',
              '-c:a',
              'aac',
              '-b:a',
              '128k',
              '-ac',
              '2',
              '-ar',
              '44100',
              '-movflags',
              '+faststart',
              '-shortest',
              input.outputVideoPath
            ],
            {
              timeoutMs: 120_000,
              expectedDurationSeconds: targetDuration,
              onProgress: input.onProgress,
              modeLabel: 'stream_copy'
            }
          );

          const fastStat = await fsp.stat(input.outputVideoPath);
          if (fastStat.size > 0) {
            return {
              sizeBytes: fastStat.size,
              contentType: 'video/mp4',
              encodeMode: 'stream_copy',
              durationMs: Date.now() - startedMs
            };
          }
        } catch (copyErr) {
          console.warn(
            '[Toorex Voiceover] Fast H.264 stream copy failed; falling back to libx264 re-encode:',
            copyErr instanceof Error ? copyErr.message : copyErr
          );
          await fsp.rm(input.outputVideoPath, { force: true }).catch(() => {});
        }
      }

      // 2. Fallback Path: bounded libx264 re-encode (for WebM/VP9/HEVC/AV1 or incompatible H.264)
      const maxEdge = targetDuration > 180 ? 960 : 1280;
      await runFfmpegStreaming(
        ffmpegBin,
        [
          '-y',
          '-stream_loop',
          '-1',
          '-i',
          input.inputVideoPath,
          '-i',
          inputAudioPath,
          '-map',
          '0:v:0',
          '-map',
          '1:a:0',
          '-vf',
          `scale='if(gt(iw,ih),min(${maxEdge},iw),-2)':'if(gt(iw,ih),-2,min(${maxEdge},ih))':flags=fast_bilinear,pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p`,
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '26',
          '-maxrate',
          '2500k',
          '-bufsize',
          '5000k',
          '-threads',
          '2',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-ac',
          '2',
          '-ar',
          '44100',
          '-movflags',
          '+faststart',
          '-shortest',
          input.outputVideoPath
        ],
        {
          timeoutMs: 480_000,
          expectedDurationSeconds: targetDuration,
          onProgress: input.onProgress,
          modeLabel: 'reencode'
        }
      );

      const stat = await fsp.stat(input.outputVideoPath);
      if (stat.size === 0) {
        throw new Error('ffmpeg generated an empty dubbed MP4 video.');
      }
      return {
        sizeBytes: stat.size,
        contentType: 'video/mp4',
        encodeMode: 'reencode',
        durationMs: Date.now() - startedMs
      };
    } finally {
      await fsp
        .rm(tempAudioDir, { recursive: true, force: true })
        .catch(() => {});
    }
  }

  async renderVideoWithVoiceover(
    input: RenderVideoVoiceoverInput
  ): Promise<RenderVideoVoiceoverResult> {
    if (!input.videoBuffer || input.videoBuffer.length === 0) {
      throw new Error('Cannot render dubbed video from an empty video buffer.');
    }
    if (!input.audioBuffer || input.audioBuffer.length === 0) {
      throw new Error('Cannot render dubbed video from an empty audio buffer.');
    }

    if (this.config.aiMode === 'mock') {
      const seed = crypto
        .createHash('sha256')
        .update(input.videoBuffer)
        .update(input.audioBuffer)
        .digest('hex');
      return {
        videoBuffer: buildMockDubbedMp4Buffer(seed),
        contentType: 'video/mp4'
      };
    }

    const tempDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'toorex-voiceover-')
    );
    const ext =
      input.videoMimeType === 'video/quicktime'
        ? 'mov'
        : input.videoMimeType === 'video/webm'
          ? 'webm'
          : 'mp4';
    const inputVideoPath = path.join(tempDir, `source.${ext}`);
    const outputVideoPath = path.join(tempDir, 'dubbed.mp4');

    try {
      await fsp.writeFile(inputVideoPath, input.videoBuffer);
      await this.renderVideoWithVoiceoverFromFile({
        inputVideoPath,
        videoMimeType: input.videoMimeType,
        audioBuffer: input.audioBuffer,
        outputVideoPath
      });
      const outputBuffer = await fsp.readFile(outputVideoPath);
      return {
        videoBuffer: outputBuffer,
        contentType: 'video/mp4'
      };
    } finally {
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
