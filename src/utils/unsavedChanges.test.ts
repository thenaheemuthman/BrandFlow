import test from 'node:test';
import assert from 'node:assert/strict';
import type { Brand, ContentAssetBody } from '../types/brand.ts';
import { hydrateBrandFoundationState } from './brandFoundationLogic.ts';
import { hydrateBrandMessagingState } from './brandMessagingLogic.ts';
import { hydrateCustomerIntelligenceState } from './customerIntelligenceLogic.ts';
import { hydrateMarketingStrategyState } from './marketingStrategyLogic.ts';
import { hydrateContentStrategyState } from './contentStrategyLogic.ts';
import {
  HISTORY_INDEX_STATE_KEY,
  advanceHistoryTrackerOnPush,
  buildBrandFoundationSnapshot,
  buildBrandMessagingSnapshot,
  buildCalendarItemSnapshot,
  buildCalendarSetupSnapshot,
  buildContentStrategySnapshot,
  buildContentStudioComposerSnapshot,
  buildContentStudioCopySnapshot,
  buildContentStudioEditorSnapshot,
  buildContentStudioRefineSnapshot,
  buildCustomerIntelligenceSnapshot,
  buildMarketingStrategySnapshot,
  canonicalSerialize,
  createBaselineSnapshot,
  createInitialHistoryTracker,
  isSnapshotDirty,
  readHistoryIndex,
  reconcileAsyncSaveResult,
  resolvePopStateDiscard,
  resolvePopStateStay,
  resolvePopStateTransition,
  type CalendarItemDraftSnapshot,
} from './unsavedChanges.ts';

function makeTestBrand(id = 'brand-1'): Brand {
  return {
    id,
    userId: 'user-1',
    brandName: 'Acme Advisory',
    businessDescription: 'Strategic operations advisory for B2B SaaS leaders.',
    industry: 'B2B Consulting',
    productsOrServices: 'Fractional COO & GTM Systems',
    targetMarket: 'Series A-B SaaS founders',
    primaryLocation: 'Austin, TX',
    websiteUrl: 'https://acme.example',
    socialLinks: '',
    existingMission: '',
    existingVision: '',
    marketingChallenges: 'Inconsistent pipeline messaging',
    businessGoals: 'Double qualified demo pipeline',
    competitors: 'Traditional firms',
    additionalNotes: 'Direct, evidence-led voice',
    moduleStatuses: {
      brandFoundation: 'in_progress',
      brandMessaging: 'in_progress',
      customerIntelligence: 'in_progress',
      marketingStrategy: 'in_progress',
      contentStrategy: 'in_progress',
      contentCalendar: 'not_started',
      contentStudio: 'not_started',
    },
    contentPiecesCount: 0,
    pendingApprovalsCount: 0,
    createdAt: '2026-11-20T00:00:00.000Z',
    updatedAt: '2026-11-20T00:00:00.000Z',
    lastAccessedAt: '2026-11-20T00:00:00.000Z',
  };
}

function makeEmptyBody(): ContentAssetBody {
  return {
    hook: 'Original hook',
    alternativeHooks: ['Alt hook 1'],
    mainCopy: 'Original body copy.',
    carouselSlides: [],
    videoScript: null,
    articleSections: [],
    cta: 'Book a strategy call',
    hashtags: ['#B2BSaaS', '#Ops'],
    visualDirection: 'Minimal editorial graphic',
    adaptationNotes: '',
    suppliedFactsUsed: [],
    missingContextNotes: [],
    researchCaveat: '',
  };
}

test('canonicalSerialize produces key-order-independent deterministic JSON', () => {
  const a = { z: 1, a: { c: true, b: [1, undefined, 'x'] }, u: undefined };
  const b = { a: { b: [1, null, 'x'], c: true }, z: 1 };
  assert.equal(canonicalSerialize(a), canonicalSerialize(b));
});

