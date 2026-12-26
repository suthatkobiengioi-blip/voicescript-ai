import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { OutputLanguage } from '../types/domain';
import { resolveFfmpegBinaryPath } from './ttsVideoService';

const execFileAsync = promisify(execFile);

export const MAX_VIDEO_DURATION_SECONDS = 600; // 10 minutes hard ceiling

/**
 * Natural speaking cadence by output language before TTS pause buffer:
 * - Vietnamese: ~2.4 words/sec (~144 words/min)
 * - English: ~2.3 words/sec (~138 words/min)
 */
export const VIDEO_SPEAKING_RATE_WPS: Record<OutputLanguage, number> = {
  vi: 2.4,
  en: 2.3
};

/**
 * Deduct 8% (within 5–10% target range) for natural TTS breath & section pauses.
 */
export const TTS_PAUSE_DEDUCTION_RATIO = 0.08;

/**
 * Maximum acceptable deviation (±20%) from targetWordCount before controlled adjustment.
 */
export const WORD_COUNT_TOLERANCE_RATIO = 0.2;

export interface VideoWordBudget {
  durationSeconds: number;
  outputLanguage: OutputLanguage;
  baseWordsPerSecond: number;
  effectiveWordsPerSecond: number;
  targetWordCount: number;
  minWordCount: number;
  maxWordCount: number;
  hookEndSecond: number;
  bodyStartSecond: number;
  bodyEndSecond: number;
  closingStartSecond: number;
}

export interface WordCountDeviation {
  status: 'within_range' | 'too_short' | 'too_long';
  wordCount: number;
  targetWordCount: number;
  minWordCount: number;
  maxWordCount: number;
  deviationRatio: number;
}

/**
 * Resolves `ffprobe` if installed alongside bundled ffmpeg or on system PATH.
 */
export function resolveFfprobeBinaryPath(): string {
  const candidates = [
    path.resolve(
      __dirname,
      '../../node_modules/@ffprobe-installer/linux-x64/ffprobe'
    ),
    path.resolve(
      process.cwd(),
      'node_modules/@ffprobe-installer/linux-x64/ffprobe'
    ),
    '/usr/bin/ffprobe',
    '/usr/local/bin/ffprobe'
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      try {
        fs.chmodSync(candidate, 0o755);
      } catch {
        // Ignore chmod errors on read-only mounts
      }
      return candidate;
    }
  }

  return 'ffprobe';
}

function normalizePositiveDuration(value: unknown): number | null {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }
  return Math.round(numeric * 100) / 100;
}

/**
 * Parses video duration in seconds from:
 * 1. `ffprobe -of json` output (`format.duration` or `streams[].duration`)
 * 2. Plain numeric `ffprobe` stdout (e.g. `"42.560000"`)
 * 3. `ffmpeg -i` stderr line (`Duration: HH:MM:SS.xx`)
 */
export function parseFfprobeDuration(rawOutput: string): number | null {
  const trimmed = rawOutput.trim();
  if (!trimmed) return null;

  // 1. JSON output from ffprobe -of json
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        format?: { duration?: string | number };
        streams?: Array<{ duration?: string | number }>;
      };
      const formatDur = normalizePositiveDuration(parsed.format?.duration);
      if (formatDur !== null) {
        return formatDur;
      }
      if (Array.isArray(parsed.streams)) {
        let maxStreamDur: number | null = null;
        for (const stream of parsed.streams) {
          const dur = normalizePositiveDuration(stream?.duration);
          if (dur !== null && (maxStreamDur === null || dur > maxStreamDur)) {
            maxStreamDur = dur;
          }
        }
        if (maxStreamDur !== null) {
          return maxStreamDur;
        }
      }
    } catch {
      // Fall through to plain/regex parsers
    }
  }

  // 2. Plain numeric output (ffprobe -show_entries format=duration -of default=nk=1:nw=1)
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return normalizePositiveDuration(trimmed);
  }

  // 3. `Duration: HH:MM:SS.xx` (ffmpeg -i stderr fallback)
  const hhmmssMatch = trimmed.match(
    /Duration:\s*(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)/i
  );
  if (hhmmssMatch) {
    const hours = Number(hhmmssMatch[1]);
    const minutes = Number(hhmmssMatch[2]);
    const seconds = Number(hhmmssMatch[3]);
    const total = hours * 3600 + minutes * 60 + seconds;
    return normalizePositiveDuration(total);
  }

  return null;
}

