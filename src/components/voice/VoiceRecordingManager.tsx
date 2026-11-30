import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { supabase } from '../../lib/supabase';
import { transcribeVoiceRecording } from '../../services/voiceTranscription';
import { isUserCancelledError } from '../../services/apiResilience';
import {
  DEFAULT_MAX_VOICE_DURATION_SECONDS,
  insertVoiceTranscript,
} from '../../utils/voiceInputLogic';
import type {
  VoiceCaptureStatus,
  VoiceInsertionMode,
  VoiceTranscribeResponse,
} from '../../types/brand';
import { useVoiceCapture, type RecordedAudioClip } from './useVoiceCapture';
import { VoiceTranscriptReview } from './VoiceTranscriptReview';

export interface RegisteredVoiceField {
  fieldId: string;
  brandId: string | null;
  fieldLabel: string;
  moduleName?: string;
  getValue: () => string;
  getSelection: () => { start: number | null; end: number | null };
  applyValue: (nextValue: string, nextCursorPosition: number) => void;
}

export interface ActiveVoiceSession {
  sessionId: string;
  fieldId: string;
  brandId: string | null;
  fieldLabel: string;
  moduleName?: string;
  status: VoiceCaptureStatus;
  selectionStart: number | null;
  selectionEnd: number | null;
  recordedClip: RecordedAudioClip | null;
  audioUrl: string | null;
  result: VoiceTranscribeResponse | null;
  editedTranscript: string;
  errorMessage: string | null;
  inserted: boolean;
}

export interface VoiceRecordingContextValue {
  activeBrandId: string | null;
  activeBrandName: string | null;
  activeSession: ActiveVoiceSession | null;
  isSupported: boolean;
  unsupportedReason?: string;
  elapsedSeconds: number;
  maxDurationSeconds: number;
  audioLevel: number;
  registerField: (field: RegisteredVoiceField) => () => void;
  startCaptureForField: (fieldId: string) => Promise<void>;
  stopCapture: () => void;
  cancelCapture: () => void;
  retryTranscription: () => Promise<void>;
  recordAgain: () => Promise<void>;
  discardSession: () => void;
  updateEditedTranscript: (next: string) => void;
  insertTranscript: (mode: VoiceInsertionMode, overrideText?: string) => boolean;
  isFieldMounted: (fieldId: string, brandId: string | null) => boolean;
  getFieldCurrentValue: (fieldId: string) => string;
}

export interface VoiceFieldRegistryContextValue {
  activeBrandId: string | null;
  registerField: (field: RegisteredVoiceField) => () => void;
}

export interface VoiceLiveMeterContextValue {
  elapsedSeconds: number;
  maxDurationSeconds: number;
  audioLevel: number;
}

const VoiceRecordingContext = createContext<VoiceRecordingContextValue | null>(null);
const VoiceFieldRegistryContext = createContext<VoiceFieldRegistryContextValue | null>(null);
const VoiceLiveMeterContext = createContext<VoiceLiveMeterContextValue>({
  elapsedSeconds: 0,
  maxDurationSeconds: DEFAULT_MAX_VOICE_DURATION_SECONDS,
  audioLevel: 0,
});

export interface VoiceRecordingProviderProps {
  activeBrandId: string | null;
  activeBrandName?: string | null;
  activeBrandIndustry?: string | null;
  children: ReactNode;
}