test('Strategy modules: BrandFoundation tracks state & pendingAttributeInput, clears on revert and confirmed save', () => {
  const brand = makeTestBrand();
  const initial = hydrateBrandFoundationState(brand, null);
  const baseline = createBaselineSnapshot(buildBrandFoundationSnapshot(initial, ''));

  assert.equal(
    isSnapshotDirty(buildBrandFoundationSnapshot(initial, ''), baseline),
    false,
  );

  // Unsubmitted attribute input marks module dirty
  assert.equal(
    isSnapshotDirty(buildBrandFoundationSnapshot(initial, 'Direct tone'), baseline),
    true,
  );
  // Reverting attribute input back to whitespace/empty clears dirty
  assert.equal(
    isSnapshotDirty(buildBrandFoundationSnapshot(initial, '   '), baseline),
    false,
  );

  // Editing purpose statement marks dirty
  const edited = {
    ...initial,
    purpose: { ...initial.purpose, statement: 'Help founders eliminate operational drag.' },
  };
  assert.equal(
    isSnapshotDirty(buildBrandFoundationSnapshot(edited, ''), baseline),
    true,
  );

  // Confirmed save updates baseline and clears dirty
  const nextBaseline = createBaselineSnapshot(buildBrandFoundationSnapshot(edited, ''));
  assert.equal(
    isSnapshotDirty(buildBrandFoundationSnapshot(edited, ''), nextBaseline),
    false,
  );
});

test('Strategy modules: BrandMessaging, CustomerIntelligence, MarketingStrategy, and ContentStrategy track dirty & retain dirty on failed save/AI persist', () => {
  const brand = makeTestBrand();

  // Brand Messaging including pending inputs
  const msgInitial = hydrateBrandMessagingState(brand, null, null);
  const msgBase = createBaselineSnapshot(buildBrandMessagingSnapshot(msgInitial, '', ''));
  assert.equal(
    isSnapshotDirty(buildBrandMessagingSnapshot(msgInitial, '', 'Avoid jargon'), msgBase),
    true,
  );
  const msgEdited = {
    ...msgInitial,
    coreValueProposition: {
      ...msgInitial.coreValueProposition,
      statement: 'Clarity-first growth operations.',
    },
  };
  assert.equal(
    isSnapshotDirty(buildBrandMessagingSnapshot(msgEdited, '', ''), msgBase),
    true,
  );

  // Customer Intelligence: failed persistence leaves baseline unchanged -> dirty remains true
  const ciInitial = hydrateCustomerIntelligenceState(brand, null, null);
  const ciBase = createBaselineSnapshot(buildCustomerIntelligenceSnapshot(ciInitial));
  const ciAfterAiGenerateFailedPersist = {
    ...ciInitial,
    personaSynthesis: {
      ...ciInitial.personaSynthesis,
      model: 'gemini-4-hydrogen',
      generatedAt: '2026-11-29T12:00:00.000Z',
    },
  };
  assert.equal(
    isSnapshotDirty(
      buildCustomerIntelligenceSnapshot(ciAfterAiGenerateFailedPersist),
      ciBase,
    ),
    true,
  );

  // Marketing Strategy: dirty on manual edit, clean when reverted
  const mktInitial = hydrateMarketingStrategyState(brand, null, null);
  const mktBase = createBaselineSnapshot(buildMarketingStrategySnapshot(mktInitial));
  const mktEdited = {
    ...mktInitial,
    businessContext: {
      ...mktInitial.businessContext,
      budgetConstraints: '$5k/mo',
    },
  };
  assert.equal(
    isSnapshotDirty(buildMarketingStrategySnapshot(mktEdited), mktBase),
    true,
  );
  assert.equal(
    isSnapshotDirty(buildMarketingStrategySnapshot(mktInitial), mktBase),
    false,
  );

  // Content Strategy: dirty when editorial context changes
  const csInitial = hydrateContentStrategyState(brand, null, null);
  const csBase = createBaselineSnapshot(buildContentStrategySnapshot(csInitial));
  const csEdited = {
    ...csInitial,
    editorialContext: {
      ...csInitial.editorialContext,
      publishingCapacity: '3 posts/week',
    },
  };
  assert.equal(
    isSnapshotDirty(buildContentStrategySnapshot(csEdited), csBase),
    true,
  );
});

