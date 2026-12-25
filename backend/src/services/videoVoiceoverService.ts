import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { AppConfig } from '../config/env';
import { resolveFfmpegBinaryPath } from './ttsVideoService';

const execFileAsync = promisify(execFile);

export interface RenderVideoVoiceoverInput {
  videoBuffer: Buffer;
  videoMimeType: string;
  audioBuffer: Buffer;
}

export interface RenderVideoVoiceoverResult {
  videoBuffer: Buffer;
  contentType: 'video/mp4';
}

export interface VideoVoiceoverRenderer {
  renderVideoWithVoiceover(
    input: RenderVideoVoiceoverInput
  ): Promise<RenderVideoVoiceoverResult>;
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
 * - Replaces/mutes original video audio track (`-map 0:v:0 -map 1:a:0`)
 * - Loops short clips or trims long clips smoothly to match the AI voiceover (`-stream_loop -1` + `-shortest`)
 * - Outputs iOS Photos & TikTok/Reels-ready H.264 (`libx264`, `yuv420p`) + `aac` + `faststart` MP4
 * - Keeps Cloud Run 1Gi RAM usage bounded (`-preset ultrafast`, `-threads 2`, max 1280px long edge)
 * - Always cleans up temporary files in `/tmp` inside `finally`.
 */
export class FfmpegVideoVoiceoverService implements VideoVoiceoverRenderer {
  constructor(private readonly config: AppConfig) {}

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
    const inputAudioPath = path.join(tempDir, 'voiceover.mp3');
    const outputVideoPath = path.join(tempDir, 'dubbed.mp4');
    const ffmpegBin = resolveFfmpegBinaryPath();

    try {
      await Promise.all([
        fsp.writeFile(inputVideoPath, input.videoBuffer),
        fsp.writeFile(inputAudioPath, input.audioBuffer)
      ]);

      await execFileAsync(
        ffmpegBin,
        [
          '-y',
          '-stream_loop',
          '-1',
          '-i',
          inputVideoPath,
          '-i',
          inputAudioPath,
          '-map',
          '0:v:0',
          '-map',
          '1:a:0',
          '-vf',
          "scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))':flags=fast_bilinear,pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p",
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '24',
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
          outputVideoPath
        ],
        {
          timeout: 120_000,
          maxBuffer: 4 * 1024 * 1024
        }
      );

      const outputBuffer = await fsp.readFile(outputVideoPath);
      if (outputBuffer.length === 0) {
        throw new Error('ffmpeg generated an empty dubbed MP4 video.');
      }

      return {
        videoBuffer: outputBuffer,
        contentType: 'video/mp4'
      };
    } finally {
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