export function VoiceRecordingProvider({
  activeBrandId,
  activeBrandName = null,
  activeBrandIndustry = null,
  children,
}: VoiceRecordingProviderProps) {
  const fieldsRef = useRef<Map<string, RegisteredVoiceField>>(new Map());
  const sessionRef = useRef<ActiveVoiceSession | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const inFlightSessionIdRef = useRef<string | null>(null);
  const insertedSessionIdsRef = useRef<Set<string>>(new Set());
  const completedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [activeSession, setActiveSession] = useState<ActiveVoiceSession | null>(null);
  const [registryVersion, setRegistryVersion] = useState(0);

  const updateSession = useCallback(
    (
      updater:
        | ActiveVoiceSession
        | null
        | ((prev: ActiveVoiceSession | null) => ActiveVoiceSession | null),
    ) => {
      setActiveSession((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        sessionRef.current = next;
        return next;
      });
    },
    [],
  );

  const revokeUrlSafely = useCallback((url: string | null | undefined) => {
    if (!url) return;
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revoke failures
    }
  }, []);

  const clearCompletedTimer = useCallback(() => {
    if (completedTimerRef.current !== null) {
      clearTimeout(completedTimerRef.current);
      completedTimerRef.current = null;
    }
  }, []);

  const runTranscription = useCallback(
    async (sessionId: string, clip: RecordedAudioClip) => {
      if (inFlightSessionIdRef.current === sessionId) {
        return; // Prevent duplicate concurrent submissions for the same clip
      }

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;
      inFlightSessionIdRef.current = sessionId;

      const currentSession = sessionRef.current;
      if (!currentSession || currentSession.sessionId !== sessionId) {
        inFlightSessionIdRef.current = null;
        return;
      }

      updateSession((prev) =>
        prev && prev.sessionId === sessionId
          ? { ...prev, status: 'processing', errorMessage: null }
          : prev,
      );

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const accessToken = session?.access_token ?? '';

        const response = await transcribeVoiceRecording({
          blob: clip.blob,
          mimeType: clip.mimeType,
          durationSeconds: clip.durationSeconds,
          brandId: currentSession.brandId,
          fieldContext: {
            fieldLabel: currentSession.fieldLabel,
            moduleName: currentSession.moduleName,
            brandName: activeBrandName ?? undefined,
            brandIndustry: activeBrandIndustry ?? undefined,
          },
          accessToken,
          signal: controller.signal,
        });

        // Ignore stale results if user discarded or started another session
        if (sessionRef.current?.sessionId !== sessionId) {
          return;
        }

        updateSession((prev) =>
          prev && prev.sessionId === sessionId
            ? {
                ...prev,
                status: 'review',
                result: response,
                editedTranscript: response.refinedTranscription,
                errorMessage: null,
              }
            : prev,
        );
      } catch (err) {
        if (sessionRef.current?.sessionId !== sessionId) {
          return;
        }
        if (isUserCancelledError(err)) {
          updateSession((prev) =>
            prev && prev.sessionId === sessionId
              ? {
                  ...prev,
                  status: 'error',
                  errorMessage:
                    'Transcription was cancelled. Your recording is still available if you want to retry.',
                }
              : prev,
          );
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to transcribe audio. Your recording is preserved so you can retry.';
        updateSession((prev) =>
          prev && prev.sessionId === sessionId
            ? {
                ...prev,
                status: 'error',
                errorMessage: message,
              }
            : prev,
        );
      } finally {
        if (inFlightSessionIdRef.current === sessionId) {
          inFlightSessionIdRef.current = null;
        }
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    },
    [activeBrandIndustry, activeBrandName, updateSession],
  );

  const handleRecordingComplete = useCallback(
    (clip: RecordedAudioClip) => {
      const current = sessionRef.current;
      if (!current) return;

      const nextAudioUrl = URL.createObjectURL(clip.blob);
      revokeUrlSafely(current.audioUrl);

      updateSession((prev) =>
        prev && prev.sessionId === current.sessionId
          ? {
              ...prev,
              status: 'processing',
              recordedClip: clip,
              audioUrl: nextAudioUrl,
              errorMessage: null,
            }
          : prev,
      );

      void runTranscription(current.sessionId, clip);
    },
    [revokeUrlSafely, runTranscription, updateSession],
  );

  const handleRecordingError = useCallback(
    (message: string) => {
      updateSession((prev) =>
        prev
          ? {
              ...prev,
              status: 'error',
              errorMessage: message,
            }
          : null,
      );
    },
    [updateSession],
  );

  const capture = useVoiceCapture({
    maxDurationSeconds: DEFAULT_MAX_VOICE_DURATION_SECONDS,
    onRecordingComplete: handleRecordingComplete,
    onRecordingError: handleRecordingError,
  });
  const { startRecording, stopRecording, cancelRecording } = capture;

  const discardSession = useCallback(() => {
    clearCompletedTimer();
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    inFlightSessionIdRef.current = null;
    cancelRecording();
    const prev = sessionRef.current;
    if (prev?.audioUrl) {
      revokeUrlSafely(prev.audioUrl);
    }
    updateSession(null);
  }, [cancelRecording, clearCompletedTimer, revokeUrlSafely, updateSession]);

  // Enforce strict brand isolation: switching brands clears any active voice session & recording
  const prevBrandIdRef = useRef<string | null>(activeBrandId);
  useEffect(() => {
    if (prevBrandIdRef.current !== activeBrandId) {
      prevBrandIdRef.current = activeBrandId;
      if (sessionRef.current) {
        discardSession();
      }
    }
  }, [activeBrandId, discardSession]);

  // Cleanup on provider unmount
  useEffect(() => {
    return () => {
      clearCompletedTimer();
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      if (sessionRef.current?.audioUrl) {
        revokeUrlSafely(sessionRef.current.audioUrl);
      }
    };
  }, [clearCompletedTimer, revokeUrlSafely]);

  const registerField = useCallback((field: RegisteredVoiceField) => {
    fieldsRef.current.set(field.fieldId, field);
    if (sessionRef.current?.fieldId === field.fieldId) {
      setRegistryVersion((v) => v + 1);
    }
    return () => {
      const existing = fieldsRef.current.get(field.fieldId);
      if (existing === field) {
        fieldsRef.current.delete(field.fieldId);
        if (sessionRef.current?.fieldId === field.fieldId) {
          setRegistryVersion((v) => v + 1);
        }
      }
    };
  }, []);

  const startCaptureForField = useCallback(
    async (fieldId: string) => {
      const target = fieldsRef.current.get(fieldId);
      if (!target) return;

      // Single active recording lock: ignore new start requests while actively recording or requesting mic
      const existing = sessionRef.current;
      if (
        existing &&
        (existing.status === 'recording' || existing.status === 'requesting_permission')
      ) {
        if (existing.fieldId === fieldId && existing.status === 'recording') {
          stopRecording();
        }
        return;
      }

      // Clean up any previous review/error session before starting a fresh recording
      clearCompletedTimer();
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      if (existing?.audioUrl) {
        revokeUrlSafely(existing.audioUrl);
      }

      const selection = target.getSelection();
      const sessionId = `voice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      const nextSession: ActiveVoiceSession = {
        sessionId,
        fieldId: target.fieldId,
        brandId: target.brandId ?? activeBrandId,
        fieldLabel: target.fieldLabel,
        moduleName: target.moduleName,
        status: 'requesting_permission',
        selectionStart: selection.start,
        selectionEnd: selection.end,
        recordedClip: null,
        audioUrl: null,
        result: null,
        editedTranscript: '',
        errorMessage: null,
        inserted: false,
      };
      updateSession(nextSession);

      const started = await startRecording();
      if (started) {
        updateSession((prev) =>
          prev && prev.sessionId === sessionId ? { ...prev, status: 'recording' } : prev,
        );
      }
    },
    [
      activeBrandId,
      clearCompletedTimer,
      revokeUrlSafely,
      startRecording,
      stopRecording,
      updateSession,
    ],
  );

  const stopCapture = useCallback(() => {
    stopRecording();
  }, [stopRecording]);

  const cancelCapture = useCallback(() => {
    const current = sessionRef.current;
    if (!current) return;

    if (current.status === 'processing' && abortControllerRef.current) {
      abortControllerRef.current.abort();
      return;
    }

    discardSession();
  }, [discardSession]);

  const retryTranscription = useCallback(async () => {
    const current = sessionRef.current;
    if (!current || !current.recordedClip) return;
    await runTranscription(current.sessionId, current.recordedClip);
  }, [runTranscription]);

  const recordAgain = useCallback(async () => {
    const current = sessionRef.current;
    if (!current) return;
    const fieldId = current.fieldId;
    discardSession();
    if (fieldsRef.current.has(fieldId)) {
      await startCaptureForField(fieldId);
    }
  }, [discardSession, startCaptureForField]);

  const updateEditedTranscript = useCallback(
    (next: string) => {
      updateSession((prev) => (prev ? { ...prev, editedTranscript: next } : null));
    },
    [updateSession],
  );

  const isFieldMounted = useCallback(
    (fieldId: string, brandId: string | null): boolean => {
      void registryVersion; // depend on live mount/unmount updates
      const target = fieldsRef.current.get(fieldId);
      if (!target) return false;
      const targetBrand = target.brandId ?? activeBrandId;
      return targetBrand === brandId;
    },
    [activeBrandId, registryVersion],
  );

  const getFieldCurrentValue = useCallback(
    (fieldId: string): string => {
      void registryVersion;
      const target = fieldsRef.current.get(fieldId);
      return target ? target.getValue() : '';
    },
    [registryVersion],
  );

  const insertTranscript = useCallback(
    (mode: VoiceInsertionMode, overrideText?: string): boolean => {
      const current = sessionRef.current;
      if (!current || current.inserted) return false;
      if (insertedSessionIdsRef.current.has(current.sessionId)) return false;

      const target = fieldsRef.current.get(current.fieldId);
      if (!target) {
        return false; // Originating field unmounted — never insert into a different field
      }

      const targetBrand = target.brandId ?? activeBrandId;
      if (targetBrand !== current.brandId) {
        return false; // Brand isolation guard
      }

      const textToInsert = (overrideText ?? current.editedTranscript).trim();
      if (!textToInsert) return false;

      const currentValue = target.getValue();
      const insertion = insertVoiceTranscript({
        currentValue,
        transcript: textToInsert,
        mode,
        selectionStart: current.selectionStart,
        selectionEnd: current.selectionEnd,
      });

      insertedSessionIdsRef.current.add(current.sessionId);
      target.applyValue(insertion.nextValue, insertion.nextCursorPosition);

      revokeUrlSafely(current.audioUrl);
      const completedSessionId = current.sessionId;
      updateSession((prev) =>
        prev && prev.sessionId === completedSessionId
          ? { ...prev, status: 'completed', inserted: true, audioUrl: null }
          : prev,
      );

      clearCompletedTimer();
      completedTimerRef.current = setTimeout(() => {
        if (sessionRef.current?.sessionId === completedSessionId) {
          updateSession(null);
        }
      }, 1400);

      return true;
    },
    [activeBrandId, clearCompletedTimer, revokeUrlSafely, updateSession],
  );

  const registryValue = useMemo<VoiceFieldRegistryContextValue>(
    () => ({
      activeBrandId,
      registerField,
    }),
    [activeBrandId, registerField],
  );

  const liveMeterValue = useMemo<VoiceLiveMeterContextValue>(
    () => ({
      elapsedSeconds: capture.elapsedSeconds,
      maxDurationSeconds: capture.maxDurationSeconds,
      audioLevel: capture.audioLevel,
    }),
    [capture.audioLevel, capture.elapsedSeconds, capture.maxDurationSeconds],
  );

  const liveMeterRef = useRef(liveMeterValue);
  liveMeterRef.current = liveMeterValue;

  const value = useMemo<VoiceRecordingContextValue>(
    () => ({
      activeBrandId,
      activeBrandName,
      activeSession,
      isSupported: capture.isSupported,
      unsupportedReason: capture.unsupportedReason,
      elapsedSeconds: liveMeterRef.current.elapsedSeconds,
      maxDurationSeconds: capture.maxDurationSeconds,
      audioLevel: liveMeterRef.current.audioLevel,
      registerField,
      startCaptureForField,
      stopCapture,
      cancelCapture,
      retryTranscription,
      recordAgain,
      discardSession,
      updateEditedTranscript,
      insertTranscript,
      isFieldMounted,
      getFieldCurrentValue,
    }),
    [
      activeBrandId,
      activeBrandName,
      activeSession,
      capture.isSupported,
      capture.maxDurationSeconds,
      capture.unsupportedReason,
      cancelCapture,
      discardSession,
      getFieldCurrentValue,
      insertTranscript,
      isFieldMounted,
      recordAgain,
      registerField,
      retryTranscription,
      startCaptureForField,
      stopCapture,
      updateEditedTranscript,
    ],
  );

  return (
    <VoiceFieldRegistryContext.Provider value={registryValue}>
      <VoiceRecordingContext.Provider value={value}>
        <VoiceLiveMeterContext.Provider value={liveMeterValue}>
          {children}
          <VoiceTranscriptReview />
        </VoiceLiveMeterContext.Provider>
      </VoiceRecordingContext.Provider>
    </VoiceFieldRegistryContext.Provider>
  );
}

export function useVoiceRecordingManager(): VoiceRecordingContextValue | null {
  return useContext(VoiceRecordingContext);
}

export function useVoiceFieldRegistry(): VoiceFieldRegistryContextValue | null {
  return useContext(VoiceFieldRegistryContext);
}

export function useVoiceLiveMeter(): VoiceLiveMeterContextValue {
  return useContext(VoiceLiveMeterContext);
}
