import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  Brand,
  BrandStrategyModule,
  ContentAsset,
  ContentStudioHandoffPayload,
} from '../types/brand.ts';
import {
  CONTENT_ASSET_FORMAT_CATEGORIES,
  CONTENT_STUDIO_REFINEMENT_ACTIONS,
  applyStudioGenerateOutput,
  applyStudioRefineOutput,
  buildDefaultGenerationOptions,
  buildDuplicateAssetInput,
  buildStudioGenerateVariables,
  buildStudioRefineVariables,
  canStartStudioAssetOperation,
  computeStudioAdaptationTargetPlatform,
  computeStudioStats,
  countWords,
  createEmptyAssetBody,
  evaluateContentLengthCompliance,
  extractStudioApprovedContext,
  fetchStudioWorkspaceSnapshot,
  filterContentAssets,
  formatAssetAsPlainText,
  formatLengthOptionLabel,
  formatPreservedRefinementSaveError,
  getPlatformCreativeGuidance,
  getStudioHandoffIdentityKey,
  inferFormatCategoryFromLabel,
  isAssetNotFoundError,
  measureContentAssetLength,
  mergeExpandedStudioAsset,
  reconcileAssetsAfterUpsert,
  reconcileStateAfterAssetMissingOrDeleted,
  requiresVersionSnapshotOnBodyEdit,
  resetStudioEditorRefinementState,
  resolveContentLengthTarget,
  resolvePostRefinementLengthValidation,
  resolveStudioMaxOutputTokens,
  shouldProcessStudioHandoff,
  shouldReloadStudioWorkspace,
  validateContentStudioHandoffPayload,
  type StudioWorkspaceFetcher,
} from './contentStudioLogic.ts';
import {
  buildContentStudioCopySnapshot,
  createBaselineSnapshot,
  reconcileAsyncSaveResult,
} from './unsavedChanges.ts';

function makeBrand(overrides: Partial<Brand> = {}): Brand {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    userId: 'owner-1',
    brandName: 'The Naheem Uthman',
    businessDescription:
      'Strategic brand consulting and AI-enabled content operations for B2B service founders.',
    industry: 'Brand Strategy & B2B Advisory',
    productsOrServices: 'Brand Strategy Sprints, Content Operations Retainers',
    targetMarket: 'B2B service founders and boutique agency principals',
    primaryLocation: 'Lagos & Global Remote',
    websiteUrl: 'https://thenaheemuthman.example',
    socialLinks: 'https://linkedin.com/in/thenaheemuthman',
    existingMission: '',
    existingVision: '',
    marketingChallenges: 'Inconsistent publishing cadence',
    businessGoals: 'Build predictable inbound strategy sprint inquiries',
    competitors: 'Generic agencies',
    additionalNotes: 'Proof-led executive tone',
    moduleStatuses: {
      brandFoundation: 'completed',
      brandMessaging: 'completed',
      customerIntelligence: 'completed',
      marketingStrategy: 'completed',
      contentStrategy: 'completed',
      contentCalendar: 'completed',
      contentStudio: 'not_started',
    },
    contentPiecesCount: 0,
    pendingApprovalsCount: 0,
    createdAt: '2026-11-20T00:00:00.000Z',
    updatedAt: '2026-11-20T00:00:00.000Z',
    lastAccessedAt: '2026-11-20T00:00:00.000Z',
    ...overrides,
  };
}

function makeHandoff(overrides: Partial<ContentStudioHandoffPayload> = {}): ContentStudioHandoffPayload {
  return {
    schemaVersion: '1.0',
    brandId: '11111111-1111-4111-8111-111111111111',
    brandName: 'The Naheem Uthman',
    calendarId: '22222222-2222-4222-8222-222222222222',
    calendarName: 'Dec 2026 Calendar',
    calendarItemId: '33333333-3333-4333-8333-333333333333',
    scheduledDate: '2026-12-03',
    suggestedTime: '09:00 AM',
    platform: 'LinkedIn',
    title: '5-Slide B2B Positioning Diagnostic',
    contentPillar: 'Brand Positioning',
    contentTheme: 'Teardown Frameworks',
    contentFormat: 'LinkedIn Carousel',
    contentSeries: 'Weekly Clinic',
    targetAudience: 'Growth-Stage B2B Founder',
    audiencePainPoint: 'Referral dependency and blended messaging',
    contentObjective: 'Establish proof-led positioning authority',
    relatedMarketingObjective: 'Convert B2B founders into strategy sprints',
    coreMessage: 'Clarify positioning before scaling publishing volume.',
    suggestedAngle: '5-minute executive self-audit',
    intendedCta: 'Comment AUDIT for the scorecard',
    relevantKpi: 'Qualified discovery calls',
    productionNotes: 'Keep slides under 25 words each',
    workflowStatus: 'approved',
    ...overrides,
  };
}

function makeAsset(overrides: Partial<ContentAsset> = {}): ContentAsset {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    userId: 'owner-1',
    brandId: '11111111-1111-4111-8111-111111111111',
    calendarId: '22222222-2222-4222-8222-222222222222',
    calendarItemId: '33333333-3333-4333-8333-333333333333',
    title: '5-Slide B2B Positioning Diagnostic',
    platform: 'LinkedIn',
    formatCategory: 'carousel',
    formatLabel: 'LinkedIn Carousel',
    contentPillar: 'Brand Positioning',
    contentTheme: 'Teardown Frameworks',
    targetAudience: 'Growth-Stage B2B Founder',
    contentObjective: 'Establish proof-led positioning authority',
    toneOfVoice: 'Direct, analytical',
    contentLength: 'medium',
    scheduledDate: '2026-12-03',
    workflowStatus: 'draft',
    source: 'ai_generated',
    currentVersionNumber: 1,
    approvedVersionNumber: null,
    body: {
      ...createEmptyAssetBody(),
      hook: 'Most B2B firms do not have a posting problem. They have a positioning problem.',
      alternativeHooks: ['Stop posting more until your buyer knows why you exist.'],
      mainCopy: 'Before increasing cadence, audit whether your homepage passes the 5-second test.',
      cta: 'Comment AUDIT to get the 5-point positioning scorecard.',
      hashtags: ['#B2BStrategy', '#BrandPositioning'],
      carouselSlides: [
        {
          slideNumber: 1,
          headline: 'Why More Content Fails',
          body: 'Volume multiplies weak positioning.',
          visualCue: 'High-contrast cover slide',
        },
        {
          slideNumber: 2,
          headline: 'Fix The Promise First',
          body: 'Name the exact buyer and painful bottleneck.',
          visualCue: 'Two-column comparison table',
        },
      ],
    },
    generationOptions: {
      platform: 'LinkedIn',
      formatCategory: 'carousel',
      formatLabel: 'LinkedIn Carousel',
      toneOfVoice: 'Direct, analytical',
      contentLength: 'medium',
      primaryObjective: 'Establish proof-led positioning authority',
      targetAudience: 'Growth-Stage B2B Founder',
      ctaPreference: 'Comment AUDIT for the scorecard',
      additionalInstructions: '',
    },
    handoffSnapshot: makeHandoff(),
    promptId: 'content_studio_generate_asset',
    promptVersion: '1.0.0',
    model: 'gemini-4-hydrogen',
    generatedAt: '2026-11-21T10:00:00.000Z',
    approvedAt: null,
    publishedAt: null,
    createdAt: '2026-11-21T10:00:00.000Z',
    updatedAt: '2026-11-21T10:00:00.000Z',
    ...overrides,
  };
}