/**
 * Probes exact video duration (in seconds) directly from an existing local file path
 * (e.g., streamed from GCS into `/tmp`) without loading large videos into Node RAM.
 */
export async function probeVideoDurationFromFile(
  inputPath: string,
  options?: { ffprobePath?: string; ffmpegPath?: string }
): Promise<number | null> {
  const ffprobeBin = options?.ffprobePath ?? resolveFfprobeBinaryPath();
  try {
    const { stdout } = await execFileAsync(
      ffprobeBin,
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration:stream=duration',
        '-of',
        'json',
        inputPath
      ],
      { timeout: 25_000, maxBuffer: 2 * 1024 * 1024 }
    );
    const probed = parseFfprobeDuration(stdout);
    if (probed !== null) {
      return probed;
    }
  } catch {
    // Fall back to bundled static ffmpeg demuxer (always available on Cloud Run nodejs22)
  }

  const ffmpegBin = options?.ffmpegPath ?? resolveFfmpegBinaryPath();
  try {
    const { stderr, stdout } = await execFileAsync(
      ffmpegBin,
      ['-hide_banner', '-i', inputPath],
      { timeout: 25_000, maxBuffer: 2 * 1024 * 1024 }
    );
    return parseFfprobeDuration(`${stdout}\n${stderr}`);
  } catch (err: unknown) {
    // `ffmpeg -i <file>` without an output exits code 1 after printing stream metadata to stderr
    const execErr = err as { stderr?: string; stdout?: string };
    const combined = `${execErr.stdout ?? ''}\n${execErr.stderr ?? ''}`;
    return parseFfprobeDuration(combined);
  }
}

/**
 * Probes exact video duration (in seconds) using `ffprobe`, falling back seamlessly
 * to the bundled static `ffmpeg -i` demuxer when `ffprobe` is unavailable on the host.
 * Always cleans up temporary files in `finally`.
 */
