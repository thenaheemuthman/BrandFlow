import type {
  ContentAssetBody,
  ContentCalendarSettings,
  ContentStudioGenerationOptions,
  ContentStudioRefinementAction,
} from '../types/brand';
import type { BrandFoundationState } from './brandFoundationLogic';
import type { BrandMessagingState } from './brandMessagingLogic';
import type { ContentStrategyState } from './contentStrategyLogic';
import type { CustomerIntelligenceState } from './customerIntelligenceLogic';
import type { MarketingStrategyState } from './marketingStrategyLogic';

// ============================================================================
// CANONICAL SERIALIZATION & SNAPSHOT COMPARISON
// ============================================================================

function normalizeCanonicalValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeCanonicalValue(item));
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const out: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      const prop = record[key];
      if (prop !== undefined) {
        out[key] = normalizeCanonicalValue(prop);
      }
    }
    return out;
  }
  return value;
}

export function canonicalSerialize(value: unknown): string {
  return JSON.stringify(normalizeCanonicalValue(value));
}

export function createBaselineSnapshot(value: unknown): string {
  return canonicalSerialize(value);
}

export function isSnapshotDirty(
  currentValue: unknown,
  savedSnapshot: string | null,
): boolean {
  if (savedSnapshot === null) {
    return false;
  }
  return canonicalSerialize(currentValue) !== savedSnapshot;
}

// ============================================================================
// ASYNC SAVE & REVISION RECONCILIATION
// ============================================================================

export type AsyncSaveReconcileResult<T> =
  | {
      status: 'stale_brand';
      nextState: T;
      nextSnapshot: string | null;
    }
  | {
      status: 'clean';
      nextState: T;
      nextSnapshot: string;
    }
  | {
      status: 'superseded_by_newer_edit';
      nextState: T;
      nextSnapshot: string;
    };

export function reconcileAsyncSaveResult<T>(params: {
  currentRevision: number;
  saveStartRevision: number;
  currentBrandId: string;
  requestBrandId: string;
  currentState: T;
  savedState: T;
  buildSnapshotValue?: (state: T) => unknown;
}): AsyncSaveReconcileResult<T> {
  const {
    currentRevision,
    saveStartRevision,
    currentBrandId,
    requestBrandId,
    currentState,
    savedState,
    buildSnapshotValue,
  } = params;

  if (currentBrandId !== requestBrandId) {
    return {
      status: 'stale_brand',
      nextState: currentState,
      nextSnapshot: null,
    };
  }

  const nextSnapshot = createBaselineSnapshot(
    buildSnapshotValue ? buildSnapshotValue(savedState) : savedState,
  );

  if (currentRevision !== saveStartRevision) {
    return {
      status: 'superseded_by_newer_edit',
      nextState: currentState,
      nextSnapshot,
    };
  }

  return {
    status: 'clean',
    nextState: savedState,
    nextSnapshot,
  };
}

// ============================================================================
// MODULE-SPECIFIC SNAPSHOT BUILDERS
// ============================================================================

export function buildBrandFoundationSnapshot(
  state: BrandFoundationState,
  pendingAttributeInput = '',
) {
  return {
    state,
    pendingAttributeInput: pendingAttributeInput.trim(),
  };
}

export function buildBrandMessagingSnapshot(
  state: BrandMessagingState,
  pendingAttributeInput = '',
  pendingGuardrailInput = '',
) {
  return {
    state,
    pendingAttributeInput: pendingAttributeInput.trim(),
    pendingGuardrailInput: pendingGuardrailInput.trim(),
  };
}

export function buildCustomerIntelligenceSnapshot(
  state: CustomerIntelligenceState,
) {
  return state;
}

export function buildMarketingStrategySnapshot(
  state: MarketingStrategyState,
) {
  return state;
}

export function buildContentStrategySnapshot(
  state: ContentStrategyState,
) {
  return state;
}

export interface CalendarSetupDraftSnapshot {
  name: string;
  settings: ContentCalendarSettings;
}

export function buildCalendarSetupSnapshot(input: CalendarSetupDraftSnapshot) {
  return {
    name: input.name,
    settings: {
      ...input.settings,
      selectedPlatforms: [...input.settings.selectedPlatforms].sort(),
      preferredPostingDays: [...input.settings.preferredPostingDays].sort(),
    },
  };
}

export interface CalendarItemDraftSnapshot {
  scheduledDate: string;
  suggestedTime: string;
  platform: string;
  workflowStatus: string;
  title: string;
  contentPillar: string;
  contentTheme: string;
  contentFormat: string;
  contentSeries: string;
  targetAudience: string;
  audiencePainPoint: string;
  contentObjective: string;
  relatedMarketingObjective: string;
  coreMessage: string;
  suggestedAngle: string;
  intendedCta: string;
  relevantKpi: string;
  productionNotes: string;
}

export function buildCalendarItemSnapshot(input: CalendarItemDraftSnapshot) {
  return input;
}