test('validateContentStudioHandoffPayload enforces schema v1.0, required fields, and strict brand isolation', () => {
  const valid = validateContentStudioHandoffPayload(
    makeHandoff(),
    '11111111-1111-4111-8111-111111111111',
  );
  assert.equal(valid.valid, true);
  assert.equal(valid.payload?.calendarItemId, '33333333-3333-4333-8333-333333333333');

  const wrongBrand = validateContentStudioHandoffPayload(
    makeHandoff(),
    '99999999-9999-4999-8999-999999999999',
  );
  assert.equal(wrongBrand.valid, false);
  assert.match(wrongBrand.error ?? '', /different brand/i);

  const wrongSchema = validateContentStudioHandoffPayload(
    { ...makeHandoff(), schemaVersion: '2.0' },
    '11111111-1111-4111-8111-111111111111',
  );
  assert.equal(wrongSchema.valid, false);

  const missingMeta = validateContentStudioHandoffPayload(
    { ...makeHandoff(), title: '   ' },
    '11111111-1111-4111-8111-111111111111',
  );
  assert.equal(missingMeta.valid, false);
});

test('inferFormatCategoryFromLabel and getPlatformCreativeGuidance cover all 8 content categories', () => {
  assert.equal(CONTENT_ASSET_FORMAT_CATEGORIES.length, 8);
  assert.equal(CONTENT_STUDIO_REFINEMENT_ACTIONS.length, 8);

  assert.equal(inferFormatCategoryFromLabel('LinkedIn Swipe Carousel'), 'carousel');
  assert.equal(inferFormatCategoryFromLabel('Instagram Reel Short-Form Video'), 'short_video_script');
  assert.equal(inferFormatCategoryFromLabel('SEO Blog Article'), 'long_form_article');
  assert.equal(inferFormatCategoryFromLabel('Product Offer Launch Promo'), 'promotional_post');
  assert.equal(inferFormatCategoryFromLabel('Founder Story Behind-the-scenes'), 'story_post');
  assert.equal(inferFormatCategoryFromLabel('How-to Framework Breakdown'), 'educational_post');
  assert.equal(inferFormatCategoryFromLabel('Cross-post Platform Adaptation'), 'platform_adaptation');
  assert.equal(inferFormatCategoryFromLabel('Standard Caption'), 'social_post');

  assert.match(getPlatformCreativeGuidance('LinkedIn', 'carousel'), /Slide 1/i);
  assert.match(getPlatformCreativeGuidance('TikTok', 'short_video_script'), /0–3s/i);
  assert.match(getPlatformCreativeGuidance('Blog', 'long_form_article'), /articleSections/i);
  assert.match(getPlatformCreativeGuidance('Email Newsletter', 'educational_post'), /subject-line/i);
});

test('extractStudioApprovedContext and buildDefaultGenerationOptions honor only approved strategy data and calendar handoff', () => {
  const brand = makeBrand();
  const modules: BrandStrategyModule[] = [
    {
      id: 'm1',
      userId: brand.userId,
      brandId: brand.id,
      moduleKey: 'brandFoundation',
      status: 'completed',
      content: {
        approvedSummary: {
          positioningStatement: 'Strategy-first growth advisory for B2B founders.',
        },
      },
      promptId: null,
      promptVersion: null,
      model: null,
      generatedAt: null,
      createdAt: '2026-11-20T00:00:00.000Z',
      updatedAt: '2026-11-20T00:00:00.000Z',
    },
    {
      id: 'm2',
      userId: brand.userId,
      brandId: brand.id,
      moduleKey: 'brandMessaging',
      status: 'completed',
      content: {
        approvedSummary: {
          coreValueProposition: 'Turn founder expertise into repeatable inbound demand.',
          voiceAndTone: { attributes: ['Sharp', 'Consultative'], guardrails: ['No hype'] },
        },
      },
      promptId: null,
      promptVersion: null,
      model: null,
      generatedAt: null,
      createdAt: '2026-11-20T00:00:00.000Z',
      updatedAt: '2026-11-20T00:00:00.000Z',
    },
  ];

  const ctx = extractStudioApprovedContext(brand, modules);
  assert.equal(ctx.brandPositioning, 'Strategy-first growth advisory for B2B founders.');
  assert.equal(ctx.valueProposition, 'Turn founder expertise into repeatable inbound demand.');
  assert.match(ctx.defaultToneOfVoice, /Sharp/);

  const opts = buildDefaultGenerationOptions(ctx, makeHandoff());
  assert.equal(opts.platform, 'LinkedIn');
  assert.equal(opts.formatCategory, 'carousel');
  assert.equal(opts.targetAudience, 'Growth-Stage B2B Founder');
  assert.equal(opts.ctaPreference, 'Comment AUDIT for the scorecard');

  const genVars = buildStudioGenerateVariables(opts, makeHandoff());
  const genOpts = genVars.studioGenerationOptions as Record<string, unknown>;
  assert.equal(genOpts.platform, 'LinkedIn');
  assert.equal(genOpts.formatCategory, 'carousel');
  assert.match(String(genOpts.platformGuidance), /LinkedIn/i);
  assert.ok(genVars.studioCalendarBrief);
});

