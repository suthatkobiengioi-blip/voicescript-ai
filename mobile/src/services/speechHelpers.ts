import { OutputLanguage } from '../types/models';

export type SpeechPlaybackStatus = 'idle' | 'playing' | 'paused';

export const MAX_SAFE_SPEECH_CHARS = 3800;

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
 * Cleans markdown symbols and excessive whitespace so native iOS/Android TTS
 * reads scripts naturally without pronouncing formatting punctuation.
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
