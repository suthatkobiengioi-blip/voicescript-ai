import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { setAudioModeAsync, useAudioPlayer } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import * as Speech from 'expo-speech';
import { OutputLanguage, VoicePreference } from '../types/models';
import { ApiClientError, VoiceScriptApiClient } from './apiClient';
import {
  buildLocalTtsCacheFilename,
  prepareTextForTts,
  resolveSpeechLanguage,
  SpeechPlaybackStatus,
  supportsSpeechPause,
  TtsVoiceGender
} from './speechHelpers';

export type SpeechEngineMode = 'cloud' | 'fallback';

export interface SpeechPlayerController {
  activeId: string | null;
  status: SpeechPlaybackStatus;
  engine: SpeechEngineMode;
  fallbackNotice: boolean;
  canPause: boolean;
  playOrTogglePause: (
    id: string,
    text: string,
    outputLanguage: OutputLanguage,
    voiceGender?: TtsVoiceGender,
    voicePreference?: VoicePreference
  ) => Promise<void>;
  stop: () => Promise<void>;
}

const webBlobUrlCache = new Map<string, string>();

/**
 * Manages high-quality Google Cloud Text-to-Speech MP3 playback via `expo-audio`
 * with local cache reuse (`expo-file-system` on native, Blob URL on web),
 * iOS silent-mode audio session activation, automatic stop on unmount, and
 * seamless fallback to `expo-speech` if backend TTS fails or the device is offline.
 */