export async function probeVideoDuration(
  videoBuffer: Buffer,
  mimeType: string,
  options?: { ffprobePath?: string; ffmpegPath?: string }
): Promise<number | null> {
  if (!videoBuffer || videoBuffer.length < 32) {
    return null;
  }

  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'toorex-probe-'));
  const ext =
    mimeType === 'video/quicktime'
      ? 'mov'
      : mimeType === 'video/webm'
        ? 'webm'
        : mimeType === 'video/3gpp'
          ? '3gp'
          : 'mp4';
  const inputPath = path.join(tempDir, `input.${ext}`);

  try {
    await fsp.writeFile(inputPath, videoBuffer);
    return await probeVideoDurationFromFile(inputPath, options);
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Formats seconds cleanly as `mm:ss` (e.g. `00:42`, `02:15`).
 */
export function formatDurationMmSs(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Calculates target spoken word count and ±20% min–max bounds for a given video
 * duration and output language, deducting 8% (5–10% buffer) for natural TTS pauses.
 */
export function calculateVideoWordBudget(
  durationSeconds: number,
  outputLanguage: OutputLanguage
): VideoWordBudget {
  const safeDuration =
    Number.isFinite(durationSeconds) && durationSeconds > 0
      ? Math.min(MAX_VIDEO_DURATION_SECONDS, Math.max(1, Math.round(durationSeconds)))
      : 60;

  const baseWordsPerSecond = VIDEO_SPEAKING_RATE_WPS[outputLanguage];
  const effectiveWordsPerSecond =
    Math.round(baseWordsPerSecond * (1 - TTS_PAUSE_DEDUCTION_RATIO) * 1000) /
    1000;

  const targetWordCount = Math.max(
    8,
    Math.round(safeDuration * effectiveWordsPerSecond)
  );
  const minWordCount = Math.max(
    5,
    Math.round(targetWordCount * (1 - WORD_COUNT_TOLERANCE_RATIO))
  );
  const maxWordCount = Math.max(
    minWordCount + 4,
    Math.round(targetWordCount * (1 + WORD_COUNT_TOLERANCE_RATIO))
  );

  // Dynamic 3-section timestamp markers proportional to actual video length
  const hookEndSecond =
    safeDuration <= 12
      ? Math.max(2, Math.round(safeDuration * 0.25))
      : safeDuration <= 90
        ? Math.min(5, Math.max(3, Math.round(safeDuration * 0.1)))
        : Math.min(8, Math.round(safeDuration * 0.06));

  const closingSpan = Math.max(
    2,
    Math.min(15, Math.round(safeDuration * 0.18))
  );
  const closingStartSecond = Math.max(
    hookEndSecond + 2,
    safeDuration - closingSpan
  );
  const bodyStartSecond = Math.min(hookEndSecond + 1, closingStartSecond - 1);
  const bodyEndSecond = Math.max(bodyStartSecond, closingStartSecond - 1);

  return {
    durationSeconds: safeDuration,
    outputLanguage,
    baseWordsPerSecond,
    effectiveWordsPerSecond,
    targetWordCount,
    minWordCount,
    maxWordCount,
    hookEndSecond,
    bodyStartSecond,
    bodyEndSecond,
    closingStartSecond
  };
}

const STAGE_DIRECTION_KEYWORDS =
  /(?:cười|mỉm\s*cười|nhạc|âm\s*thanh|hiệu\s*ứng|chuyển\s*cảnh|cảnh\s*quay|góc\s*quay|cận\s*cảnh|toàn\s*cảnh|ngừng|nghỉ|nhấn\s*giọng|giọng\s*trầm|giọng\s*vui|vỗ\s*tay|gật\s*đầu|chỉ\s*tay|quay\s*mặt|zoom|fade|cut\s+to|close[- ]?up|wide\s+shot|b-roll|pause|beat|smiles?|laughs?|chuckles?|sighs?|music|sfx|sound\s+effect|voiceover|narrator|on[- ]?screen|text\s+overlay|transition|whisper(?:s|ing)?)/iu;

/**
 * Removes inline stage/camera/sound cues like `(cười)`, `(nhạc nền nổi lên)`,
 * `(pause)`, `(music fades in)` from TTS narration while preserving structural
 * section headers (`[HOOK ...]`, `[NỘI DUNG CHÍNH ...]`, `[KẾT MỞ ...]`) and
 * ordinary parenthetical clarifications.
 */
export function stripStageDirectionsFromScript(script: string): string {
  return script
    .replace(/\(([^()\n]{1,80})\)/g, (full, inner: string) =>
      STAGE_DIRECTION_KEYWORDS.test(inner) ? ' ' : full
    )
    .replace(/\*([^*\n]{1,60})\*/g, (full, inner: string) =>
      STAGE_DIRECTION_KEYWORDS.test(inner) ? ' ' : full
    )
    .replace(/\[([^\]\n]{1,80})\]/g, (full, inner: string) => {
      // Keep the 3 canonical structural section headers
      if (
        /^(?:HOOK|NỘI\s*DUNG\s*CHÍNH|MAIN\s*BODY|KẾT\s*MỞ|SOFT\s*CLOSING|CLOSING)/iu.test(
          inner.trim()
        )
      ) {
        return full;
      }
      return STAGE_DIRECTION_KEYWORDS.test(inner) ? ' ' : full;
    })
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.;:!?])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Strips structural section headers and stage directions before counting
 * actual spoken TTS words.
 */
export function stripScriptHeadersForWordCount(script: string): string {
  const withoutStageCues = stripStageDirectionsFromScript(script);
  return withoutStageCues
    .replace(/\[[^\]\n]{1,80}\]/g, ' ')
    .replace(
      /^(?:Hook|Nội\s*dung\s*chính|Main\s*body|Kết\s*mở|Soft\s*closing|Closing)\s*:\s*/gim,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Counts actual spoken words in a script (excluding structural bracket headers
 * and standalone punctuation). Works accurately for both Vietnamese and English.
 */
export function countSpokenScriptWords(script: string): number {
  const spoken = stripScriptHeadersForWordCount(script);
  if (!spoken) return 0;

  const tokens = spoken.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu);
  return tokens ? tokens.length : 0;
}