export interface ContentStudioComposerDraftSnapshot {
  activeHandoffCalendarItemId: string | null;
  standaloneTitle: string;
  options: ContentStudioGenerationOptions;
}

export function buildContentStudioComposerSnapshot(
  input: ContentStudioComposerDraftSnapshot,
) {
  return input;
}

export interface ContentStudioCopyDraftSnapshot {
  title: string;
  body: ContentAssetBody;
  hashtagsText: string;
}

export function buildContentStudioCopySnapshot(
  input: ContentStudioCopyDraftSnapshot,
) {
  return {
    title: input.title,
    body: input.body,
    hashtagsText: input.hashtagsText,
  };
}

export interface ContentStudioRefineDraftSnapshot {
  targetPlatform: string;
  targetTone: string;
  refineInstructions: string;
  selectedSectionText: string;
  expandedRefineAction?: ContentStudioRefinementAction | null;
}

export function buildContentStudioRefineSnapshot(
  input: ContentStudioRefineDraftSnapshot,
) {
  return {
    targetPlatform: input.targetPlatform,
    targetTone: input.targetTone,
    refineInstructions: input.refineInstructions,
    selectedSectionText: input.selectedSectionText,
  };
}

export function buildContentStudioEditorSnapshot(
  copy: ContentStudioCopyDraftSnapshot,
  refine: ContentStudioRefineDraftSnapshot,
) {
  return {
    copy: buildContentStudioCopySnapshot(copy),
    refine: buildContentStudioRefineSnapshot(refine),
  };
}

// ============================================================================
// BROWSER HISTORY (POPSTATE) GUARD STATE MACHINE
// ============================================================================

export const HISTORY_INDEX_STATE_KEY = '__bfNavIdx';

export interface HistoryTrackerState {
  currentIndex: number;
  suppressCount: number;
  hasPendingConfirmation: boolean;
}

export type PopStateResolution =
  | {
      kind: 'ignore';
      nextTracker: HistoryTrackerState;
    }
  | {
      kind: 'commit';
      nextTracker: HistoryTrackerState;
      nextPath: string;
    }
  | {
      kind: 'prompt_discard';
      nextTracker: HistoryTrackerState;
      restoreDelta: number;
      proceedDelta: number;
      targetPath: string;
      targetIndex: number;
    }
  | {
      kind: 'revert_duplicate';
      nextTracker: HistoryTrackerState;
      restoreDelta: number;
    };

export function readHistoryIndex(state: unknown): number | null {
  if (!state || typeof state !== 'object') return null;
  const raw = (state as Record<string, unknown>)[HISTORY_INDEX_STATE_KEY];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

export function createInitialHistoryTracker(
  initialIndex = 0,
): HistoryTrackerState {
  return {
    currentIndex: initialIndex,
    suppressCount: 0,
    hasPendingConfirmation: false,
  };
}

export function advanceHistoryTrackerOnPush(
  tracker: HistoryTrackerState,
): { nextTracker: HistoryTrackerState; pushedIndex: number } {
  const pushedIndex = tracker.currentIndex + 1;
  return {
    pushedIndex,
    nextTracker: {
      ...tracker,
      currentIndex: pushedIndex,
      hasPendingConfirmation: false,
    },
  };
}

export function resolvePopStateTransition(params: {
  tracker: HistoryTrackerState;
  targetIndexFromState: number | null;
  isDirty: boolean;
  currentPathname: string;
}): PopStateResolution {
  const { tracker, targetIndexFromState, isDirty, currentPathname } = params;

  if (tracker.suppressCount > 0) {
    return {
      kind: 'ignore',
      nextTracker: {
        ...tracker,
        suppressCount: tracker.suppressCount - 1,
      },
    };
  }

  const targetIndex =
    targetIndexFromState !== null ? targetIndexFromState : tracker.currentIndex - 1;
  const rawDelta = tracker.currentIndex - targetIndex;
  const restoreDelta = rawDelta !== 0 ? rawDelta : 1;

  if (tracker.hasPendingConfirmation) {
    return {
      kind: 'revert_duplicate',
      nextTracker: {
        ...tracker,
        suppressCount: tracker.suppressCount + 1,
      },
      restoreDelta,
    };
  }

  if (!isDirty) {
    return {
      kind: 'commit',
      nextTracker: {
        ...tracker,
        currentIndex: targetIndex,
        hasPendingConfirmation: false,
      },
      nextPath: currentPathname,
    };
  }

  return {
    kind: 'prompt_discard',
    nextTracker: {
      ...tracker,
      suppressCount: tracker.suppressCount + 1,
      hasPendingConfirmation: true,
    },
    restoreDelta,
    proceedDelta: -restoreDelta,
    targetPath: currentPathname,
    targetIndex,
  };
}

export function resolvePopStateStay(
  tracker: HistoryTrackerState,
): HistoryTrackerState {
  return {
    ...tracker,
    hasPendingConfirmation: false,
  };
}

export function resolvePopStateDiscard(
  tracker: HistoryTrackerState,
): HistoryTrackerState {
  return {
    ...tracker,
    hasPendingConfirmation: false,
  };
}