test('applyStudioGenerateOutput normalizes social, carousel, video script, and long-form outputs and never auto-approves', () => {
  const opts = {
    platform: 'TikTok',
    formatCategory: 'short_video_script' as const,
    formatLabel: 'Short-Form Video',
    toneOfVoice: 'Direct',
    contentLength: 'short' as const,
    primaryObjective: 'Build awareness',
    targetAudience: 'B2B Founders',
    ctaPreference: 'Follow for weekly clinics',
    additionalInstructions: '',
  };

  const generated = applyStudioGenerateOutput(
    {
      suppliedFactsUsed: ['Brand Name: The Naheem Uthman'],
      missingContextNotes: ['Pricing not supplied'],
      researchCaveat: 'Human review required.',
      aiSuggestions: {
        creativeRationale: 'Opens with sharp buyer tension.',
        platformBestPracticesApplied: ['3-second visual hook'],
      },
      asset: {
        title: 'Why Referral Pipelines Stall',
        hook: 'If 90% of your revenue comes from referrals, watch this.',
        alternativeHooks: ['Referrals are great until they stop.'],
        mainCopy: 'Summary copy for video caption.',
        cta: 'Follow for weekly B2B positioning breakdowns.',
        hashtags: ['B2B', '#Positioning'],
        visualDirection: 'Founder talking to camera with whiteboard',
        carouselSlides: [
          { slideNumber: 1, headline: 'Cover', body: 'Intro', visualCue: 'Bold title' },
        ],
        videoScript: {
          hook: '0-3s hook line',
          scenes: [
            { sceneNumber: 1, visual: 'Close-up', dialogue: 'Here is the real bottleneck.', durationHint: '5s' },
          ],
          cta: 'Comment CLINIC below.',
        },
        articleSections: [{ heading: 'Why It Matters', body: 'Detailed breakdown.' }],
      },
    },
    opts,
    null,
  );

  // Explicit human approval invariant: never auto-approve or auto-publish
  assert.equal(generated.workflowStatus, 'draft');
  assert.equal(generated.title, 'Why Referral Pipelines Stall');
  assert.deepEqual(generated.body.hashtags, ['#B2B', '#Positioning']);
  assert.equal(generated.body.videoScript?.scenes.length, 1);
  assert.equal(generated.body.carouselSlides.length, 1);
  assert.equal(generated.body.articleSections.length, 1);
  assert.deepEqual(generated.body.suppliedFactsUsed, ['Brand Name: The Naheem Uthman']);
});

test('applyStudioRefineOutput merges alternative hooks cleanly and preserves existing fields when omitted', () => {
  const asset = makeAsset();
  const vars = buildStudioRefineVariables(asset, 'alternative_hooks', {
    instructions: 'Provide 3 sharper executive hooks.',
  });
  assert.equal(vars.refinementAction, 'alternative_hooks');

  const refined = applyStudioRefineOutput(
    asset.title,
    asset.body,
    {
      suppliedFactsUsed: ['Brand Positioning'],
      missingContextNotes: [],
      researchCaveat: 'Review hooks before approval.',
      aiSuggestions: {
        changeSummary: 'Added 2 sharper opening hooks.',
        editorialNotes: ['Kept CTA unchanged.'],
      },
      asset: {
        alternativeHooks: [
          'Your agency is not invisible because of the algorithm.',
          'Three signs your positioning is costing you retainers.',
        ],
      },
    },
    'alternative_hooks',
  );

  assert.equal(refined.title, asset.title);
  assert.equal(refined.body.mainCopy, asset.body.mainCopy);
  assert.equal(refined.body.alternativeHooks.length, 3);
  assert.equal(refined.changeSummary, 'Added 2 sharper opening hooks.');
});