export function evaluateWordCountDeviation(
  wordCount: number,
  budget: VideoWordBudget
): WordCountDeviation {
  const deviationRatio =
    budget.targetWordCount > 0
      ? (wordCount - budget.targetWordCount) / budget.targetWordCount
      : 0;

  if (wordCount < budget.minWordCount) {
    return {
      status: 'too_short',
      wordCount,
      targetWordCount: budget.targetWordCount,
      minWordCount: budget.minWordCount,
      maxWordCount: budget.maxWordCount,
      deviationRatio
    };
  }
  if (wordCount > budget.maxWordCount) {
    return {
      status: 'too_long',
      wordCount,
      targetWordCount: budget.targetWordCount,
      minWordCount: budget.minWordCount,
      maxWordCount: budget.maxWordCount,
      deviationRatio
    };
  }
  return {
    status: 'within_range',
    wordCount,
    targetWordCount: budget.targetWordCount,
    minWordCount: budget.minWordCount,
    maxWordCount: budget.maxWordCount,
    deviationRatio
  };
}

const VI_EXPANSION_SENTENCES: readonly string[] = [
  'Từng chi tiết nhỏ trong khung hình đều góp phần làm rõ mạch câu chuyện một cách tự nhiên.',
  'Khi quan sát kỹ nhịp chuyển động và thông điệp xuyên suốt, mọi ý chính đều gắn kết mạch lạc.',
  'Chính cách kể chậm rãi, rõ trọng tâm giúp người xem dễ nắm bắt trọn vẹn giá trị của khoảnh khắc này.',
  'Mỗi đoạn chuyển tiếp gọn gàng đều giữ cho cảm xúc liền mạch từ giây đầu tiên đến phút cuối.'
];

const EN_EXPANSION_SENTENCES: readonly string[] = [
  'Every small detail on screen connects naturally to carry the main story forward.',
  'When each visual moment flows at an unhurried pace, the core takeaway lands with quiet clarity.',
  'Focusing on one clear idea at a time keeps the narrative grounded from the opening frame to the end.',
  'That simple rhythm makes the entire message feel effortless and easy to absorb.'
];

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?…])\s+/u)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function trimTextToWordLimit(text: string, maxWords: number): string {
  if (maxWords <= 0) return '';
  const sentences = splitSentences(text);
  if (sentences.length > 1) {
    const kept: string[] = [];
    let count = 0;
    for (const sentence of sentences) {
      const sentenceWords = countSpokenScriptWords(sentence);
      if (kept.length > 0 && count + sentenceWords > maxWords) {
        break;
      }
      if (count + sentenceWords <= maxWords) {
        kept.push(sentence);
        count += sentenceWords;
      } else {
        break;
      }
    }
    if (kept.length > 0) {
      return kept.join(' ');
    }
  }

  // Fallback: trim cleanly on word boundary and end with a period
  const words = text.trim().split(/\s+/);
  const sliced = words.slice(0, maxWords).join(' ').replace(/[,;:\-–—]+$/u, '');
  return /[.!?…]$/.test(sliced) ? sliced : `${sliced}.`;
}

/**
 * Controlled deterministic length guardrail used when spoken narration still
 * falls outside ±20% of `budget.targetWordCount` (either after AI rewrite or in
 * mock/sandbox mode). Preserves the 3-section structure and never introduces
 * Meta engagement bait or stage directions.
 */
