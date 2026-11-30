import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_MAX_VOICE_DURATION_SECONDS,
  classifyMicrophoneError,
  collectMicrophoneDiagnostics,
  computeNormalizedAudioLevel,
  detectMicrophoneEnvironment,
  isBrowserVoiceCaptureSupported,
  selectSupportedAudioMimeType,
} from '../../utils/voiceInputLogic';

export interface RecordedAudioClip {
  blob: Blob;
  mimeType: string;
  durationSeconds: number;
}

export interface UseVoiceCaptureOptions {
  maxDurationSeconds?: number;
  onRecordingComplete: (clip: RecordedAudioClip) => void;
  onRecordingError: (message: string) => void;
}

export interface UseVoiceCaptureReturn {
  isSupported: boolean;
  unsupportedReason?: string;
  isRecording: boolean;
  isRequestingPermission: boolean;
  elapsedSeconds: number;
  audioLevel: number;
  maxDurationSeconds: number;
  startRecording: () => Promise<boolean>;
  stopRecording: () => void;
  cancelRecording: () => void;
}

export function useVoiceCapture(options: UseVoiceCaptureOptions): UseVoiceCaptureReturn {
  const maxDurationSeconds =
    options.maxDurationSeconds ?? DEFAULT_MAX_VOICE_DURATION_SECONDS;

  const support = isBrowserVoiceCaptureSupported();
  const [isRecording, setIsRecording] = useState(false);
  const [isRequestingPermission, setIsRequestingPermission] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);

  const onCompleteRef = useRef(options.onRecordingComplete);
  const onErrorRef = useRef(options.onRecordingError);
  onCompleteRef.current = options.onRecordingComplete;
  onErrorRef.current = options.onRecordingError;

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtMsRef = useRef<number>(0);
  const cancelledRef = useRef<boolean>(false);
  const activeMimeTypeRef = useRef<string>('audio/webm');

  const cleanupResources = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      mediaStreamRef.current = null;
    }
    if (audioContextRef.current) {
      const ctx = audioContextRef.current;
      audioContextRef.current = null;
      analyserRef.current = null;
      if (ctx.state !== 'closed') {
        ctx.close().catch(() => {
          // Ignore audio context close errors
        });
      }
    }
    mediaRecorderRef.current = null;
    setIsRecording(false);
    setIsRequestingPermission(false);
    setAudioLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors on unmount
        }
      }
      cleanupResources();
    };
  }, [cleanupResources]);

  const stopRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') {
      cleanupResources();
      return;
    }
    cancelledRef.current = false;
    try {
      recorder.stop();
    } catch {
      cleanupResources();
      onErrorRef.current('Unable to finalize audio recording. Please try again.');
    }
  }, [cleanupResources]);

  const cancelRecording = useCallback(() => {
    cancelledRef.current = true;
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore
      }
    }
    chunksRef.current = [];
    cleanupResources();
    setElapsedSeconds(0);
  }, [cleanupResources]);

  const startRecording = useCallback(async (): Promise<boolean> => {
    const currentSupport = isBrowserVoiceCaptureSupported();
    if (!currentSupport.supported) {
      if (import.meta.env.DEV) {
        const env = detectMicrophoneEnvironment();
        void collectMicrophoneDiagnostics({
          env,
          error: new Error(currentSupport.reason ?? 'Voice recording is not supported.'),
        }).then((diagnostics) => {
          console.warn('[BrandFlow Voice Permission Diagnostics]', diagnostics);
        });
      }
      onErrorRef.current(
        currentSupport.reason ?? 'Voice recording is not supported in this browser.',
      );
      return false;
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      return false;
    }

    cancelledRef.current = false;
    chunksRef.current = [];
    setElapsedSeconds(0);
    setAudioLevel(0);
    setIsRequestingPermission(true);

    try {
      // Request microphone directly inside the user click gesture without querying
      // navigator.permissions beforehand (so Chrome can present its native prompt).
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (constraintErr) {
        const errName =
          constraintErr && typeof constraintErr === 'object'
            ? (constraintErr as { name?: string }).name
            : '';
        if (errName === 'OverconstrainedError' || errName === 'ConstraintNotSatisfiedError') {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } else {
          throw constraintErr;
        }
      }

      if (cancelledRef.current) {
        for (const track of stream.getTracks()) track.stop();
        setIsRequestingPermission(false);
        return false;
      }

      mediaStreamRef.current = stream;

      const selectedMime = selectSupportedAudioMimeType(
        typeof MediaRecorder !== 'undefined' ? MediaRecorder : null,
      );
      const recorderOptions: MediaRecorderOptions = {};
      if (selectedMime) {
        recorderOptions.mimeType = selectedMime;
      }

      const recorder = new MediaRecorder(stream, recorderOptions);
      mediaRecorderRef.current = recorder;
      activeMimeTypeRef.current = recorder.mimeType || selectedMime || 'audio/webm';

      // Set up live audio-level meter safely (optional graceful fallback if AudioContext blocked)
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (AudioCtx) {
          const audioCtx = new AudioCtx();
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          audioContextRef.current = audioCtx;
          analyserRef.current = analyser;

          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          let lastSampleAt = 0;
          let lastReportedLevel = -1;
          const sampleLevel = (nowMs: number) => {
            if (!analyserRef.current) return;
            if (nowMs - lastSampleAt >= 60) {
              lastSampleAt = nowMs;
              analyserRef.current.getByteTimeDomainData(dataArray);
              const nextLevel = Math.round(computeNormalizedAudioLevel(dataArray) * 50) / 50;
              if (Math.abs(nextLevel - lastReportedLevel) >= 0.02) {
                lastReportedLevel = nextLevel;
                setAudioLevel(nextLevel);
              }
            }
            rafRef.current = requestAnimationFrame(sampleLevel);
          };
          rafRef.current = requestAnimationFrame(sampleLevel);
        }
      } catch {
        // Audio metering is visual enhancement only; recording continues cleanly
      }

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        const wasCancelled = cancelledRef.current;
        cleanupResources();
        if (!wasCancelled) {
          onErrorRef.current('Recording stopped unexpectedly due to an audio error. Please try again.');
        }
      };

      recorder.onstop = () => {
        const wasCancelled = cancelledRef.current;
        const durationSeconds = Math.max(
          0.5,
          Number(((Date.now() - startedAtMsRef.current) / 1000).toFixed(2)),
        );
        const mimeType = recorder.mimeType || activeMimeTypeRef.current || 'audio/webm';
        const recordedChunks = chunksRef.current;
        chunksRef.current = [];
        cleanupResources();

        if (wasCancelled) {
          return;
        }

        const blob = new Blob(recordedChunks, { type: mimeType });
        if (blob.size === 0) {
          onErrorRef.current(
            'No audio data was captured. Please check your microphone and try again.',
          );
          return;
        }

        onCompleteRef.current({
          blob,
          mimeType: blob.type || mimeType,
          durationSeconds,
        });
      };

      startedAtMsRef.current = Date.now();
      recorder.start(250);
      setIsRequestingPermission(false);
      setIsRecording(true);

      timerRef.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startedAtMsRef.current) / 1000);
        setElapsedSeconds((prev) => (prev === elapsed ? prev : elapsed));
        if (elapsed >= maxDurationSeconds) {
          if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
            mediaRecorderRef.current.stop();
          }
        }
      }, 250);

      return true;
    } catch (err) {
      cleanupResources();
      const env = detectMicrophoneEnvironment();
      const classified = classifyMicrophoneError(err, {
        isInIframe: env.isInIframe,
        permissionsPolicyAllowsMicrophone: env.permissionsPolicyAllowsMicrophone,
      });
      if (import.meta.env.DEV) {
        void collectMicrophoneDiagnostics({ error: err, env }).then((diagnostics) => {
          console.warn('[BrandFlow Voice Permission Diagnostics]', diagnostics);
        });
      }
      onErrorRef.current(classified.message);
      return false;
    }
  }, [cleanupResources, maxDurationSeconds]);

  return {
    isSupported: support.supported,
    unsupportedReason: support.reason,
    isRecording,
    isRequestingPermission,
    elapsedSeconds,
    audioLevel,
    maxDurationSeconds,
    startRecording,
    stopRecording,
    cancelRecording,
  };
}