export function useSpeechPlayer(
  api?: VoiceScriptApiClient,
  options?: { onProRequired?: () => void }
): SpeechPlayerController {
  const player = useAudioPlayer(null, { updateInterval: 250 });

  const [activeId, setActiveId] = useState<string | null>(null);
  const [status, setStatus] = useState<SpeechPlaybackStatus>('idle');
  const [engine, setEngine] = useState<SpeechEngineMode>('cloud');
  const [fallbackNotice, setFallbackNotice] = useState(false);

  const activeIdRef = useRef<string | null>(null);
  const statusRef = useRef<SpeechPlaybackStatus>('idle');
  const engineRef = useRef<SpeechEngineMode>('cloud');
  const runIdRef = useRef(0);
  const activePlaybackContextRef = useRef<{
    id: string;
    text: string;
    outputLanguage: OutputLanguage;
    cacheFile: File | null;
  } | null>(null);

  const canPause =
    engine === 'cloud' ? true : supportsSpeechPause(Platform.OS);

  const setPlaybackState = useCallback(
    (
      nextId: string | null,
      nextStatus: SpeechPlaybackStatus,
      nextEngine: SpeechEngineMode = engineRef.current
    ) => {
      activeIdRef.current = nextId;
      statusRef.current = nextStatus;
      engineRef.current = nextEngine;
      setActiveId(nextId);
      setStatus(nextStatus);
      setEngine(nextEngine);
    },
    []
  );

  const startDeviceFallbackSpeech = useCallback(
    async (
      myRunId: number,
      id: string,
      cleanedText: string,
      outputLanguage: OutputLanguage
    ) => {
      if (runIdRef.current !== myRunId) return;

      try {
        player.pause();
      } catch {
        // Ignore if native player is already idle
      }

      if (Platform.OS !== 'web') {
        await setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true
        }).catch(() => undefined);
      }

      if (runIdRef.current !== myRunId) return;

      setFallbackNotice(true);
      setPlaybackState(id, 'playing', 'fallback');

      const language = resolveSpeechLanguage(outputLanguage);
      Speech.speak(cleanedText, {
        language,
        pitch: 1.0,
        rate: 1.0,
        useApplicationAudioSession: true,
        onDone: () => {
          if (runIdRef.current === myRunId) {
            setPlaybackState(null, 'idle', 'cloud');
          }
        },
        onStopped: () => {
          if (runIdRef.current === myRunId) {
            setPlaybackState(null, 'idle', 'cloud');
          }
        },
        onError: () => {
          if (runIdRef.current === myRunId) {
            setPlaybackState(null, 'idle', 'cloud');
          }
        }
      });
    },
    [player, setPlaybackState]
  );

  // Listen for expo-audio completion and playback errors
  useEffect(() => {
    const subscription = player.addListener('playbackStatusUpdate', (st) => {
      if (engineRef.current !== 'cloud' || !activeIdRef.current) {
        return;
      }

      if (st.didJustFinish) {
        setPlaybackState(null, 'idle', 'cloud');
        void player.seekTo(0).catch(() => undefined);
        return;
      }

      if (st.error && statusRef.current === 'playing') {
        const ctx = activePlaybackContextRef.current;
        if (ctx?.cacheFile) {
          try {
            if (ctx.cacheFile.exists) {
              ctx.cacheFile.delete();
            }
          } catch {
            // Ignore cleanup failure
          }
        }
        if (ctx) {
          const fallbackRunId = runIdRef.current;
          void startDeviceFallbackSpeech(
            fallbackRunId,
            ctx.id,
            ctx.text,
            ctx.outputLanguage
          );
        } else {
          setPlaybackState(null, 'idle', 'cloud');
        }
      }
    });

    return () => {
      subscription.remove();
    };
  }, [player, setPlaybackState, startDeviceFallbackSpeech]);

  const stop = useCallback(async () => {
    runIdRef.current += 1;
    activePlaybackContextRef.current = null;
    setFallbackNotice(false);
    setPlaybackState(null, 'idle', 'cloud');

    try {
      player.pause();
      await player.seekTo(0).catch(() => undefined);
    } catch {
      // Ignore native stop errors when audio player is already idle
    }

    try {
      await Speech.stop();
    } catch {
      // Ignore native stop errors when synthesizer is already idle
    }
  }, [player, setPlaybackState]);

  const playOrTogglePause = useCallback(
    async (
      id: string,
      text: string,
      outputLanguage: OutputLanguage,
      voiceGender: TtsVoiceGender = 'female',
      voicePreference?: VoicePreference
    ) => {
      const cleanedText = prepareTextForTts(text);
      if (!cleanedText) return;

      const resolvedTier = voicePreference?.tier ?? 'standard';
      const resolvedGender = voicePreference?.gender ?? voiceGender;
      const resolvedRegion =
        resolvedTier === 'pro' ? (voicePreference?.region ?? 'north') : undefined;

      // Toggle pause/resume/cancel on the currently active section
      if (activeIdRef.current === id) {
        if (statusRef.current === 'loading') {
          await stop();
          return;
        }

        if (statusRef.current === 'playing') {
          if (engineRef.current === 'cloud') {
            try {
              player.pause();
              setPlaybackState(id, 'paused', 'cloud');
              return;
            } catch {
              await stop();
              return;
            }
          }

          if (supportsSpeechPause(Platform.OS)) {
            try {
              await Speech.pause();
              setPlaybackState(id, 'paused', 'fallback');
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
          if (engineRef.current === 'cloud') {
            try {
              player.play();
              setPlaybackState(id, 'playing', 'cloud');
              return;
            } catch {
              // Fall through to restart cleanly
            }
          } else {
            try {
              await Speech.resume();
              setPlaybackState(id, 'playing', 'fallback');
              return;
            } catch {
              // Fall through to restart cleanly
            }
          }
        }
      }

      // Starting a new section or restarting: invalidate prior callbacks
      const myRunId = runIdRef.current + 1;
      runIdRef.current = myRunId;
      setFallbackNotice(false);

      try {
        player.pause();
      } catch {
        // Ignore if idle
      }
      try {
        await Speech.stop();
      } catch {
        // Ignore if idle
      }

      if (runIdRef.current !== myRunId) return;

      // If no API client is available, fall back directly to expo-speech
      if (!api) {
        await startDeviceFallbackSpeech(myRunId, id, cleanedText, outputLanguage);
        return;
      }

      setPlaybackState(id, 'loading', 'cloud');

      try {
        const filename = buildLocalTtsCacheFilename(
          cleanedText,
          outputLanguage,
          resolvedGender,
          resolvedTier,
          resolvedRegion
        );

        let playableUri: string;
        let cacheFileRef: File | null = null;

        if (Platform.OS === 'web') {
          const cachedBlobUrl = webBlobUrlCache.get(filename);
          if (cachedBlobUrl) {
            playableUri = cachedBlobUrl;
          } else {
            const synthesized = await api.synthesizeSpeech({
              text: cleanedText,
              language: outputLanguage,
              voiceGender: resolvedGender,
              voiceTier: resolvedTier,
              voiceRegion: resolvedRegion
            });
            if (runIdRef.current !== myRunId) return;
            const blob = new Blob([synthesized.audioBytes.slice().buffer], {
              type: 'audio/mpeg'
            });
            const blobUrl = URL.createObjectURL(blob);
            webBlobUrlCache.set(filename, blobUrl);
            playableUri = blobUrl;
          }
        } else {
          const cacheFile = new File(Paths.cache, filename);
          cacheFileRef = cacheFile;

          if (!cacheFile.exists) {
            const synthesized = await api.synthesizeSpeech({
              text: cleanedText,
              language: outputLanguage,
              voiceGender: resolvedGender,
              voiceTier: resolvedTier,
              voiceRegion: resolvedRegion
            });
            if (runIdRef.current !== myRunId) return;
            await cacheFile.write(synthesized.audioBytes);
          }
          playableUri = cacheFile.uri;
        }

        if (runIdRef.current !== myRunId) return;

        // Ensure iOS plays aloud through main speaker (even in silent mode or after mic recording)
        if (Platform.OS !== 'web') {
          await setAudioModeAsync({
            allowsRecording: false,
            playsInSilentMode: true
          }).catch(() => undefined);
        }

        if (runIdRef.current !== myRunId) return;

        activePlaybackContextRef.current = {
          id,
          text: cleanedText,
          outputLanguage,
          cacheFile: cacheFileRef
        };

        player.replace({ uri: playableUri });
        await player.seekTo(0).catch(() => undefined);

        if (runIdRef.current !== myRunId) return;

        player.play();
        setPlaybackState(id, 'playing', 'cloud');
      } catch (err: unknown) {
        if (runIdRef.current !== myRunId) return;
        if (err instanceof ApiClientError && err.info.code === 'PRO_REQUIRED') {
          setPlaybackState(null, 'idle', 'cloud');
          options?.onProRequired?.();
          return;
        }
        console.warn(
          '[VoiceScript AI] Cloud TTS failed, falling back to expo-speech:',
          err
        );
        await startDeviceFallbackSpeech(myRunId, id, cleanedText, outputLanguage);
      }
    },
    [api, options, player, setPlaybackState, startDeviceFallbackSpeech, stop]
  );

  // Always stop audio playback when leaving the screen or unmounting
  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      try {
        player.pause();
      } catch {
        // Ignore on unmount
      }
      void Speech.stop().catch(() => undefined);
    };
  }, [player]);

  return {
    activeId,
    status,
    engine,
    fallbackNotice,
    canPause,
    playOrTogglePause,
    stop
  };
}