test('reconcileAsyncSaveResult handles clean save, mid-save newer edits, and stale cross-brand responses', () => {
  const brand = makeTestBrand('brand-a');
  const saved = hydrateBrandFoundationState(brand, null);
  const editedDuringSave = {
    ...saved,
    mission: { ...saved.mission, statement: 'Newer local edit typed while saving' },
  };

  // 1. Normal clean save (revision unchanged, same brand)
  const cleanRes = reconcileAsyncSaveResult({
    currentRevision: 4,
    saveStartRevision: 4,
    currentBrandId: 'brand-a',
    requestBrandId: 'brand-a',
    currentState: saved,
    savedState: saved,
  });
  assert.equal(cleanRes.status, 'clean');
  assert.equal(isSnapshotDirty(cleanRes.nextState, cleanRes.nextSnapshot), false);

  // 2. Edit typed while async save was in flight -> preserve newer local edit and stay dirty
  const raceRes = reconcileAsyncSaveResult({
    currentRevision: 5,
    saveStartRevision: 4,
    currentBrandId: 'brand-a',
    requestBrandId: 'brand-a',
    currentState: editedDuringSave,
    savedState: saved,
  });
  assert.equal(raceRes.status, 'superseded_by_newer_edit');
  assert.equal(raceRes.nextState, editedDuringSave);
  assert.equal(isSnapshotDirty(raceRes.nextState, raceRes.nextSnapshot), true);

  // 3. Brand switched mid-save -> stale_brand, do not overwrite current brand
  const otherBrandState = hydrateBrandFoundationState(makeTestBrand('brand-b'), null);
  const staleBrandRes = reconcileAsyncSaveResult({
    currentRevision: 1,
    saveStartRevision: 4,
    currentBrandId: 'brand-b',
    requestBrandId: 'brand-a',
    currentState: otherBrandState,
    savedState: saved,
  });
  assert.equal(staleBrandRes.status, 'stale_brand');
  assert.equal(staleBrandRes.nextState, otherBrandState);
  assert.equal(staleBrandRes.nextSnapshot, null);
});

test('Content Calendar setup and item drawer snapshots detect changes across all fields and ignore array order churn', () => {
  const baseSetup = buildCalendarSetupSnapshot({
    name: 'Dec Calendar',
    settings: {
      startDate: '2026-12-01',
      durationDays: 30,
      selectedPlatforms: ['LinkedIn', 'Blog / Website'],
      postsPerWeek: 4,
      postingFrequencyLabel: '4 posts per week',
      preferredPostingDays: ['Tuesday', 'Thursday'],
      preferredPostingTime: '09:00 AM',
      campaignObjectiveFocus: 'Pipeline',
      contentMixPreference: '60/40',
      teamCapacityNote: '',
      specialDatesOrConstraints: '',
    },
  });
  const setupBaseline = createBaselineSnapshot(baseSetup);

  // Reordered selection arrays do not trigger false dirty
  const reorderedSetup = buildCalendarSetupSnapshot({
    name: 'Dec Calendar',
    settings: {
      startDate: '2026-12-01',
      durationDays: 30,
      selectedPlatforms: ['Blog / Website', 'LinkedIn'],
      postsPerWeek: 4,
      postingFrequencyLabel: '4 posts per week',
      preferredPostingDays: ['Thursday', 'Tuesday'],
      preferredPostingTime: '09:00 AM',
      campaignObjectiveFocus: 'Pipeline',
      contentMixPreference: '60/40',
      teamCapacityNote: '',
      specialDatesOrConstraints: '',
    },
  });
  assert.equal(isSnapshotDirty(reorderedSetup, setupBaseline), false);

  // Editing teamCapacityNote marks setup dirty
  const editedSetup = buildCalendarSetupSnapshot({
    name: 'Dec Calendar',
    settings: {
      ...baseSetup.settings,
      teamCapacityNote: '1 designer only',
    },
  });
  assert.equal(isSnapshotDirty(editedSetup, setupBaseline), true);

  // Calendar Item Drawer 18-field snapshot
  const baseItem: CalendarItemDraftSnapshot = {
    scheduledDate: '2026-12-03',
    suggestedTime: '09:00 AM',
    platform: 'LinkedIn',
    workflowStatus: 'planned',
    title: 'Initial slot title',
    contentPillar: 'Operational Clarity',
    contentTheme: 'Scaling friction',
    contentFormat: 'Text Post',
    contentSeries: '',
    targetAudience: 'COO',
    audiencePainPoint: 'Manual reporting',
    contentObjective: 'Educate',
    relatedMarketingObjective: 'Increase qualified leads',
    coreMessage: 'Replace spreadsheets with cadences.',
    suggestedAngle: 'Founder lesson',
    intendedCta: 'Comment OPS',
    relevantKpi: 'Inbound demos',
    productionNotes: '',
  };
  const itemBaseline = createBaselineSnapshot(buildCalendarItemSnapshot(baseItem));
  assert.equal(isSnapshotDirty(buildCalendarItemSnapshot(baseItem), itemBaseline), false);

  const editedItem: CalendarItemDraftSnapshot = {
    ...baseItem,
    productionNotes: 'Attach framework diagram',
  };
  assert.equal(isSnapshotDirty(buildCalendarItemSnapshot(editedItem), itemBaseline), true);
});