test('approved snapshot protection, duplication, filtering, stats, and plain text formatting work deterministically', () => {
  assert.equal(requiresVersionSnapshotOnBodyEdit('draft'), false);
  assert.equal(requiresVersionSnapshotOnBodyEdit('in_progress'), false);
  assert.equal(requiresVersionSnapshotOnBodyEdit('ready_for_review'), false);
  assert.equal(requiresVersionSnapshotOnBodyEdit('approved'), true);
  assert.equal(requiresVersionSnapshotOnBodyEdit('published'), true);

  const asset1 = makeAsset({ id: 'a1', workflowStatus: 'approved', scheduledDate: '2026-12-03' });
  const asset2 = makeAsset({
    id: 'a2',
    title: 'Email Deep Dive',
    platform: 'Email Newsletter',
    formatCategory: 'long_form_article',
    workflowStatus: 'ready_for_review',
    calendarItemId: null,
    scheduledDate: '2026-12-15',
    body: {
      ...createEmptyAssetBody(),
      hook: 'Why strategy sprints beat retainers',
      articleSections: [{ heading: 'The Shift', body: 'Clear scope accelerates buyer trust.' }],
      cta: 'Reply SPRINT to book.',
    },
  });

  const dup = buildDuplicateAssetInput(asset1);
  assert.equal(dup.title, '5-Slide B2B Positioning Diagnostic (Copy)');
  assert.equal(dup.workflowStatus, 'draft');
  assert.equal(dup.source, 'edited_ai');

  const filtered = filterContentAssets([asset1, asset2], {
    platform: 'Email Newsletter',
    status: 'ready_for_review',
    dateFrom: '2026-12-10',
    dateTo: '2026-12-20',
    query: 'sprints',
  });
  assert.deepEqual(
    filtered.map((a) => a.id),
    ['a2'],
  );

  const stats = computeStudioStats([asset1, asset2]);
  assert.equal(stats.total, 2);
  assert.equal(stats.approved, 1);
  assert.equal(stats.readyForReview, 1);
  assert.equal(stats.linkedToCalendar, 1);

  const carouselText = formatAssetAsPlainText(asset1);
  assert.match(carouselText, /Slide 1: Why More Content Fails/);
  assert.match(carouselText, /#B2BStrategy/);

  const articleText = formatAssetAsPlainText(asset2);
  assert.match(articleText, /## The Shift/);
});

test('DEF-01: workspace reload and handoff guards prevent unnecessary reloads and duplicate handoff triggers', () => {
  const brand = makeBrand();
  const handoff = makeHandoff({
    brandId: brand.id,
    calendarId: 'cal-1',
    calendarItemId: 'item-1',
    title: '5 Positioning Mistakes',
  });

  // Same brandId must not trigger workspace reload even when parent brand object / callbacks re-create
  assert.equal(shouldReloadStudioWorkspace(brand.id, brand.id), false);
  assert.equal(shouldReloadStudioWorkspace(null, brand.id), true);
  assert.equal(shouldReloadStudioWorkspace(brand.id, '22222222-2222-4222-8222-222222222222'), true);

  // Handoff must wait until workspace finishes loading matching brand
  assert.equal(
    shouldProcessStudioHandoff({
      loading: true,
      loadedBrandId: null,
      brandId: brand.id,
      initialHandoff: handoff,
      processedHandoffRefCurrent: null,
      processedHandoffKey: null,
    }).shouldProcess,
    false,
  );

  // Processes once when loaded
  const firstCheck = shouldProcessStudioHandoff({
    loading: false,
    loadedBrandId: brand.id,
    brandId: brand.id,
    initialHandoff: handoff,
    processedHandoffRefCurrent: null,
    processedHandoffKey: null,
  });
  assert.equal(firstCheck.shouldProcess, true);
  assert.equal(firstCheck.handoffKey, getStudioHandoffIdentityKey(handoff));

  // Same reference or same key does not re-trigger on re-render
  assert.equal(
    shouldProcessStudioHandoff({
      loading: false,
      loadedBrandId: brand.id,
      brandId: brand.id,
      initialHandoff: handoff,
      processedHandoffRefCurrent: handoff,
      processedHandoffKey: firstCheck.handoffKey,
    }).shouldProcess,
    false,
  );
  assert.equal(
    shouldProcessStudioHandoff({
      loading: false,
      loadedBrandId: brand.id,
      brandId: brand.id,
      initialHandoff: { ...handoff },
      processedHandoffRefCurrent: null,
      processedHandoffKey: firstCheck.handoffKey,
    }).shouldProcess,
    false,
  );

  // After clearing (null), a fresh distinct handoff processes cleanly
  const secondHandoff = makeHandoff({
    brandId: brand.id,
    calendarId: 'cal-1',
    calendarItemId: 'item-2',
    title: 'Second Entry',
  });
  assert.equal(
    shouldProcessStudioHandoff({
      loading: false,
      loadedBrandId: brand.id,
      brandId: brand.id,
      initialHandoff: secondHandoff,
      processedHandoffRefCurrent: null,
      processedHandoffKey: null,
    }).shouldProcess,
    true,
  );
});

test('DEF-01: state reconciliation updates active/saved assets in place and recovers from deleted/404 assets', () => {
  const asset1 = makeAsset({ id: 'asset-1', brandId: 'b1', title: 'Asset One', currentVersionNumber: 1 });
  const asset2 = makeAsset({ id: 'asset-2', brandId: 'b1', title: 'Asset Two', currentVersionNumber: 1 });
  const asset1Updated = makeAsset({
    id: 'asset-1',
    brandId: 'b1',
    title: 'Asset One Refined',
    workflowStatus: 'approved',
    currentVersionNumber: 2,
  });

  // Update preserves list membership without duplicating
  const updatedList = reconcileAssetsAfterUpsert([asset2, asset1], asset1Updated);
  assert.deepEqual(updatedList.map((a) => `${a.id}:${a.currentVersionNumber}`), ['asset-2:1', 'asset-1:2']);

  // New asset prepends cleanly
  const asset3 = makeAsset({ id: 'asset-3', brandId: 'b1', title: 'Asset Three' });
  const prepended = reconcileAssetsAfterUpsert(updatedList, asset3);
  assert.deepEqual(prepended.map((a) => a.id), ['asset-3', 'asset-2', 'asset-1']);

  // Missing active asset clears editor and shows composer cleanly
  const missingActive = reconcileStateAfterAssetMissingOrDeleted({
    assets: prepended,
    activeAssetId: 'asset-1',
    missingAssetId: 'asset-1',
  });
  assert.deepEqual(missingActive.assets.map((a) => a.id), ['asset-3', 'asset-2']);
  assert.equal(missingActive.shouldClearActiveAsset, true);
  assert.equal(missingActive.shouldShowComposer, true);

  // Missing non-active asset preserves active editor selection
  const missingOther = reconcileStateAfterAssetMissingOrDeleted({
    assets: prepended,
    activeAssetId: 'asset-3',
    missingAssetId: 'asset-2',
  });
  assert.deepEqual(missingOther.assets.map((a) => a.id), ['asset-3', 'asset-1']);
  assert.equal(missingOther.shouldClearActiveAsset, false);
  assert.equal(missingOther.shouldShowComposer, null);

  // Not-found error helper classifies 404/not-found without false-positiving transient 500s
  assert.equal(isAssetNotFoundError({ status: 404, message: 'Gone' }), true);
  assert.equal(isAssetNotFoundError(new Error('Content asset does not exist')), true);
  assert.equal(isAssetNotFoundError(new Error('HTTP 404 Not Found')), true);
  assert.equal(isAssetNotFoundError(new Error('Internal server error')), false);
});

test('DEF-01: fetchStudioWorkspaceSnapshot discards stale async responses, respects pending handoffs, and handles missing preferred assets', async () => {
  const brand = makeBrand();
  const baseAsset = makeAsset({ id: 'asset-1', brandId: brand.id, title: 'Saved Asset' });
  const foreignAsset = makeAsset({ id: 'foreign-asset', brandId: 'other-brand', title: 'Foreign Asset' });

  let getContentAssetCalls = 0;
  const fetcher: StudioWorkspaceFetcher = {
    listStrategyModules: async () => ({ modules: [] }),
    listContentCalendars: async () => ({ calendars: [] }),
    listContentAssets: async () => ({ assets: [foreignAsset, baseAsset] }),
    getContentCalendar: async () => {
      throw new Error('Unexpected calendar fetch');
    },
    getContentAsset: async (_b, assetId) => {
      getContentAssetCalls += 1;
      if (assetId === 'asset-1') {
        throw new Error('404 Not Found');
      }
      return { asset: { ...baseAsset, versions: [] } };
    },
  };

  // 1. Pending handoff skips auto-opening first asset
  const withHandoff = await fetchStudioWorkspaceSnapshot({
    brandId: brand.id,
    getBrandSnapshot: () => brand,
    requestSeq: 1,
    isLatestSeq: (seq) => seq === 1,
    fetcher,
    hasValidPendingHandoff: true,
  });
  assert.equal(withHandoff.status, 'loaded');
  if (withHandoff.status === 'loaded') {
    assert.equal(getContentAssetCalls, 0);
    assert.equal(withHandoff.assets.length, 1);
    assert.equal(withHandoff.assets[0].id, 'asset-1');
    assert.equal(withHandoff.showComposer, true);
  }

  // 2. When preferred asset returns 404, workspace still loads cleanly without it
  const missingPreferred = await fetchStudioWorkspaceSnapshot({
    brandId: brand.id,
    getBrandSnapshot: () => brand,
    requestSeq: 2,
    isLatestSeq: (seq) => seq === 2,
    fetcher,
    hasValidPendingHandoff: false,
  });
  assert.equal(missingPreferred.status, 'loaded');
  if (missingPreferred.status === 'loaded') {
    assert.equal(getContentAssetCalls, 1);
    assert.equal(missingPreferred.activeAsset, null);
    assert.equal(missingPreferred.assets.length, 0);
    assert.equal(missingPreferred.showComposer, true);
  }

  // 3. Superseded request sequence returns 'stale' and prevents stale cross-brand overwrite
  let activeSeq = 3;
  const staleResult = await fetchStudioWorkspaceSnapshot({
    brandId: brand.id,
    getBrandSnapshot: () => brand,
    requestSeq: 3,
    isLatestSeq: (seq) => {
      const current = activeSeq;
      activeSeq = 4; // Simulate brand switch before resolution completes
      return seq === current;
    },
    fetcher,
    hasValidPendingHandoff: false,
  });
  assert.equal(staleResult.status, 'stale');
});

test('DEF-04: fetchStudioWorkspaceSnapshot supports multiple calendars, filters archived calendars, handles partial fetch failures, and prevents duplicates', async () => {
  const brand = makeBrand();
  const baseItem = {
    id: 'item-1',
    brandId: brand.id,
    calendarId: 'cal-1',
    scheduledDate: '2026-12-01',
    suggestedTime: '09:00 AM',
    platform: 'LinkedIn',
    title: 'LinkedIn Post',
    contentPillar: 'Pillar',
    contentTheme: 'Theme',
    contentFormat: 'Post',
    contentSeries: '',
    targetAudience: 'Audience',
    audiencePainPoint: '',
    contentObjective: 'Objective',
    relatedMarketingObjective: '',
    coreMessage: 'Core message',
    suggestedAngle: '',
    intendedCta: '',
    relevantKpi: '',
    productionNotes: '',
    workflowStatus: 'planned' as const,
    batchIndex: null,
    source: 'ai_generated' as const,
    sortOrder: 1,
    createdAt: '2026-11-21T00:00:00Z',
    updatedAt: '2026-11-21T00:00:00Z',
  };

  const fetcher: StudioWorkspaceFetcher = {
    listStrategyModules: async () => ({ modules: [] }),
    listContentCalendars: async () => ({
      calendars: [
        { id: 'cal-1', brandId: brand.id, userId: 'u1', name: 'Active Cal 1', status: 'active', startDate: '2026-12-01', endDate: '2026-12-31', durationDays: 31, settings: {} as any, createdAt: '', updatedAt: '' },
        { id: 'cal-2', brandId: brand.id, userId: 'u1', name: 'Active Cal 2', status: 'active', startDate: '2026-12-01', endDate: '2026-12-31', durationDays: 31, settings: {} as any, createdAt: '', updatedAt: '' },
        { id: 'cal-archived', brandId: brand.id, userId: 'u1', name: 'Archived Cal', status: 'archived', startDate: '2026-11-01', endDate: '2026-11-30', durationDays: 30, settings: {} as any, createdAt: '', updatedAt: '' },
      ] as any,
    }),
    listContentAssets: async () => ({ assets: [] }),
    getContentCalendar: async (_b, calendarId) => {
      if (calendarId === 'cal-1') {
        return {
          calendar: {
            id: 'cal-1',
            brandId: brand.id,
            userId: 'u1',
            name: 'Active Cal 1',
            status: 'active',
            startDate: '2026-12-01',
            endDate: '2026-12-31',
            durationDays: 31,
            settings: {} as any,
            createdAt: '',
            updatedAt: '',
            items: [baseItem, { ...baseItem, id: 'item-1' }],
          } as any,
        };
      }
      if (calendarId === 'cal-2') {
        return {
          calendar: {
            id: 'cal-2',
            brandId: brand.id,
            userId: 'u1',
            name: 'Active Cal 2',
            status: 'active',
            startDate: '2026-12-01',
            endDate: '2026-12-31',
            durationDays: 31,
            settings: {} as any,
            createdAt: '',
            updatedAt: '',
            items: [{ ...baseItem, id: 'item-3', title: 'Cal 2 Post' }],
          } as any,
        };
      }
      // Simulate partial fetch failure for any other calendar
      throw new Error('Calendar fetch failure');
    },
    getContentAsset: async () => ({ asset: null }),
  };

  const result = await fetchStudioWorkspaceSnapshot({
    brandId: brand.id,
    getBrandSnapshot: () => brand,
    requestSeq: 1,
    isLatestSeq: (seq) => seq === 1,
    fetcher,
    hasValidPendingHandoff: false,
  });

  assert.equal(result.status, 'loaded');
  if (result.status === 'loaded') {
    assert.ok(result.calendarWithItems);
    // Should combine cal-1 and cal-2, ignore archived, deduplicate item IDs, and annotate titles when multiple calendars exist
    const items = result.calendarWithItems.items;
    assert.equal(items.length, 2);
    assert.equal(items[0].id, 'item-1');
    assert.match(items[1].title, /Cal 2 Post.*\[Active Cal 2\]/);
  }
});

test('DEF-12: computeStudioAdaptationTargetPlatform and resetStudioEditorRefinementState reset refinement state cleanly', () => {
  // Case 1: Selects an approved platform different from current asset platform
  const target1 = computeStudioAdaptationTargetPlatform('LinkedIn', ['LinkedIn', 'Instagram', 'Twitter']);
  assert.equal(target1, 'Instagram');

  // Case 2: When approved platform only contains the current platform, picks an appropriate alternative fallback
  const target2 = computeStudioAdaptationTargetPlatform('LinkedIn', ['LinkedIn']);
  assert.notEqual(target2.toLowerCase(), 'linkedin');
  assert.equal(target2, 'Instagram');

  // Case 3: When asset platform is Instagram, fallback picks LinkedIn
  const target3 = computeStudioAdaptationTargetPlatform('Instagram', []);
  assert.equal(target3, 'LinkedIn');

  // Case 4: resetStudioEditorRefinementState resets all refinement fields and sets targetPlatform based on new asset
  const resetState = resetStudioEditorRefinementState({
    assetPlatform: 'LinkedIn',
    assetToneOfVoice: 'Confident Authority',
    approvedPlatforms: ['LinkedIn', 'X / Twitter'],
  });
  assert.equal(resetState.targetPlatform, 'X / Twitter');
  assert.equal(resetState.expandedRefineAction, null);
  assert.equal(resetState.refineInstructions, '');
  assert.equal(resetState.selectedSectionText, '');
  assert.equal(resetState.targetTone, 'Confident Authority');
});

test('Content Length Intelligence defines strictly increasing measurable targets across all 8 formats and platform adaptations', () => {
  const formats = CONTENT_ASSET_FORMAT_CATEGORIES.map((f) => f.value);
  for (const formatCategory of formats) {
    const shortSpec = resolveContentLengthTarget({ formatCategory, contentLength: 'short', platform: 'LinkedIn' });
    const medSpec = resolveContentLengthTarget({ formatCategory, contentLength: 'medium', platform: 'LinkedIn' });
    const longSpec = resolveContentLengthTarget({ formatCategory, contentLength: 'long', platform: 'LinkedIn' });

    assert.ok(shortSpec.minWords < medSpec.minWords, `${formatCategory} short minWords < medium`);
    assert.ok(medSpec.minWords < longSpec.minWords, `${formatCategory} medium minWords < long`);
    assert.ok(shortSpec.maxWords < medSpec.maxWords, `${formatCategory} short maxWords < medium`);
    assert.ok(medSpec.maxWords < longSpec.maxWords, `${formatCategory} medium maxWords < long`);
    assert.ok(
      shortSpec.maxOutputTokens < medSpec.maxOutputTokens &&
        medSpec.maxOutputTokens < longSpec.maxOutputTokens,
      `${formatCategory} tokens strictly increase Short < Medium < Long`,
    );
  }

  // Platform adaptation overrides honor X/Twitter vs Blog vs TikTok constraints
  const xShort = resolveContentLengthTarget({
    formatCategory: 'platform_adaptation',
    contentLength: 'short',
    platform: 'X / Twitter',
  });
  const xLong = resolveContentLengthTarget({
    formatCategory: 'platform_adaptation',
    contentLength: 'long',
    platform: 'X / Twitter',
  });
  const blogLong = resolveContentLengthTarget({
    formatCategory: 'platform_adaptation',
    contentLength: 'long',
    platform: 'Blog / Website',
  });
  assert.equal(xShort.minWords, 30);
  assert.equal(xShort.maxWords, 50);
  assert.ok(xLong.minWords > xShort.maxWords);
  assert.ok(blogLong.minWords >= 750);

  // Format-aware dropdown labels reflect exact format metrics
  assert.equal(formatLengthOptionLabel('short', 'social_post', 'LinkedIn'), 'Short — 60–100 words');
  assert.equal(
    formatLengthOptionLabel('long', 'long_form_article', 'Blog / Website'),
    'Long — 1,500–2,000 words (5–7 sections)',
  );
  assert.equal(
    formatLengthOptionLabel('medium', 'carousel', 'LinkedIn'),
    'Medium — 5–6 slides (140–260 slide words)',
  );
  assert.equal(
    formatLengthOptionLabel('long', 'short_video_script', 'TikTok'),
    'Long — 45–65s · 5–7 scenes (120–175 spoken words)',
  );

  // Refine token adjustment respects shorten/expand actions
  const normalTokens = resolveStudioMaxOutputTokens({
    formatCategory: 'long_form_article',
    contentLength: 'medium',
  });
  const expandTokens = resolveStudioMaxOutputTokens({
    formatCategory: 'long_form_article',
    contentLength: 'medium',
    refinementAction: 'expand',
  });
  const shortenTokens = resolveStudioMaxOutputTokens({
    formatCategory: 'long_form_article',
    contentLength: 'medium',
    refinementAction: 'shorten',
  });
  assert.ok(expandTokens > normalTokens);
  assert.ok(shortenTokens < normalTokens);
});

test('measureContentAssetLength excludes non-copy metadata and evaluateContentLengthCompliance handles all formats accurately', () => {
  const words = (n: number, prefix = 'word') =>
    Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`).join(' ');

  // Hashtags, alternativeHooks, visualDirection, adaptationNotes, and grounding arrays must NOT inflate wordCount
  const measuredSocial = measureContentAssetLength(
    {
      hook: words(10, 'hookword'),
      mainCopy: words(110, 'bodyword'),
      cta: words(10, 'ctaword'),
      alternativeHooks: [words(40, 'althook'), words(40, 'althookb')],
      hashtags: ['#One', '#Two', '#Three', '#Four', '#Five'],
      visualDirection: words(50, 'vis'),
      adaptationNotes: words(40, 'adapt'),
      suppliedFactsUsed: [words(30, 'fact')],
      missingContextNotes: [words(30, 'missing')],
      researchCaveat: words(25, 'caveat'),
    },
    'social_post',
  );
  assert.equal(measuredSocial.wordCount, 130);

  // Deduplication: if hook is already repeated inside mainCopy, do not double-count it
  const sharedHook = 'Every founder hits a positioning wall before growth stalls';
  const deduped = measureContentAssetLength(
    {
      hook: sharedHook,
      mainCopy: `${sharedHook}. ${words(70)}`,
      cta: 'Reply AUDIT below.',
    },
    'social_post',
  );
  assert.equal(deduped.wordCount, countWords(`${sharedHook}. ${words(70)}`) + 3);

  // Compliance evaluation tiers: within_target vs slightly_short vs substantially_short vs above_target
  const medWithin = evaluateContentLengthCompliance(
    { hook: words(12, 'hk'), mainCopy: words(120, 'bd'), cta: words(8, 'ct') },
    { formatCategory: 'social_post', contentLength: 'medium', platform: 'LinkedIn' },
  );
  assert.equal(medWithin.status, 'within_target');
  assert.equal(medWithin.needsExpansion, false);

  const medSlightlyShort = evaluateContentLengthCompliance(
    { hook: words(10, 'hk'), mainCopy: words(90, 'bd'), cta: words(8, 'ct') }, // 108 words (>= 102 softMin, < 120 min)
    { formatCategory: 'social_post', contentLength: 'medium', platform: 'LinkedIn' },
  );
  assert.equal(medSlightlyShort.status, 'slightly_short');
  assert.equal(medSlightlyShort.needsExpansion, false);
  assert.equal(medSlightlyShort.meetsTarget, true);

  const medSubstantiallyShort = evaluateContentLengthCompliance(
    { hook: words(8, 'hk'), mainCopy: words(45, 'bd'), cta: words(5, 'ct') }, // 58 words (< 102 softMin)
    { formatCategory: 'social_post', contentLength: 'medium', platform: 'LinkedIn' },
  );
  assert.equal(medSubstantiallyShort.status, 'substantially_short');
  assert.equal(medSubstantiallyShort.needsExpansion, true);
  assert.ok(medSubstantiallyShort.notice);

  // Long-form article counts intro + articleSections
  const longArticle = evaluateContentLengthCompliance(
    {
      mainCopy: words(180, 'intro'),
      articleSections: Array.from({ length: 6 }, (_, i) => ({
        heading: `Section Heading ${i + 1} Insight`,
        body: words(240, `sec${i}`),
      })),
    },
    { formatCategory: 'long_form_article', contentLength: 'long', platform: 'Blog / Website' },
  );
  assert.equal(longArticle.sectionCount, 6);
  assert.equal(longArticle.status, 'within_target');
  assert.equal(longArticle.needsExpansion, false);

  // Carousel checks slide count and excludes visualCue from slideWordCount
  const shortCarouselTooFewSlides = evaluateContentLengthCompliance(
    {
      carouselSlides: [
        { slideNumber: 1, headline: words(5, 'hl'), body: words(30, 'sb'), visualCue: words(40, 'vc') },
        { slideNumber: 2, headline: words(5, 'hlb'), body: words(35, 'sbb'), visualCue: words(40, 'vcb') },
      ],
    },
    { formatCategory: 'carousel', contentLength: 'medium', platform: 'LinkedIn' },
  );
  assert.equal(shortCarouselTooFewSlides.slideCount, 2);
  assert.equal(shortCarouselTooFewSlides.slideWordCount, 75);
  assert.equal(shortCarouselTooFewSlides.status, 'substantially_short');
  assert.equal(shortCarouselTooFewSlides.needsExpansion, true);

  // Short video script excludes scene.visual and checks scenes, duration, and spoken dialogue
  const longVideoCompliant = evaluateContentLengthCompliance(
    {
      videoScript: {
        hook: words(10, 'vhk'),
        scenes: Array.from({ length: 6 }, (_, i) => ({
          sceneNumber: i + 1,
          visual: words(35, `vis${i}`), // must not be counted
          dialogue: words(22, `dlg${i}`),
          durationHint: '9s',
        })),
        cta: words(8, 'vct'),
      },
    },
    { formatCategory: 'short_video_script', contentLength: 'long', platform: 'TikTok' },
  );
  assert.equal(longVideoCompliant.sceneCount, 6);
  assert.equal(longVideoCompliant.dialogueWordCount, 150);
  assert.equal(longVideoCompliant.estimatedDurationSeconds, 54);
  assert.equal(longVideoCompliant.status, 'within_target');

  // buildStudioRefineVariables falls back cleanly to asset.contentLength
  const brand = makeBrand();
  const refineVars = buildStudioRefineVariables(
    {
      title: 'Test Asset',
      platform: 'LinkedIn',
      formatCategory: 'educational_post',
      formatLabel: 'Educational / Informative Post',
      contentLength: 'long',
      body: createEmptyAssetBody(),
      generationOptions: {
        ...buildDefaultGenerationOptions(extractStudioApprovedContext(brand, []), null),
        contentLength: undefined as unknown as 'medium',
      },
      handoffSnapshot: null,
    },
    'regenerate',
  );
  const parsedOpts = refineVars.studioGenerationOptions as { contentLength: string };
  assert.equal(parsedOpts.contentLength, 'long');
});

test('mergeExpandedStudioAsset preserves existing structured fields and prevents collapsing long-form sections', () => {
  const initialRaw = {
    title: 'Original Strategic Guide',
    hook: 'Why B2B positioning breaks at scale.',
    alternativeHooks: ['Alt Hook 1', 'Alt Hook 2'],
    mainCopy: 'Original framing intro.',
    cta: 'Book a diagnostic call.',
    hashtags: ['#B2B', '#Positioning'],
    visualDirection: 'Clean editorial diagram',
    adaptationNotes: 'Publish as canonical blog post.',
    articleSections: [
      { heading: 'Section 1', body: 'Initial concise copy.' },
      { heading: 'Section 2', body: 'Initial second section.' },
    ],
  };

  // Case 1: expansion omits hashtags, cta, visualDirection, adaptationNotes -> preserved cleanly
  const expandedPartial = {
    title: 'Expanded Strategic Guide',
    mainCopy: 'Richer framing introduction explaining category framing.',
    articleSections: [
      { heading: 'Section 1', body: 'Deeply developed section one with concrete steps.' },
      { heading: 'Section 2', body: 'Deeply developed section two with examples.' },
      { heading: 'Section 3', body: 'Newly added third section covering trade-offs.' },
    ],
  };
  const merged = mergeExpandedStudioAsset(initialRaw, expandedPartial, 'long_form_article');
  assert.equal(merged.title, 'Expanded Strategic Guide');
  assert.equal(merged.hook, 'Why B2B positioning breaks at scale.');
  assert.deepEqual(merged.alternativeHooks, ['Alt Hook 1', 'Alt Hook 2']);
  assert.equal(merged.cta, 'Book a diagnostic call.');
  assert.deepEqual(merged.hashtags, ['#B2B', '#Positioning']);
  assert.equal(merged.visualDirection, 'Clean editorial diagram');
  assert.equal(merged.adaptationNotes, 'Publish as canonical blog post.');
  assert.equal((merged.articleSections as Array<unknown>).length, 3);

  // Case 2: expansion returns empty articleSections for long_form_article -> original sections preserved
  const flattenedAttempt = {
    mainCopy: 'Tried to flatten everything.',
    articleSections: [],
  };
  const preservedSections = mergeExpandedStudioAsset(
    initialRaw,
    flattenedAttempt,
    'long_form_article',
  );
  assert.equal((preservedSections.articleSections as Array<unknown>).length, 2);
});

test('duplicate expansion prevention, failure-safe error formatting, and post-expansion editor & version refresh', () => {
  // Duplicate / concurrent mutation lock
  assert.equal(
    canStartStudioAssetOperation({ hasAsset: false, inFlight: false, saving: false, refining: false }),
    false,
  );
  assert.equal(
    canStartStudioAssetOperation({ hasAsset: true, inFlight: true, saving: false, refining: false }),
    false,
  );
  assert.equal(
    canStartStudioAssetOperation({ hasAsset: true, inFlight: false, saving: true, refining: false }),
    false,
  );
  assert.equal(
    canStartStudioAssetOperation({ hasAsset: true, inFlight: false, saving: false, refining: true }),
    false,
  );
  assert.equal(
    canStartStudioAssetOperation({
      hasAsset: true,
      inFlight: false,
      saving: false,
      refining: false,
      deleting: true,
    }),
    false,
  );
  assert.equal(
    canStartStudioAssetOperation({ hasAsset: true, inFlight: false, saving: false, refining: false }),
    true,
  );

  // Failure-safe save error formatting confirms original draft remains preserved
  assert.equal(
    formatPreservedRefinementSaveError(new Error('Failed to create content asset version.')),
    'Failed to create content asset version. Your original draft remains preserved.',
  );
  assert.equal(
    formatPreservedRefinementSaveError('unexpected non-error'),
    'Failed to create content asset version. Your original draft remains preserved.',
  );

  // Editor copy reconciliation & length validation refresh after successful Expand Draft
  const words = (n: number, prefix = 'w') =>
    Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`).join(' ');
  const brand = makeBrand();
  const baseOpts = buildDefaultGenerationOptions(extractStudioApprovedContext(brand, []), null);
  const initialBody = {
    ...createEmptyAssetBody(),
    mainCopy: words(90, 'intro'),
    articleSections: [
      { heading: 'Sec 1', body: words(100, 'a') },
      { heading: 'Sec 2', body: words(100, 'b') },
    ],
  };
  const expandedCompliantBody = {
    ...createEmptyAssetBody(),
    mainCopy: words(130, 'intro'),
    articleSections: Array.from({ length: 5 }, (_, i) => ({
      heading: `Expanded Section ${i + 1}`,
      body: words(190, `exp${i}`),
    })),
  };

  const expandedAsset: ContentAsset = {
    id: 'asset-expand-refresh',
    userId: brand.userId,
    brandId: brand.id,
    calendarId: null,
    calendarItemId: null,
    title: 'Expanded Medium Article',
    platform: 'Blog / Website',
    formatCategory: 'long_form_article',
    formatLabel: 'Long-Form Article / Blog',
    contentPillar: 'Positioning',
    contentTheme: 'Clarity',
    targetAudience: 'Founders',
    contentObjective: 'Educate',
    toneOfVoice: 'Direct',
    contentLength: 'medium',
    scheduledDate: null,
    workflowStatus: 'draft',
    source: 'edited_ai',
    currentVersionNumber: 2,
    approvedVersionNumber: null,
    approvedAt: null,
    publishedAt: null,
    body: expandedCompliantBody,
    generationOptions: { ...baseOpts, formatCategory: 'long_form_article', contentLength: 'medium' },
    handoffSnapshot: null,
    promptId: 'content_studio_refine_asset',
    promptVersion: 'v1',
    model: 'gemini-4-hydrogen',
    generatedAt: '2026-12-01T00:00:00.000Z',
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };

  // Compliant expansion clears short-length warning
  assert.equal(resolvePostRefinementLengthValidation(expandedAsset, 'expand'), undefined);

  // Under-target expansion returns updated evaluation reflecting higher word count
  const stillShortAsset: ContentAsset = {
    ...expandedAsset,
    body: {
      ...createEmptyAssetBody(),
      mainCopy: words(100, 'intro'),
      articleSections: Array.from({ length: 3 }, (_, i) => ({
        heading: `Sec ${i + 1}`,
        body: words(150, `mid${i}`),
      })),
    },
  };
  const updatedEval = resolvePostRefinementLengthValidation(stillShortAsset, 'expand');
  assert.equal(updatedEval?.status, 'substantially_short');
  assert.equal(updatedEval?.expansionAttempted, true);
  assert.equal(updatedEval?.expansionApplied, true);
  assert.ok((updatedEval?.wordCount ?? 0) > 500);

  // Editor state & asset list reconcile cleanly to expanded v2 content
  const reconciledList = reconcileAssetsAfterUpsert(
    [{ ...expandedAsset, currentVersionNumber: 1, body: initialBody }],
    expandedAsset,
  );
  assert.equal(reconciledList.length, 1);
  assert.equal(reconciledList[0].currentVersionNumber, 2);

  const editorReconcile = reconcileAsyncSaveResult({
    currentRevision: 1,
    saveStartRevision: 1,
    currentBrandId: brand.id,
    requestBrandId: brand.id,
    currentState: { title: 'Initial Title', body: initialBody, hashtagsText: '' },
    savedState: { title: expandedAsset.title, body: expandedAsset.body, hashtagsText: '' },
    buildSnapshotValue: buildContentStudioCopySnapshot,
  });
  assert.equal(editorReconcile.status, 'clean');
  assert.equal(editorReconcile.nextState.title, 'Expanded Medium Article');
  assert.equal(editorReconcile.nextState.body.articleSections.length, 5);
  assert.equal(
    editorReconcile.nextSnapshot,
    createBaselineSnapshot(
      buildContentStudioCopySnapshot({
        title: expandedAsset.title,
        body: expandedAsset.body,
        hashtagsText: '',
      }),
    ),
  );
});


