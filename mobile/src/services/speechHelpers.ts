import { OutputLanguage } from '../types/models';

export type SpeechPlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused';
export type TtsVoiceGender = 'female' | 'male';
export type TtsAudioSection = 'script' | 'social';

export const MAX_SAFE_SPEECH_CHARS = 3000;

/**
 * Maps generated content language to the native BCP-47 speech locale.
 * Uses vi-VN for Vietnamese and en-AU for English (Australia primary market).
 */
export function resolveSpeechLanguage(
  outputLanguage: OutputLanguage
): 'vi-VN' | 'en-AU' {
  return outputLanguage === 'vi' ? 'vi-VN' : 'en-AU';
}

/**
 * expo-speech pause()/resume() is natively supported on iOS and Web,
 * while Android's native TextToSpeech engine only supports stop().
 */
export function supportsSpeechPause(platformOs: string): boolean {
  return platformOs !== 'android';
}

const SECTION_HEADER_KEYWORDS =
  '(?:hook|mở\\s*đầu|intro|opening|nội\\s*dung\\s*chính|nội\\s*dung|thân\\s*bài|main\\s*body|body|kết\\s*mở|kết\\s*bài|kết\\s*luận|kết\\s*thúc|kết|soft\\s*closing|closing|outro|cta|call\\s*to\\s*action)';

const OPTIONAL_TIMESTAMP =
  '(?:\\s*(?:\\([^)\\n]{1,30}\\)|[0-9]{1,2}(?::[0-9]{2})?\\s*[-–—]\\s*[0-9]{1,2}(?::[0-9]{2})?s?))?';

const STANDALONE_HEADER_LINE_REGEX = new RegExp(
  `^\\s*(?:(?:[-*•]|[0-9]+[.)])\\s*)?${SECTION_HEADER_KEYWORDS}${OPTIONAL_TIMESTAMP}\\s*:?\\s*$`,
  'iu'
);

const INLINE_HEADER_PREFIX_REGEX = new RegExp(
  `^\\s*(?:(?:[-*•]|[0-9]+[.)])\\s*)?${SECTION_HEADER_KEYWORDS}${OPTIONAL_TIMESTAMP}\\s*(?::|[-–—]+)\\s*`,
  'iu'
);

/**
 * Strips structural script headers & timestamps (e.g. [HOOK 0–3s], [NỘI DUNG CHÍNH 4–48s],
 * [KẾT MỞ 49–60s], [SOFT CLOSING 49–60s], [00:00 - 00:03], [CTA], "Hook:", "Nội dung chính:",
 * "Main body:", "Closing:") so TTS voices sound completely natural while keeping the on-screen
 * script structure intact for visual reading.
 */
export function stripScriptSectionHeaders(rawText: string): string {
  const withoutMarkdown = rawText
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\r\n/g, '\n');

  const paragraphs: string[] = [];

  for (const rawLine of withoutMarkdown.split('\n')) {
    // 1. Remove any bracketed structural labels or timestamps like [HOOK 0-5s], [00:00 - 00:03], [KẾT MỞ 49–60s]
    let line = rawLine.replace(/\[[^\]\n]{1,80}\]\s*:?\s*/g, '');

    // 2. Skip standalone structural heading lines (e.g. "Hook", "Nội dung chính", "Soft Closing")
    if (STANDALONE_HEADER_LINE_REGEX.test(line)) {
      continue;
    }

    // 3. Strip inline start-of-line structural prefixes (e.g. "Hook:", "Nội dung chính:", "Kết:", "Main body:", "Closing:")
    line = line.replace(INLINE_HEADER_PREFIX_REGEX, '');

    // 4. Clean up any stray leading punctuation or extra spaces
    line = line
      .replace(/^[:\-–—]+\s*/, '')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();

    if (!line) {
      continue;
    }

    // Ensure a natural pause between script sections when joining paragraphs
    const withNaturalEnd = /[.!?…:;]$/.test(line) ? line : `${line}.`;
    paragraphs.push(withNaturalEnd);
  }

  return paragraphs.join('\n\n').trim();
}

/**
 * Prepares script or social post text for natural TTS synthesis (Cloud TTS & expo-speech):
 * strips structural headers/timestamps, cleans markdown, normalizes pauses, and enforces
 * the safe character limit so playback and MP3 download share the exact same cache key.
 */
export function prepareTextForTts(
  rawText: string,
  maxLength: number = MAX_SAFE_SPEECH_CHARS
): string {
  const cleaned = stripScriptSectionHeaders(rawText);

  if (cleaned.length <= maxLength) {
    return cleaned;
  }

  return `${cleaned.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

/**
 * Alias kept for backward compatibility with existing callers/tests.
 */
export function prepareTextForSpeech(
  rawText: string,
  maxLength: number = MAX_SAFE_SPEECH_CHARS
): string {
  return prepareTextForTts(rawText, maxLength);
}

/**
 * Produces a compact deterministic cache filename for a given TTS text,
 * language, and voice gender so replaying a script reuses the local MP3 file.
 */
export function buildLocalTtsCacheFilename(
  normalizedText: string,
  outputLanguage: OutputLanguage,
  voiceGender: TtsVoiceGender = 'female'
): string {
  const input = `${outputLanguage}|${voiceGender}|${normalizedText}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex = `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0)
    .toString(16)
    .padStart(8, '0')}`;
  return `voicescript_tts_${outputLanguage}_${voiceGender}_${hex}.mp3`;
}

/**
 * Produces a clear, human-friendly MP3 filename for saving/sharing via
 * iOS Files, AirDrop, or Android share sheet (e.g. voicescript-script-vi.mp3).
 */
export function buildExportAudioFilename(
  section: TtsAudioSection,
  outputLanguage: OutputLanguage
): string {
  return `voicescript-${section}-${outputLanguage}.mp3`;
}