test('Content Studio composer, copy, and refinement subform snapshots track dirty and isolate save failures', () => {
  const defaultOpts = {
    platform: 'LinkedIn',
    formatCategory: 'social_post' as const,
    formatLabel: 'Social Media Post',
    toneOfVoice: 'Direct executive',
    contentLength: 'medium' as const,
    primaryObjective: 'Build trust',
    targetAudience: 'Founders',
    ctaPreference: 'Book a call',
    additionalInstructions: '',
  };
  const composerBase = createBaselineSnapshot(
    buildContentStudioComposerSnapshot({
      activeHandoffCalendarItemId: null,
      standaloneTitle: '',
      options: defaultOpts,
    }),
  );
  assert.equal(
    isSnapshotDirty(
      buildContentStudioComposerSnapshot({
        activeHandoffCalendarItemId: null,
        standaloneTitle: 'New Title Focus',
        options: defaultOpts,
      }),
      composerBase,
    ),
    true,
  );

  // Copy + refine subform combined editor snapshot
  const copy = {
    title: 'Asset A',
    body: makeEmptyBody(),
    hashtagsText: '#B2BSaaS #Ops',
  };
  const refine = {
    targetPlatform: 'Instagram',
    targetTone: 'Direct executive',
    refineInstructions: '',
    selectedSectionText: '',
  };
  const copyBase = createBaselineSnapshot(buildContentStudioCopySnapshot(copy));
  const refineBase = createBaselineSnapshot(buildContentStudioRefineSnapshot(refine));
  const editorBase = createBaselineSnapshot(buildContentStudioEditorSnapshot(copy, refine));

  // Failed save leaves copyBase unchanged -> copyDirty remains true
  const editedCopy = {
    ...copy,
    body: { ...copy.body, mainCopy: 'Updated copy awaiting save.' },
  };
  assert.equal(isSnapshotDirty(buildContentStudioCopySnapshot(editedCopy), copyBase), true);
  assert.equal(
    isSnapshotDirty(buildContentStudioEditorSnapshot(editedCopy, refine), editorBase),
    true,
  );

  // Changing targetPlatform or targetTone or refineInstructions marks refine subform dirty
  assert.equal(
    isSnapshotDirty(
      buildContentStudioRefineSnapshot({ ...refine, refineInstructions: 'Shorten hook' }),
      refineBase,
    ),
    true,
  );
  assert.equal(
    isSnapshotDirty(
      buildContentStudioRefineSnapshot({ ...refine, targetPlatform: 'X / Twitter' }),
      refineBase,
    ),
    true,
  );
});

