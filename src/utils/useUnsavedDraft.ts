import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import {
  createBaselineSnapshot,
  isSnapshotDirty,
  reconcileAsyncSaveResult,
} from './unsavedChanges';

interface UseTrackedDraftStateOptions<T, S = unknown> {
  initialState: () => T;
  brandId: string;
  buildSnapshot: (state: T) => S;
  buildBaselineSnapshot?: (state: T) => S;
  onDirtyChange?: (dirty: boolean) => void;
}

export function useTrackedDraftState<T, S = unknown>({
  initialState,
  brandId,
  buildSnapshot,
  buildBaselineSnapshot,
  onDirtyChange,
}: UseTrackedDraftStateOptions<T, S>) {
  const [state, setState] = useState<T>(initialState);
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);

  const stateRef = useRef<T>(state);
  const revisionRef = useRef<number>(0);
  const brandIdRef = useRef<string>(brandId);
  brandIdRef.current = brandId;

  const baselineBuilder = buildBaselineSnapshot ?? buildSnapshot;
  const buildBaselineSnapshotRef = useRef(baselineBuilder);
  buildBaselineSnapshotRef.current = baselineBuilder;

  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const setDraftState = useCallback((updater: SetStateAction<T>) => {
    revisionRef.current += 1;
    setState((prev) => {
      const next =
        typeof updater === 'function'
          ? (updater as (current: T) => T)(prev)
          : updater;
      stateRef.current = next;
      return next;
    });
  }, []);

  const markBaseline = useCallback((hydratedState: T) => {
    revisionRef.current = 0;
    stateRef.current = hydratedState;
    setState(hydratedState);
    setSavedSnapshot(
      createBaselineSnapshot(buildBaselineSnapshotRef.current(hydratedState)),
    );
  }, []);

  const clearBaseline = useCallback((fallbackState?: T) => {
    revisionRef.current = 0;
    if (fallbackState !== undefined) {
      stateRef.current = fallbackState;
      setState(fallbackState);
    }
    setSavedSnapshot(null);
  }, []);

  const getSaveContext = useCallback(
    () => ({
      saveStartRevision: revisionRef.current,
      requestBrandId: brandIdRef.current,
    }),
    [],
  );

  const reconcileSaved = useCallback(
    (savedState: T, saveContext: { saveStartRevision: number; requestBrandId: string }) => {
      const outcome = reconcileAsyncSaveResult({
        currentRevision: revisionRef.current,
        saveStartRevision: saveContext.saveStartRevision,
        currentBrandId: brandIdRef.current,
        requestBrandId: saveContext.requestBrandId,
        currentState: stateRef.current,
        savedState,
        buildSnapshotValue: buildBaselineSnapshotRef.current,
      });

      if (outcome.status === 'stale_brand') {
        return outcome;
      }

      if (outcome.status === 'clean') {
        stateRef.current = outcome.nextState;
        setState(outcome.nextState);
      }
      if (outcome.nextSnapshot !== null) {
        setSavedSnapshot(outcome.nextSnapshot);
      }
      return outcome;
    },
    [],
  );

  const currentSnapshotValue = buildSnapshot(state);
  const dirty = useMemo(
    () => isSnapshotDirty(currentSnapshotValue, savedSnapshot),
    [currentSnapshotValue, savedSnapshot],
  );

  useEffect(() => {
    onDirtyChangeRef.current?.(dirty);
  }, [dirty]);

  useEffect(() => {
    return () => {
      onDirtyChangeRef.current?.(false);
    };
  }, []);

  return {
    state,
    stateRef,
    setDraftState,
    dirty,
    savedSnapshot,
    markBaseline,
    clearBaseline,
    getSaveContext,
    reconcileSaved,
    revisionRef,
  };
}
