import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { setAudioModeAsync } from 'expo-audio';
import * as Speech from 'expo-speech';
import { OutputLanguage } from '../types/models';
import {
  prepareTextForSpeech,
  resolveSpeechLanguage,
  SpeechPlaybackStatus,
  supportsSpeechPause
} from './speechHelpers';

export interface SpeechPlayerController {
  activeId: string | null;
  status: SpeechPlaybackStatus;
  canPause: boolean;
  playOrTogglePause: (
    id: string,
    text: string,
    outputLanguage: OutputLanguage
  ) => Promise<void>;
  stop: () => Promise<void>;
}

/**
 * Manages native Text-to-Speech playback with race-safe utterance tracking,
 * iOS silent-mode audio session activation, and automatic stop on unmount.
 */
export function useSpeechPlayer(): SpeechPlayerController {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [status, setStatus] = useState<SpeechPlaybackStatus>('idle');

  const activeIdRef = useRef<string | null>(null);
  const statusRef = useRef<SpeechPlaybackStatus>('idle');
  const runIdRef = useRef(0);
  const canPause = supportsSpeechPause(Platform.OS);

  const setPlaybackState = useCallback(
    (nextId: string | null, nextStatus: SpeechPlaybackStatus) => {
      activeIdRef.current = nextId;
      statusRef.current = nextStatus;
      setActiveId(nextId);
      setStatus(nextStatus);
    },
    []
  );

  const stop = useCallback(async () => {
    runIdRef.current += 1;
    setPlaybackState(null, 'idle');
    try {
      await Speech.stop();
    } catch {
      // Ignore native stop errors when synthesizer is already idle
    }
  }, [setPlaybackState]);

  const playOrTogglePause = useCallback(
    async (id: string, text: string, outputLanguage: OutputLanguage) => {
      const cleanedText = prepareTextForSpeech(text);
      if (!cleanedText) return;

      // Toggle pause/resume on the currently active utterance
      if (activeIdRef.current === id) {
        if (statusRef.current === 'playing') {
          if (canPause) {
            try {
              await Speech.pause();
              setPlaybackState(id, 'paused');
              return;
            } catch {
              await stop();
              return;
            }
          }
          await stop();
          return;
        }

        if (statusRef.current === 'paused') {
          try {
            await Speech.resume();
            setPlaybackState(id, 'playing');
            return;
          } catch {
            // Fall through and restart speech cleanly if resume fails
          }
        }
      }

      // Starting a new section or restarting: invalidate any prior callbacks first
      const myRunId = runIdRef.current + 1;
      runIdRef.current = myRunId;

      try {
        await Speech.stop();
      } catch {
        // Ignore if nothing was speaking
      }

      if (runIdRef.current !== myRunId) return;

      // Ensure iOS plays aloud through the main speaker (even in silent mode or right after mic recording)
      if (Platform.OS !== 'web') {
        await setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true
        }).catch(() => undefined);
      }

      if (runIdRef.current !== myRunId) return;

      setPlaybackState(id, 'playing');

      const language = resolveSpeechLanguage(outputLanguage);

      Speech.speak(cleanedText, {
        language,
        pitch: 1.0,
        rate: 1.0,
        useApplicationAudioSession: true,
        onDone: () => {
          if (runIdRef.current === myRunId) {
            setPlaybackState(null, 'idle');
          }
        },
        onStopped: () => {
          if (runIdRef.current === myRunId) {
            setPlaybackState(null, 'idle');
          }
        },
        onError: () => {
          if (runIdRef.current === myRunId) {
            setPlaybackState(null, 'idle');
          }
        }
      });
    },
    [canPause, setPlaybackState, stop]
  );

  // Always stop TTS when leaving the screen or unmounting the component
  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      void Speech.stop().catch(() => undefined);
    };
  }, []);

  return {
    activeId,
    status,
    canPause,
    playOrTogglePause,
    stop
  };
}