test('Popstate history guard state machine protects Back, Forward, Stay, Discard, and suppresses duplicate prompts', () => {
  assert.equal(readHistoryIndex(null), null);
  assert.equal(readHistoryIndex({ [HISTORY_INDEX_STATE_KEY]: 4 }), 4);

  let tracker = createInitialHistoryTracker(0);
  const push1 = advanceHistoryTrackerOnPush(tracker);
  assert.equal(push1.pushedIndex, 1);
  tracker = push1.nextTracker;

  const push2 = advanceHistoryTrackerOnPush(tracker);
  assert.equal(push2.pushedIndex, 2);
  tracker = push2.nextTracker;

  // 1. Clean Back (2 -> 1) commits immediately
  const cleanBack = resolvePopStateTransition({
    tracker,
    targetIndexFromState: 1,
    isDirty: false,
    currentPathname: '/brands/b1',
  });
  assert.equal(cleanBack.kind, 'commit');
  assert.equal(cleanBack.nextTracker.currentIndex, 1);
  tracker = cleanBack.nextTracker;

  // 2. Dirty Back (1 -> 0) opens prompt and computes restoreDelta=+1, proceedDelta=-1
  const dirtyBack = resolvePopStateTransition({
    tracker,
    targetIndexFromState: 0,
    isDirty: true,
    currentPathname: '/brands',
  });
  assert.equal(dirtyBack.kind, 'prompt_discard');
  if (dirtyBack.kind !== 'prompt_discard') throw new Error('expected prompt_discard');
  assert.equal(dirtyBack.restoreDelta, 1);
  assert.equal(dirtyBack.proceedDelta, -1);
  assert.equal(dirtyBack.nextTracker.currentIndex, 1);
  assert.equal(dirtyBack.nextTracker.suppressCount, 1);
  assert.equal(dirtyBack.nextTracker.hasPendingConfirmation, true);
  tracker = dirtyBack.nextTracker;

  // 3. Programmatic history.go(+1) triggers synthetic popstate -> must be ignored
  const syntheticIgnore = resolvePopStateTransition({
    tracker,
    targetIndexFromState: 1,
    isDirty: true,
    currentPathname: '/brands/b1',
  });
  assert.equal(syntheticIgnore.kind, 'ignore');
  assert.equal(syntheticIgnore.nextTracker.suppressCount, 0);
  assert.equal(syntheticIgnore.nextTracker.hasPendingConfirmation, true);
  tracker = syntheticIgnore.nextTracker;

  // 4. User clicks Back a second time while confirmation dialog is already open -> revert_duplicate
  const dupBack = resolvePopStateTransition({
    tracker,
    targetIndexFromState: 0,
    isDirty: true,
    currentPathname: '/brands',
  });
  assert.equal(dupBack.kind, 'revert_duplicate');
  if (dupBack.kind !== 'revert_duplicate') throw new Error('expected revert_duplicate');
  assert.equal(dupBack.restoreDelta, 1);
  assert.equal(dupBack.nextTracker.hasPendingConfirmation, true);
  tracker = resolvePopStateTransition({
    tracker: dupBack.nextTracker,
    targetIndexFromState: 1,
    isDirty: true,
    currentPathname: '/brands/b1',
  }).nextTracker;

  // 5. User clicks Stay -> clears hasPendingConfirmation without navigating
  tracker = resolvePopStateStay(tracker);
  assert.equal(tracker.hasPendingConfirmation, false);
  assert.equal(tracker.currentIndex, 1);

  // 6. Dirty Forward (1 -> 2) computes restoreDelta=-1, proceedDelta=+1
  const dirtyForward = resolvePopStateTransition({
    tracker,
    targetIndexFromState: 2,
    isDirty: true,
    currentPathname: '/brands/b1/brand-foundation',
  });
  assert.equal(dirtyForward.kind, 'prompt_discard');
  if (dirtyForward.kind !== 'prompt_discard') throw new Error('expected prompt_discard');
  assert.equal(dirtyForward.restoreDelta, -1);
  assert.equal(dirtyForward.proceedDelta, 1);

  const discarded = resolvePopStateDiscard(dirtyForward.nextTracker);
  assert.equal(discarded.hasPendingConfirmation, false);
});
