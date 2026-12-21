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

/**
 * Cleans markdown symbols and excessive whitespace so TTS engines
 * read scripts naturally without pronouncing formatting punctuation.
 */
export function prepareTextForSpeech(
  rawText: string,
  maxLength: number = MAX_SAFE_SPEECH_CHARS
): string {
  const cleaned = rawText
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  if (cleaned.length <= maxLength) {
    return cleaned;
  }

  return `${cleaned.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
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