export function adjustScriptLengthDeterministically(
  script: string,
  budget: VideoWordBudget
): string {
  const cleaned = stripStageDirectionsFromScript(script);
  const initialCount = countSpokenScriptWords(cleaned);
  const evalResult = evaluateWordCountDeviation(initialCount, budget);

  if (evalResult.status === 'within_range') {
    return cleaned;
  }

  // Split into sections by blank lines or section headers
  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  if (evalResult.status === 'too_long') {
    if (paragraphs.length >= 3) {
      const hook = paragraphs[0];
      const closing = paragraphs[paragraphs.length - 1];
      const bodyRaw = paragraphs.slice(1, -1).join(' ');
      const bodyHeaderMatch = bodyRaw.match(/^(\[[^\]\n]{1,80}\]\s*)/);
      const bodyHeader = bodyHeaderMatch ? bodyHeaderMatch[1] : '';
      const bodyText = bodyHeaderMatch
        ? bodyRaw.slice(bodyHeader.length).trim()
        : bodyRaw;

      const fixedWords =
        countSpokenScriptWords(hook) + countSpokenScriptWords(closing);
      const allowedBodyWords = budget.targetWordCount - fixedWords;

      if (allowedBodyWords >= 6) {
        const trimmedBody = trimTextToWordLimit(bodyText, allowedBodyWords);
        const candidate = [hook, `${bodyHeader}${trimmedBody}`, closing].join(
          '\n\n'
        );
        if (countSpokenScriptWords(candidate) <= budget.maxWordCount) {
          return candidate;
        }
      }

      // If even Hook + Closing alone exceed maxWordCount (e.g. very short 5–10s clip),
      // trim each block proportionally around targetWordCount.
      const hookHeaderMatch = hook.match(/^(\[[^\]\n]{1,80}\]\s*)/);
      const hookHeader = hookHeaderMatch ? hookHeaderMatch[1] : '';
      const hookText = hookHeaderMatch
        ? hook.slice(hookHeader.length).trim()
        : hook;

      const closingHeaderMatch = closing.match(/^(\[[^\]\n]{1,80}\]\s*)/);
      const closingHeader = closingHeaderMatch ? closingHeaderMatch[1] : '';
      const closingText = closingHeaderMatch
        ? closing.slice(closingHeader.length).trim()
        : closing;

      const hookLimit = Math.max(3, Math.round(budget.targetWordCount * 0.25));
      const closingLimit = Math.max(
        3,
        Math.round(budget.targetWordCount * 0.25)
      );
      const bodyLimit = Math.max(
        3,
        budget.targetWordCount - hookLimit - closingLimit
      );

      return [
        `${hookHeader}${trimTextToWordLimit(hookText, hookLimit)}`,
        `${bodyHeader}${trimTextToWordLimit(bodyText, bodyLimit)}`,
        `${closingHeader}${trimTextToWordLimit(closingText, closingLimit)}`
      ].join('\n\n');
    }

    const headerMatch = cleaned.match(/^(\[[^\]\n]{1,80}\]\s*)/);
    const header = headerMatch ? headerMatch[1] : '';
    const body = headerMatch ? cleaned.slice(header.length).trim() : cleaned;
    return `${header}${trimTextToWordLimit(body, budget.targetWordCount)}`;
  }

  // `too_short`: gently expand the middle section without exceeding maxWordCount
  const bank =
    budget.outputLanguage === 'vi'
      ? VI_EXPANSION_SENTENCES
      : EN_EXPANSION_SENTENCES;
  const targetIndex = paragraphs.length >= 3 ? 1 : paragraphs.length - 1;
  const nextParagraphs = [...paragraphs];

  let idx = 0;
  let guard = 0;
  while (
    countSpokenScriptWords(nextParagraphs.join('\n\n')) < budget.minWordCount &&
    guard < 16
  ) {
    const addition = bank[idx % bank.length];
    const currentTotal = countSpokenScriptWords(nextParagraphs.join('\n\n'));
    const additionWords = countSpokenScriptWords(addition);
    if (currentTotal + additionWords > budget.maxWordCount) {
      const remaining = Math.max(1, budget.targetWordCount - currentTotal);
      nextParagraphs[targetIndex] =
        `${nextParagraphs[targetIndex]} ${trimTextToWordLimit(addition, remaining)}`;
      break;
    }
    nextParagraphs[targetIndex] = `${nextParagraphs[targetIndex]} ${addition}`;
    idx += 1;
    guard += 1;
  }

  return nextParagraphs.join('\n\n');
}
