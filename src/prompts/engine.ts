import type {
  AiGenerateRequest,
  AiGenerateResponse,
  Brand,
  BrandStrategyModule,
  ModuleStatus,
  StrategyModuleKey,
  UpsertBrandModuleInput,
} from '../types/brand.ts';
import {
  DEFAULT_PROMPT_REGISTRY,
  resolveExecutablePrompt,
} from './registry.ts';
import {
  BrandContextIsolationError,
  PromptCompilationError,
  type BuildVerifiedBrandContextInput,
  type CompiledPromptPayload,
  type PromptDefinition,
  type PromptExecutionResult,
  type PromptExecutionSuccess,
  type PromptFieldSchema,
  type PromptOutputStructure,
  type PromptRegistry,
  type VariableValidationResult,
  type VerifiedBrandContext,
} from './types.ts';
import {
  compactApprovedList,
  extractVerifiedCustomerLists,
  extractVerifiedMarketingList,
  optimizeMarketingStrategyPromptVariables,
  projectCompactBrandFoundation,
  projectCompactBrandMessaging,
  projectCompactCustomerMeasurementCues,
  projectExistingApprovedStrategyTitles,
  renderPromptWithVariables,
  type ApprovedRecordKind,
  type CompactApprovedListOptions,
} from './marketingContextBudget.ts';
import {
  compactApprovedContentList,
  extractVerifiedContentList,
  isContentStrategyPromptId,
  optimizeContentStrategyPromptVariables,
  projectContentStrategySupplementalModule,
} from './contentContextBudget.ts';
import {
  CONTENT_CALENDAR_PROMPT_IDS,
  CONTENT_CALENDAR_PROMPT_TARGET_BUDGET,
  isContentCalendarPromptId,
  optimizeContentCalendarPromptVariables,
  projectCalendarSupplementalModule,
} from './calendarContextBudget.ts';
import {
  CONTENT_STUDIO_PROMPT_IDS,
  CONTENT_STUDIO_PROMPT_TARGET_BUDGET,
  isContentStudioPromptId,
  optimizeContentStudioPromptVariables,
  projectStudioSupplementalModule,
} from './studioContextBudget.ts';
import {
  CUSTOMER_INTELLIGENCE_PROMPT_IDS,
  CUSTOMER_INTELLIGENCE_PROMPT_TARGET_BUDGET,
  compactBrandFoundationForPrompt,
  compactBrandMessagingForPrompt,
  compactPersonasForAudienceInterests,
  isCustomerIntelligencePromptId,
  optimizeAudienceInterestsVariables,
  optimizeCustomerIntelligencePromptVariables,
  optimizeCustomerPersonasOrMessagingVariables,
  type CustomerIntelligencePromptId,
} from './customerContextBudget.ts';
import {
  buildStudioLengthPromptInstruction,
  buildStudioRefineLengthInstruction,
  resolveStudioMaxOutputTokens,
} from '../utils/contentLengthSpec.ts';

export {
  MARKETING_STRATEGY_PROMPT_TARGET_BUDGET,
  compactApprovedList,
  optimizeChannelsTacticsVariables,
  optimizeGoalsObjectivesVariables,
  optimizeKpisVariables,
  optimizeMarketingStrategyPromptVariables,
  optimizeRoadmapVariables,
  type ApprovedRecordKind,
  type CompactApprovedListOptions,
} from './marketingContextBudget.ts';
export {
  CONTENT_STRATEGY_PROMPT_IDS,
  CONTENT_STRATEGY_PROMPT_TARGET_BUDGET,
  compactApprovedContentList,
  extractVerifiedContentList,
  isContentStrategyPromptId,
  optimizeContentDistributionVariables,
  optimizeContentFormatsVariables,
  optimizeContentGovernanceVariables,
  optimizeContentObjectivesVariables,
  optimizeContentPillarsVariables,
  optimizeContentStrategyPromptVariables,
  optimizeContentThemesVariables,
  type ContentApprovedListKey,
  type ContentStrategyPromptId,
} from './contentContextBudget.ts';
export {
  CONTENT_CALENDAR_PROMPT_IDS,
  CONTENT_CALENDAR_PROMPT_TARGET_BUDGET,
  isContentCalendarPromptId,
  optimizeContentCalendarPromptVariables,
  projectCalendarSupplementalModule,
  type ContentCalendarPromptId,
} from './calendarContextBudget.ts';
export {
  CONTENT_STUDIO_PROMPT_IDS,
  CONTENT_STUDIO_PROMPT_TARGET_BUDGET,
  isContentStudioPromptId,
  optimizeContentStudioPromptVariables,
  projectStudioSupplementalModule,
  type ContentStudioPromptId,
} from './studioContextBudget.ts';
export {
  CUSTOMER_INTELLIGENCE_PROMPT_IDS,
  CUSTOMER_INTELLIGENCE_PROMPT_TARGET_BUDGET,
  compactBrandFoundationForPrompt,
  compactBrandMessagingForPrompt,
  compactPersonasForAudienceInterests,
  isCustomerIntelligencePromptId,
  optimizeAudienceInterestsVariables,
  optimizeCustomerIntelligencePromptVariables,
  optimizeCustomerPersonasOrMessagingVariables,
  type CustomerIntelligencePromptId,
} from './customerContextBudget.ts';

export const ENGINE_MAX_PROMPT_LENGTH = 12_000;
export const ENGINE_MAX_CONTEXT_LENGTH = 24_000;

export const CANONICAL_STRATEGY_MODULE_ORDER = [
  'brandFoundation',
  'brandMessaging',
  'customerIntelligence',
  'marketingStrategy',
  'contentStrategy',
] as const satisfies readonly StrategyModuleKey[];

const KNOWN_STRATEGY_MODULE_KEY_SET = new Set<string>(CANONICAL_STRATEGY_MODULE_ORDER);

export function isKnownStrategyModuleKey(key: string): key is StrategyModuleKey {
  return KNOWN_STRATEGY_MODULE_KEY_SET.has(key);
}

const BRAND_CONTEXT_STRING_FIELDS = [
  'brandName',
  'businessDescription',
  'industry',
  'productsOrServices',
  'targetMarket',
  'primaryLocation',
  'websiteUrl',
  'socialLinks',
  'existingMission',
  'existingVision',
  'marketingChallenges',
  'businessGoals',
  'competitors',
  'additionalNotes',
] as const;

export type AiExecutor = (request: AiGenerateRequest) => Promise<AiGenerateResponse>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Ensures downstream prompts consuming strategy modules receive ONLY explicitly
 * approved facts (`approvedSummary` or approved sections) and never pending/rejected
 * AI suggestions from upstream drafts. Legacy flat fixtures without section state
 * continue to pass through unchanged.
 */
function sanitizeApprovedStrategyContent(
  moduleKey: StrategyModuleKey,
  status: BrandStrategyModule['status'],
  content: Record<string, unknown>,
): Record<string, unknown> {
  if (moduleKey === 'brandFoundation' || moduleKey === 'brandMessaging') {
    if (status === 'completed' && isRecord(content.approvedSummary)) {
      return {
        brandId: content.brandId,
        completedAt: content.completedAt ?? null,
        approvedSummary: content.approvedSummary,
      };
    }

    const sectionKeys =
      moduleKey === 'brandFoundation'
        ? ['purpose', 'mission', 'vision', 'coreValues', 'positioning']
        : ['coreValueProposition', 'messagingPillars', 'voiceAndTone', 'audienceAngles'];

    const hasStructuredSections = sectionKeys.some((key) => isRecord(content[key]));
    if (hasStructuredSections) {
      const filtered: Record<string, unknown> = {
        brandId: content.brandId,
        status,
      };
      let approvedSectionCount = 0;
      for (const key of sectionKeys) {
        const sec = content[key];
        if (!isRecord(sec) || sec.approved !== true) continue;
        approvedSectionCount += 1;
        const cleanSection = { ...sec };
        delete cleanSection.aiSuggestedStatement;
        delete cleanSection.aiSuggestedAttributes;
        delete cleanSection.aiSuggestedPillars;
        delete cleanSection.aiSuggestedGuardrails;
        delete cleanSection.aiSuggestedAngles;
        delete cleanSection.suggestionStatus;
        filtered[key] = cleanSection;
      }
      return approvedSectionCount > 0 ? filtered : {};
    }
  }

  if (moduleKey === 'customerIntelligence') {
    if (status === 'completed' && isRecord(content.approvedSummary)) {
      return {
        brandId: content.brandId,
        completedAt: content.completedAt ?? null,
        approvedSummary: content.approvedSummary,
      };
    }

    const hasStructuredLists =
      Array.isArray(content.personas) ||
      Array.isArray(content.interests) ||
      Array.isArray(content.aiSuggestedPersonas) ||
      Array.isArray(content.aiSuggestedInterests);

    if (hasStructuredLists) {
      const approvedPersonas = (Array.isArray(content.personas) ? content.personas : [])
        .filter((item): item is Record<string, unknown> => isRecord(item) && item.approved === true)
        .map((persona) => {
          const clean = { ...persona };
          delete clean.aiHypothesisNote;
          return clean;
        });

      const approvedInterests = (Array.isArray(content.interests) ? content.interests : [])
        .filter((item): item is Record<string, unknown> => isRecord(item) && item.approved === true);

      if (approvedPersonas.length === 0 && approvedInterests.length === 0) {
        return {};
      }

      return {
        brandId: content.brandId,
        status,
        personas: approvedPersonas,
        interests: approvedInterests,
      };
    }
  }

  if (moduleKey === 'marketingStrategy') {
    if (status === 'completed' && isRecord(content.approvedSummary)) {
      return {
        brandId: content.brandId,
        completedAt: content.completedAt ?? null,
        approvedSummary: content.approvedSummary,
      };
    }

    const hasStructuredLists =
      Array.isArray(content.goals) ||
      Array.isArray(content.objectives) ||
      Array.isArray(content.channels) ||
      Array.isArray(content.tactics) ||
      Array.isArray(content.kpis) ||
      Array.isArray(content.roadmapItems) ||
      Array.isArray(content.aiSuggestedGoals) ||
      Array.isArray(content.aiSuggestedObjectives) ||
      Array.isArray(content.aiSuggestedChannels) ||
      Array.isArray(content.aiSuggestedTactics) ||
      Array.isArray(content.aiSuggestedKpis) ||
      Array.isArray(content.aiSuggestedRoadmapItems);

    if (hasStructuredLists) {
      const filterApproved = (list: unknown): Record<string, unknown>[] =>
        (Array.isArray(list) ? list : [])
          .filter((item): item is Record<string, unknown> => isRecord(item) && item.approved === true)
          .map((item) => {
            const clean = { ...item };
            delete clean.aiHypothesisNote;
            return clean;
          });

      const approvedGoals = filterApproved(content.goals);
      const approvedObjectives = filterApproved(content.objectives);
      const approvedChannels = filterApproved(content.channels);
      const approvedTactics = filterApproved(content.tactics);
      const approvedKpis = filterApproved(content.kpis);
      const approvedRoadmapItems = filterApproved(content.roadmapItems);

      if (
        approvedGoals.length === 0 &&
        approvedObjectives.length === 0 &&
        approvedChannels.length === 0 &&
        approvedTactics.length === 0 &&
        approvedKpis.length === 0 &&
        approvedRoadmapItems.length === 0
      ) {
        return {};
      }

      return {
        brandId: content.brandId,
        status,
        goals: approvedGoals,
        objectives: approvedObjectives,
        channels: approvedChannels,
        tactics: approvedTactics,
        kpis: approvedKpis,
        roadmapItems: approvedRoadmapItems,
      };
    }
  }

  if (moduleKey === 'contentStrategy') {
    if (status === 'completed' && isRecord(content.approvedSummary)) {
      return {
        brandId: content.brandId,
        completedAt: content.completedAt ?? null,
        approvedSummary: content.approvedSummary,
      };
    }

    const hasStructuredLists =
      Array.isArray(content.objectives) ||
      Array.isArray(content.pillars) ||
      Array.isArray(content.themes) ||
      Array.isArray(content.formats) ||
      Array.isArray(content.series) ||
      Array.isArray(content.distribution) ||
      Array.isArray(content.governance) ||
      Array.isArray(content.aiSuggestedObjectives) ||
      Array.isArray(content.aiSuggestedPillars) ||
      Array.isArray(content.aiSuggestedThemes) ||
      Array.isArray(content.aiSuggestedFormats) ||
      Array.isArray(content.aiSuggestedSeries) ||
      Array.isArray(content.aiSuggestedDistribution) ||
      Array.isArray(content.aiSuggestedGovernance);

    if (hasStructuredLists) {
      const filterApproved = (list: unknown): Record<string, unknown>[] =>
        (Array.isArray(list) ? list : [])
          .filter((item): item is Record<string, unknown> => isRecord(item) && item.approved === true)
          .map((item) => {
            const clean = { ...item };
            delete clean.aiHypothesisNote;
            return clean;
          });

      const approvedObjectives = filterApproved(content.objectives);
      const approvedPillars = filterApproved(content.pillars);
      const approvedThemes = filterApproved(content.themes);
      const approvedFormats = filterApproved(content.formats);
      const approvedSeries = filterApproved(content.series);
      const approvedDistribution = filterApproved(content.distribution);
      const approvedGovernance = filterApproved(content.governance);

      if (
        approvedObjectives.length === 0 &&
        approvedPillars.length === 0 &&
        approvedThemes.length === 0 &&
        approvedFormats.length === 0 &&
        approvedSeries.length === 0 &&
        approvedDistribution.length === 0 &&
        approvedGovernance.length === 0
      ) {
        return {};
      }

      return {
        brandId: content.brandId,
        status,
        objectives: approvedObjectives,
        pillars: approvedPillars,
        themes: approvedThemes,
        formats: approvedFormats,
        series: approvedSeries,
        distribution: approvedDistribution,
        governance: approvedGovernance,
      };
    }
  }

  return content;
}

export function buildVerifiedBrandContext(
  input: BuildVerifiedBrandContextInput,
): VerifiedBrandContext {
  const expectedBrandId = input.expectedBrandId.trim();
  if (!expectedBrandId) {
    throw new BrandContextIsolationError('An explicit brandId is required for prompt execution.');
  }

  const brand = input.brand;
  if (!brand) {
    throw new BrandContextIsolationError(
      `Verified brand record for brand "${expectedBrandId}" was not provided.`,
    );
  }

  if (brand.id !== expectedBrandId) {
    throw new BrandContextIsolationError(
      `Brand context isolation violation: expected brand "${expectedBrandId}" but received context for "${brand.id}".`,
    );
  }

  const expectedOwnerUserId = input.expectedOwnerUserId?.trim();
  if (expectedOwnerUserId && brand.userId !== expectedOwnerUserId) {
    throw new BrandContextIsolationError(
      `Brand ownership isolation violation: brand "${expectedBrandId}" does not belong to the active owner.`,
    );
  }

  const suppliedFacts: Record<string, string> = {};
  const missingBrandFields: string[] = [];

  for (const field of BRAND_CONTEXT_STRING_FIELDS) {
    const rawValue = brand[field];
    const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
    if (trimmed) {
      suppliedFacts[field] = trimmed;
    } else {
      missingBrandFields.push(field);
    }
  }

  const approvedStrategyModules: Partial<
    Record<
      StrategyModuleKey,
      {
        readonly moduleKey: StrategyModuleKey;
        readonly status: BrandStrategyModule['status'];
        readonly promptId: string | null;
        readonly promptVersion: string | null;
        readonly content: Record<string, unknown>;
        readonly updatedAt: string;
      }
    >
  > = {};

  for (const mod of input.strategyModules ?? []) {
    if (mod.brandId !== expectedBrandId) {
      throw new BrandContextIsolationError(
        `Strategy module isolation violation: module "${mod.moduleKey}" belongs to brand "${mod.brandId}", not "${expectedBrandId}".`,
      );
    }
    if (expectedOwnerUserId && mod.userId !== expectedOwnerUserId) {
      throw new BrandContextIsolationError(
        `Strategy module ownership violation: module "${mod.moduleKey}" does not belong to the active owner.`,
      );
    }
    if (brand.userId && mod.userId !== brand.userId) {
      throw new BrandContextIsolationError(
        `Strategy module owner mismatch for brand "${expectedBrandId}".`,
      );
    }
    if (mod.status === 'not_started') {
      continue;
    }
    if (!isKnownStrategyModuleKey(mod.moduleKey)) {
      continue;
    }

    const sanitizedContent = sanitizeApprovedStrategyContent(
      mod.moduleKey,
      mod.status,
      mod.content,
    );
    if (Object.keys(sanitizedContent).length === 0) {
      continue;
    }

    approvedStrategyModules[mod.moduleKey] = Object.freeze({
      moduleKey: mod.moduleKey,
      status: mod.status,
      promptId: mod.promptId,
      promptVersion: mod.promptVersion,
      content: sanitizedContent,
      updatedAt: mod.updatedAt,
    });
  }

  return Object.freeze({
    brandId: brand.id,
    ownerUserId: brand.userId,
    brandName: brand.brandName.trim(),
    suppliedFacts: Object.freeze(suppliedFacts),
    missingBrandFields: Object.freeze(missingBrandFields),
    approvedStrategyModules: Object.freeze(approvedStrategyModules),
  });
}

function serializeModuleForVariable(
  mod:
    | {
        status: BrandStrategyModule['status'];
        promptId: string | null;
        promptVersion: string | null;
        content: Record<string, unknown>;
      }
    | undefined,
): string | undefined {
  if (!mod || !mod.content || Object.keys(mod.content).length === 0) {
    return undefined;
  }
  return JSON.stringify({
    status: mod.status,
    promptId: mod.promptId,
    promptVersion: mod.promptVersion,
    content: mod.content,
  });
}

// Shared compaction & verified-list extraction utilities live in ./marketingContextBudget.ts
// and are re-exported from this module to preserve existing imports cleanly.

export function buildPromptVariableMap(
  verifiedContext: VerifiedBrandContext,
  extraVariables?: Record<string, unknown>,
): Record<string, string> {
  const resolved: Record<string, string> = {};

  for (const [key, value] of Object.entries(verifiedContext.suppliedFacts)) {
    if (value.trim()) {
      resolved[key] = value.trim();
    }
  }

  const foundationVar = serializeModuleForVariable(
    verifiedContext.approvedStrategyModules.brandFoundation,
  );
  if (foundationVar) {
    resolved.approvedBrandFoundation = foundationVar;
  }

  const messagingVar = serializeModuleForVariable(
    verifiedContext.approvedStrategyModules.brandMessaging,
  );
  if (messagingVar) {
    resolved.approvedBrandMessaging = messagingVar;
  }

  const { personas: verifiedPersonas, interests: verifiedInterests } =
    extractVerifiedCustomerLists(verifiedContext);
  if (verifiedPersonas.length > 0) {
    const compactedPersonas = compactApprovedList(verifiedPersonas, { kind: 'persona' });
    if (compactedPersonas.length > 0) {
      resolved.approvedCustomerPersonas = JSON.stringify(compactedPersonas);
    }
  }

  if (verifiedInterests.length > 0) {
    const compactedInterests = compactApprovedList(verifiedInterests, { kind: 'interest' });
    if (compactedInterests.length > 0) {
      resolved.approvedAudienceInterests = JSON.stringify(compactedInterests);
    }
  }

  const verifiedGoals = extractVerifiedMarketingList(verifiedContext, 'goals');
  if (verifiedGoals.length > 0) {
    const compactedGoals = compactApprovedList(verifiedGoals, { kind: 'goal' });
    if (compactedGoals.length > 0) {
      resolved.approvedMarketingGoals = JSON.stringify(compactedGoals);
    }
  }

  const verifiedObjectives = extractVerifiedMarketingList(verifiedContext, 'objectives');
  if (verifiedObjectives.length > 0) {
    const compactedObjectives = compactApprovedList(verifiedObjectives, { kind: 'objective' });
    if (compactedObjectives.length > 0) {
      resolved.approvedMarketingObjectives = JSON.stringify(compactedObjectives);
    }
  }

  const verifiedChannels = extractVerifiedMarketingList(verifiedContext, 'channels');
  if (verifiedChannels.length > 0) {
    const compactedChannels = compactApprovedList(verifiedChannels, { kind: 'channel' });
    if (compactedChannels.length > 0) {
      resolved.approvedMarketingChannels = JSON.stringify(compactedChannels);
    }
  }

  const verifiedTactics = extractVerifiedMarketingList(verifiedContext, 'tactics');
  if (verifiedTactics.length > 0) {
    const compactedTactics = compactApprovedList(verifiedTactics, { kind: 'tactic' });
    if (compactedTactics.length > 0) {
      resolved.approvedMarketingTactics = JSON.stringify(compactedTactics);
    }
  }

  const verifiedKpis = extractVerifiedMarketingList(verifiedContext, 'kpis');
  if (verifiedKpis.length > 0) {
    const compactedKpis = compactApprovedList(verifiedKpis, { kind: 'kpi' });
    if (compactedKpis.length > 0) {
      resolved.approvedMarketingKpis = JSON.stringify(compactedKpis);
    }
  }

  const verifiedRoadmap = extractVerifiedMarketingList(verifiedContext, 'roadmapItems');
  if (verifiedRoadmap.length > 0) {
    const compactedRoadmap = compactApprovedList(verifiedRoadmap, { kind: 'roadmap' });
    if (compactedRoadmap.length > 0) {
      resolved.approvedMarketingRoadmap = JSON.stringify(compactedRoadmap);
    }
  }

  const contentVarPairs: ReadonlyArray<[string, 'objectives' | 'pillars' | 'themes' | 'formats' | 'series' | 'distribution' | 'governance']> = [
    ['approvedContentObjectives', 'objectives'],
    ['approvedContentPillars', 'pillars'],
    ['approvedContentThemes', 'themes'],
    ['approvedContentFormats', 'formats'],
    ['approvedContentSeries', 'series'],
    ['approvedContentDistribution', 'distribution'],
    ['approvedContentGovernance', 'governance'],
  ];

  for (const [varName, listKey] of contentVarPairs) {
    const verifiedItems = extractVerifiedContentList(verifiedContext, listKey);
    if (verifiedItems.length > 0) {
      const compacted = compactApprovedContentList(verifiedItems, listKey);
      if (compacted.length > 0) {
        resolved[varName] = JSON.stringify(compacted);
      }
    }
  }

  if (resolved.approvedMarketingObjectives || resolved.approvedMarketingChannels) {
    resolved.approvedMarketingSummary = JSON.stringify({
      objectives: verifiedObjectives.length > 0 ? compactApprovedList(verifiedObjectives, { kind: 'objective' }) : [],
      channels: verifiedChannels.length > 0 ? compactApprovedList(verifiedChannels, { kind: 'channel' }) : [],
      kpis: verifiedKpis.length > 0 ? compactApprovedList(verifiedKpis, { kind: 'kpi' }) : [],
    });
  }

  if (resolved.approvedCustomerPersonas || resolved.approvedAudienceInterests) {
    resolved.approvedAudienceSummary = JSON.stringify({
      personas: verifiedPersonas.length > 0 ? compactApprovedList(verifiedPersonas, { kind: 'persona' }) : [],
      interests: verifiedInterests.length > 0 ? compactApprovedList(verifiedInterests, { kind: 'interest' }) : [],
    });
  }

  if (extraVariables) {
    const protectedFactKeys = new Set<string>([
      'brandName',
      'businessDescription',
      'industry',
      'productsOrServices',
      'targetMarket',
      'primaryLocation',
    ]);
    const protectedApprovedKeys = new Set<string>([
      'approvedBrandFoundation',
      'approvedBrandMessaging',
      'approvedCustomerPersonas',
      'approvedAudienceInterests',
      'approvedAudienceSummary',
      'approvedMarketingGoals',
      'approvedMarketingObjectives',
      'approvedMarketingChannels',
      'approvedMarketingTactics',
      'approvedMarketingKpis',
      'approvedMarketingRoadmap',
      'approvedMarketingSummary',
      'approvedContentObjectives',
      'approvedContentPillars',
      'approvedContentThemes',
      'approvedContentFormats',
      'approvedContentSeries',
      'approvedContentDistribution',
      'approvedContentGovernance',
      'studioBrandContext',
      'studioAudienceContext',
      'studioStrategyContext',
      'studioLengthSpec',
    ]);

    for (const [key, rawValue] of Object.entries(extraVariables)) {
      if (rawValue === undefined || rawValue === null) continue;
      if (protectedFactKeys.has(key) && resolved[key]) continue;
      if (protectedApprovedKeys.has(key)) continue;

      let serializedValue = '';
      if (typeof rawValue === 'string') {
        serializedValue = rawValue.trim();
      } else if (Array.isArray(rawValue) || typeof rawValue === 'object') {
        const serialized = JSON.stringify(rawValue);
        if (serialized && serialized !== '[]' && serialized !== '{}') {
          serializedValue = serialized;
        }
      } else {
        serializedValue = String(rawValue);
      }

      if (!serializedValue) continue;
      if (key === 'additionalNotes' && resolved.additionalNotes) {
        const existingNorm = resolved.additionalNotes.replace(/\s+/g, ' ').trim().toLowerCase();
        const incomingNorm = serializedValue.replace(/\s+/g, ' ').trim().toLowerCase();
        if (existingNorm !== incomingNorm && !existingNorm.includes(incomingNorm)) {
          resolved.additionalNotes = `${resolved.additionalNotes} | ${serializedValue}`;
        }
      } else {
        resolved[key] = serializedValue;
      }
    }
  }

  return resolved;
}

export function validateRequiredVariables(
  definition: PromptDefinition,
  variables: Record<string, string>,
): VariableValidationResult {
  const resolvedVariables: Record<string, string> = {};
  const missingVariables: string[] = [];

  for (const key of definition.requiredVariables) {
    const val = typeof variables[key] === 'string' ? variables[key].trim() : '';
    if (!val) {
      missingVariables.push(key);
    } else {
      resolvedVariables[key] = val;
    }
  }

  for (const key of definition.optionalVariables) {
    const val = typeof variables[key] === 'string' ? variables[key].trim() : '';
    resolvedVariables[key] = val || 'Not provided';
  }

  return {
    valid: missingVariables.length === 0,
    missingVariables,
    resolvedVariables,
  };
}

const MODULE_TEMPLATE_VARIABLES: Record<StrategyModuleKey, readonly string[]> = {
  brandFoundation: ['approvedBrandFoundation'],
  brandMessaging: ['approvedBrandMessaging'],
  customerIntelligence: [
    'approvedCustomerPersonas',
    'approvedAudienceInterests',
    'approvedAudienceSummary',
  ],
  marketingStrategy: [
    'approvedMarketingGoals',
    'approvedMarketingObjectives',
    'approvedMarketingChannels',
    'approvedMarketingTactics',
    'approvedMarketingKpis',
    'approvedMarketingRoadmap',
    'approvedMarketingSummary',
  ],
  contentStrategy: [
    'approvedContentObjectives',
    'approvedContentPillars',
    'approvedContentThemes',
    'approvedContentFormats',
    'approvedContentSeries',
    'approvedContentDistribution',
    'approvedContentGovernance',
  ],
};

function extractTemplateVariableNames(template: string): Set<string> {
  const names = new Set<string>();
  const matches = template.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g);
  for (const match of matches) {
    if (match[1]) {
      names.add(match[1]);
    }
  }
  return names;
}

const MARKETING_STRATEGY_SUPPLEMENTAL_FACT_EXCLUSIONS: Record<string, ReadonlySet<string>> = {
  marketing_strategy_goals_objectives: new Set([
    'existingMission',
    'existingVision',
    'websiteUrl',
    'socialLinks',
  ]),
  marketing_strategy_channels_tactics: new Set([
    'existingMission',
    'existingVision',
    'websiteUrl',
    'socialLinks',
  ]),
  marketing_strategy_kpis: new Set([
    'existingMission',
    'existingVision',
    'websiteUrl',
    'socialLinks',
    'competitors',
    'businessDescription',
  ]),
  marketing_strategy_roadmap: new Set([
    'existingMission',
    'existingVision',
    'websiteUrl',
    'socialLinks',
    'competitors',
    'businessDescription',
    'businessGoals',
  ]),
  content_strategy_objectives: new Set([
    'existingMission',
    'existingVision',
    'websiteUrl',
    'socialLinks',
    'competitors',
  ]),
  content_strategy_pillars: new Set([
    'existingMission',
    'existingVision',
    'websiteUrl',
    'socialLinks',
    'competitors',
  ]),
  content_strategy_themes: new Set([
    'existingMission',
    'existingVision',
    'websiteUrl',
    'socialLinks',
    'competitors',
    'businessDescription',
    'businessGoals',
  ]),
  content_strategy_formats: new Set([
    'existingMission',
    'existingVision',
    'websiteUrl',
    'socialLinks',
    'competitors',
    'businessDescription',
    'businessGoals',
  ]),
  content_strategy_distribution: new Set([
    'existingMission',
    'existingVision',
    'websiteUrl',
    'socialLinks',
    'competitors',
    'businessDescription',
    'businessGoals',
  ]),
  content_strategy_governance: new Set([
    'existingMission',
    'existingVision',
    'websiteUrl',
    'socialLinks',
    'competitors',
    'businessDescription',
    'businessGoals',
    'marketingChallenges',
  ]),
  content_calendar_weekly_batch: new Set([
    'existingMission',
    'existingVision',
    'websiteUrl',
    'socialLinks',
    'competitors',
    'businessDescription',
    'businessGoals',
    'marketingChallenges',
  ]),
  content_studio_generate_asset: new Set([
    'existingMission',
    'existingVision',
    'websiteUrl',
    'socialLinks',
    'competitors',
    'businessDescription',
    'businessGoals',
    'marketingChallenges',
    'additionalNotes',
  ]),
  content_studio_refine_asset: new Set([
    'existingMission',
    'existingVision',
    'websiteUrl',
    'socialLinks',
    'competitors',
    'businessDescription',
    'businessGoals',
    'marketingChallenges',
    'additionalNotes',
  ]),
};

/**
 * Explicit prompt-scoped upstream dependency allowlist.
 * Downstream or unrecognized strategy modules NEVER enter earlier-stage prompts
 * during backward navigation / regeneration.
 */
export const PROMPT_UPSTREAM_MODULE_DEPENDENCIES: Readonly<
  Record<string, readonly StrategyModuleKey[]>
> = Object.freeze({
  brand_foundation_core_values_discovery: [],
  brand_foundation_core_values_refinement: [],
  brand_foundation_synthesis: [],

  brand_messaging_options: ['brandFoundation'],
  brand_messaging_framework: ['brandFoundation'],

  customer_personas_synthesis: ['brandFoundation', 'brandMessaging'],
  customer_audience_interests: [
    'brandFoundation',
    'brandMessaging',
    'customerIntelligence',
  ],

  marketing_strategy_goals_objectives: [
    'brandFoundation',
    'brandMessaging',
    'customerIntelligence',
    'marketingStrategy',
  ],
  marketing_strategy_channels_tactics: [
    'brandFoundation',
    'brandMessaging',
    'customerIntelligence',
    'marketingStrategy',
  ],
  marketing_strategy_kpis: [
    'brandFoundation',
    'brandMessaging',
    'customerIntelligence',
    'marketingStrategy',
  ],
  marketing_strategy_roadmap: [
    'brandFoundation',
    'brandMessaging',
    'marketingStrategy',
  ],

  content_strategy_objectives: [
    'brandFoundation',
    'brandMessaging',
    'customerIntelligence',
    'marketingStrategy',
    'contentStrategy',
  ],
  content_strategy_pillars: [
    'brandFoundation',
    'brandMessaging',
    'customerIntelligence',
    'marketingStrategy',
    'contentStrategy',
  ],
  content_strategy_themes: [
    'brandFoundation',
    'brandMessaging',
    'customerIntelligence',
    'marketingStrategy',
    'contentStrategy',
  ],
  content_strategy_formats: [
    'brandFoundation',
    'brandMessaging',
    'customerIntelligence',
    'marketingStrategy',
    'contentStrategy',
  ],
  content_strategy_distribution: [
    'brandFoundation',
    'brandMessaging',
    'customerIntelligence',
    'marketingStrategy',
    'contentStrategy',
  ],
  content_strategy_governance: [
    'brandFoundation',
    'brandMessaging',
    'customerIntelligence',
    'marketingStrategy',
    'contentStrategy',
  ],

  content_calendar_weekly_batch: [
    'brandFoundation',
    'brandMessaging',
    'customerIntelligence',
    'marketingStrategy',
    'contentStrategy',
  ],
  content_studio_generate_asset: [
    'brandFoundation',
    'brandMessaging',
    'customerIntelligence',
    'marketingStrategy',
    'contentStrategy',
  ],
  content_studio_refine_asset: [
    'brandFoundation',
    'brandMessaging',
    'customerIntelligence',
    'marketingStrategy',
    'contentStrategy',
  ],
});

export function getAllowedUpstreamModulesForPrompt(
  promptId: string,
): ReadonlySet<StrategyModuleKey> {
  const allowed = PROMPT_UPSTREAM_MODULE_DEPENDENCIES[promptId] ?? [];
  return new Set<StrategyModuleKey>(allowed);
}

export function buildApprovedContextPayload(
  verifiedContext: VerifiedBrandContext,
  definition?: PromptDefinition,
): Record<string, unknown> {
  if (!definition) {
    return {
      brandId: verifiedContext.brandId,
      brandName: verifiedContext.brandName,
      groundingPolicy:
        'Use only suppliedFacts and approvedStrategyModules from this exact brand workspace. Do not invent facts for missingBrandFields.',
      suppliedFacts: verifiedContext.suppliedFacts,
      missingBrandFields: verifiedContext.missingBrandFields,
      approvedStrategyModules: verifiedContext.approvedStrategyModules,
    };
  }

  const embeddedVars = extractTemplateVariableNames(definition.userPromptTemplate);
  const promptId = definition.promptId;
  const excludedFacts = MARKETING_STRATEGY_SUPPLEMENTAL_FACT_EXCLUSIONS[promptId];
  const allowedUpstreamModules = getAllowedUpstreamModulesForPrompt(promptId);

  // Only include facts and allowed upstream modules not already interpolated into
  // userPromptTemplate to prevent duplicating payloads or leaking downstream modules.
  const supplementalFacts: Record<string, string> = {};
  for (const [key, value] of Object.entries(verifiedContext.suppliedFacts)) {
    if (embeddedVars.has(key)) continue;
    if (excludedFacts?.has(key)) continue;
    supplementalFacts[key] = value;
  }

  const supplementalModules: Record<string, unknown> = {};
  for (const moduleKey of CANONICAL_STRATEGY_MODULE_ORDER) {
    if (!allowedUpstreamModules.has(moduleKey)) continue;
    const mod = verifiedContext.approvedStrategyModules[moduleKey];
    if (!mod) continue;

    const templateVars = MODULE_TEMPLATE_VARIABLES[moduleKey] ?? [];
    const alreadyEmbedded = templateVars.some((varName) => embeddedVars.has(varName));
    if (alreadyEmbedded) continue;

    if (
      promptId === 'marketing_strategy_goals_objectives' ||
      promptId === 'marketing_strategy_channels_tactics'
    ) {
      if (moduleKey === 'brandFoundation') {
        const projected = projectCompactBrandFoundation(mod.content);
        if (Object.keys(projected).length > 0) supplementalModules[moduleKey] = projected;
      } else if (moduleKey === 'brandMessaging') {
        const projected = projectCompactBrandMessaging(mod.content);
        if (Object.keys(projected).length > 0) supplementalModules[moduleKey] = projected;
      } else if (
        promptId === 'marketing_strategy_goals_objectives' &&
        moduleKey === 'marketingStrategy'
      ) {
        const projected = projectExistingApprovedStrategyTitles(verifiedContext);
        if (Object.keys(projected).length > 0) supplementalModules[moduleKey] = projected;
      }
    } else if (promptId === 'marketing_strategy_kpis') {
      if (moduleKey === 'brandFoundation') {
        const projected = projectCompactBrandFoundation(mod.content);
        if (Object.keys(projected).length > 0) supplementalModules[moduleKey] = projected;
      } else if (moduleKey === 'brandMessaging') {
        const projected = projectCompactBrandMessaging(mod.content, { valuePropOnly: true });
        if (Object.keys(projected).length > 0) supplementalModules[moduleKey] = projected;
      } else if (moduleKey === 'customerIntelligence') {
        const projected = projectCompactCustomerMeasurementCues(verifiedContext);
        if (Object.keys(projected).length > 0) supplementalModules[moduleKey] = projected;
      }
    } else if (promptId === 'marketing_strategy_roadmap') {
      if (moduleKey === 'brandFoundation') {
        const projected = projectCompactBrandFoundation(mod.content);
        if (Object.keys(projected).length > 0) supplementalModules[moduleKey] = projected;
      } else if (moduleKey === 'brandMessaging') {
        const projected = projectCompactBrandMessaging(mod.content, { valuePropOnly: true });
        if (Object.keys(projected).length > 0) supplementalModules[moduleKey] = projected;
      }
    } else if (isContentStrategyPromptId(promptId)) {
      const projected = projectContentStrategySupplementalModule(
        promptId,
        moduleKey,
        mod.content,
      );
      if (projected) {
        supplementalModules[moduleKey] = projected;
      }
    } else if (isContentCalendarPromptId(promptId)) {
      const projected = projectCalendarSupplementalModule(moduleKey, mod.content);
      if (projected) {
        supplementalModules[moduleKey] = projected;
      }
    } else if (isContentStudioPromptId(promptId)) {
      const projected = projectStudioSupplementalModule(moduleKey, mod.content);
      if (projected) {
        supplementalModules[moduleKey] = projected;
      }
    }
    // Fail-closed: earlier-stage prompts (brandFoundation, brandMessaging,
    // customerIntelligence) and unknown prompts receive zero unprojected modules.
  }

  const payload: Record<string, unknown> = {
    brandId: verifiedContext.brandId,
    brandName: verifiedContext.brandName,
    groundingPolicy:
      'Use only verified brand facts and approved upstream strategy from this exact brand workspace. Do not invent facts for missingBrandFields.',
    missingBrandFields: verifiedContext.missingBrandFields,
  };

  if (Object.keys(supplementalFacts).length > 0) {
    payload.supplementalFacts = supplementalFacts;
  }
  if (Object.keys(supplementalModules).length > 0) {
    payload.supplementalApprovedModules = supplementalModules;
  }

  return payload;
}

export function compilePromptTemplate(
  definition: PromptDefinition,
  verifiedContext: VerifiedBrandContext,
  extraVariables?: Record<string, unknown>,
): CompiledPromptPayload {
  if (definition.status !== 'active') {
    throw new PromptCompilationError(
      `Prompt "${definition.promptId}@${definition.version}" has status "${definition.status}" and cannot be compiled for execution.`,
    );
  }

  const variableMap = buildPromptVariableMap(verifiedContext, extraVariables);
  const validation = validateRequiredVariables(definition, variableMap);
  if (!validation.valid) {
    throw new PromptCompilationError(
      `Missing required variables for "${definition.promptId}": ${validation.missingVariables.join(', ')}.`,
    );
  }

  const outputFormatInstruction =
    definition.expectedOutputStructure.format === 'json'
      ? `Output Format Requirement: Respond with valid JSON only (schema: ${definition.expectedOutputStructure.schemaName}). Required fields: ${definition.expectedOutputStructure.fields
          .filter((f) => f.required)
          .map((f) => `${f.key} (${f.type})`)
          .join(', ')}.`
      : '';

  const compiledSystemInstructions = [
    definition.systemInstructions.trim(),
    outputFormatInstruction,
  ]
    .filter(Boolean)
    .join('\n');

  const customerOptimizedVariables =
    isCustomerIntelligencePromptId(definition.promptId) ||
    definition.promptId === 'brand_messaging_framework'
      ? optimizeCustomerIntelligencePromptVariables(
          definition,
          verifiedContext,
          compiledSystemInstructions,
          validation.resolvedVariables,
        )
      : validation.resolvedVariables;
  const marketingOptimizedVariables = optimizeMarketingStrategyPromptVariables(
    definition,
    verifiedContext,
    compiledSystemInstructions,
    customerOptimizedVariables,
  );
  const contentOptimizedVariables = isContentStrategyPromptId(definition.promptId)
    ? optimizeContentStrategyPromptVariables(
        definition,
        verifiedContext,
        compiledSystemInstructions,
        marketingOptimizedVariables,
      )
    : marketingOptimizedVariables;
  const calendarOptimizedVariables = isContentCalendarPromptId(definition.promptId)
    ? optimizeContentCalendarPromptVariables(
        definition,
        verifiedContext,
        compiledSystemInstructions,
        contentOptimizedVariables,
      )
    : contentOptimizedVariables;

  let preStudioVariables = calendarOptimizedVariables;
  let maxOutputTokens: number | undefined;

  if (isContentStudioPromptId(definition.promptId)) {
    let parsedStudioOptions: Record<string, unknown> = {};
    try {
      const rawOptions = calendarOptimizedVariables.studioGenerationOptions;
      if (typeof rawOptions === 'string' && rawOptions.trim().startsWith('{')) {
        const parsed: unknown = JSON.parse(rawOptions);
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          parsedStudioOptions = parsed as Record<string, unknown>;
        }
      }
    } catch {
      parsedStudioOptions = {};
    }

    const formatCategory =
      typeof parsedStudioOptions.formatCategory === 'string'
        ? parsedStudioOptions.formatCategory
        : undefined;
    const contentLength =
      typeof parsedStudioOptions.contentLength === 'string'
        ? parsedStudioOptions.contentLength
        : undefined;
    const basePlatform =
      typeof parsedStudioOptions.platform === 'string'
        ? parsedStudioOptions.platform
        : undefined;

    if (definition.promptId === 'content_studio_refine_asset') {
      const refinementAction =
        typeof calendarOptimizedVariables.refinementAction === 'string'
          ? calendarOptimizedVariables.refinementAction
          : undefined;
      const targetPlatformVar =
        typeof calendarOptimizedVariables.targetPlatform === 'string' &&
        calendarOptimizedVariables.targetPlatform !== 'Not provided'
          ? calendarOptimizedVariables.targetPlatform
          : undefined;
      const effectivePlatform =
        refinementAction === 'adapt_platform' && targetPlatformVar
          ? targetPlatformVar
          : basePlatform;
      const effectiveFormatCategory =
        refinementAction === 'adapt_platform' ? 'platform_adaptation' : formatCategory;

      preStudioVariables = {
        ...calendarOptimizedVariables,
        studioLengthSpec: buildStudioRefineLengthInstruction({
          formatCategory: effectiveFormatCategory,
          contentLength,
          platform: effectivePlatform,
          refinementAction,
        }),
      };
      maxOutputTokens = resolveStudioMaxOutputTokens({
        formatCategory: effectiveFormatCategory,
        contentLength,
        platform: effectivePlatform,
        refinementAction,
      });
    } else {
      preStudioVariables = {
        ...calendarOptimizedVariables,
        studioLengthSpec: buildStudioLengthPromptInstruction({
          formatCategory,
          contentLength,
          platform: basePlatform,
        }),
      };
      maxOutputTokens = resolveStudioMaxOutputTokens({
        formatCategory,
        contentLength,
        platform: basePlatform,
      });
    }
  }

  const finalResolvedVariables = isContentStudioPromptId(definition.promptId)
    ? optimizeContentStudioPromptVariables(
        definition,
        verifiedContext,
        compiledSystemInstructions,
        preStudioVariables,
      )
    : preStudioVariables;

  const { compiledUserPrompt, combinedPromptText } = renderPromptWithVariables(
    definition,
    compiledSystemInstructions,
    finalResolvedVariables,
  );

  if (combinedPromptText.length > ENGINE_MAX_PROMPT_LENGTH) {
    throw new PromptCompilationError(
      `Compiled prompt exceeds the ${ENGINE_MAX_PROMPT_LENGTH}-character server limit (${combinedPromptText.length} characters) even after context optimization. Shorten unusually long brand profile or business constraint entries and try again.`,
    );
  }

  const contextPayload = buildApprovedContextPayload(verifiedContext, definition);
  const serializedContext = JSON.stringify(contextPayload);
  if (serializedContext.length > ENGINE_MAX_CONTEXT_LENGTH) {
    throw new PromptCompilationError(
      `Verified brand context exceeds the ${ENGINE_MAX_CONTEXT_LENGTH}-character server limit.`,
    );
  }

  return {
    promptId: definition.promptId,
    promptVersion: definition.version,
    targetModule: definition.targetModule,
    sourceClassification: definition.sourceClassification,
    brandId: verifiedContext.brandId,
    model: definition.modelConfig.model,
    compiledSystemInstructions,
    compiledUserPrompt,
    combinedPromptText,
    contextPayload,
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
  };
}

function stripJsonCodeFence(rawText: string): string {
  const trimmed = rawText.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch && typeof fenceMatch[1] === 'string') {
    return fenceMatch[1].trim();
  }
  return trimmed;
}

export function parseStructuredJsonResponse(rawText: string): {
  data?: Record<string, unknown>;
  error?: string;
} {
  const cleaned = stripJsonCodeFence(rawText);
  if (!cleaned) {
    return { error: 'AI returned an empty structured response.' };
  }

  try {
    const parsed: unknown = JSON.parse(cleaned);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { error: 'AI response must be a JSON object matching the expected output structure.' };
    }
    return { data: parsed as Record<string, unknown> };
  } catch {
    return { error: 'AI returned malformed JSON that could not be parsed safely.' };
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateField(
  record: Record<string, unknown>,
  field: PromptFieldSchema,
): string | null {
  const value = record[field.key];
  if (value === undefined || value === null) {
    return field.required ? `Missing required output field "${field.key}".` : null;
  }

  switch (field.type) {
    case 'string':
      if (typeof value !== 'string' || (field.required && !value.trim())) {
        return `Field "${field.key}" must be a non-empty string.`;
      }
      return null;
    case 'string_array':
      if (
        !Array.isArray(value) ||
        value.some((item) => typeof item !== 'string' || !item.trim())
      ) {
        return `Field "${field.key}" must be an array of non-empty strings.`;
      }
      if (typeof field.minItems === 'number' && value.length < field.minItems) {
        return `Field "${field.key}" must include at least ${field.minItems} item(s).`;
      }
      return null;
    case 'object':
      if (!isPlainObject(value)) {
        return `Field "${field.key}" must be a JSON object.`;
      }
      return null;
    case 'object_array':
      if (!Array.isArray(value) || value.some((item) => !isPlainObject(item))) {
        return `Field "${field.key}" must be an array of JSON objects.`;
      }
      if (typeof field.minItems === 'number' && value.length < field.minItems) {
        return `Field "${field.key}" must include at least ${field.minItems} item(s).`;
      }
      return null;
    case 'boolean':
      if (typeof value !== 'boolean') {
        return `Field "${field.key}" must be a boolean.`;
      }
      return null;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return `Field "${field.key}" must be a finite number.`;
      }
      return null;
    default:
      return null;
  }
}

export function validateStructuredOutput(
  rawText: string,
  structure: PromptOutputStructure,
): {
  valid: boolean;
  data?: Record<string, unknown>;
  errors: string[];
  safeError?: string;
} {
  if (structure.format === 'text') {
    const trimmed = rawText.trim();
    if (!trimmed) {
      return {
        valid: false,
        errors: ['AI returned an empty text response.'],
        safeError: 'AI returned an empty response.',
      };
    }
    return {
      valid: true,
      data: { text: trimmed },
      errors: [],
    };
  }

  const parsed = parseStructuredJsonResponse(rawText);
  if (parsed.error || !parsed.data) {
    const msg = parsed.error ?? 'Malformed structured JSON response.';
    return {
      valid: false,
      errors: [msg],
      safeError: msg,
    };
  }

  const errors: string[] = [];
  for (const field of structure.fields) {
    const err = validateField(parsed.data, field);
    if (err) {
      errors.push(err);
    }
  }

  if (structure.requireGroundedFactSeparation) {
    const hasFacts = Array.isArray(parsed.data.suppliedFactsUsed);
    const hasSuggestions = isPlainObject(parsed.data.aiSuggestions);
    if (!hasFacts || !hasSuggestions) {
      errors.push(
        'Structured output must separate suppliedFactsUsed (array) from aiSuggestions (object).',
      );
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      safeError: `Generated output failed ${structure.schemaName} validation: ${errors[0]}`,
    };
  }

  return {
    valid: true,
    data: parsed.data,
    errors: [],
  };
}

export interface ExecutePromptInput {
  promptId: string;
  version?: string;
  brandId: string;
  brand: Brand | null | undefined;
  expectedOwnerUserId?: string;
  strategyModules?: readonly BrandStrategyModule[];
  variables?: Record<string, unknown>;
  registry?: PromptRegistry;
  executeAi: AiExecutor;
}

export async function executePrompt(
  input: ExecutePromptInput,
): Promise<PromptExecutionResult> {
  const registry = input.registry ?? DEFAULT_PROMPT_REGISTRY;
  const definition = resolveExecutablePrompt(input.promptId, input.version, registry);

  const verifiedContext = buildVerifiedBrandContext({
    expectedBrandId: input.brandId,
    expectedOwnerUserId: input.expectedOwnerUserId,
    brand: input.brand,
    strategyModules: input.strategyModules,
  });

  const variableMap = buildPromptVariableMap(verifiedContext, input.variables);
  const variableCheck = validateRequiredVariables(definition, variableMap);

  if (!variableCheck.valid) {
    return {
      status: 'missing_information',
      brandId: verifiedContext.brandId,
      promptId: definition.promptId,
      promptVersion: definition.version,
      targetModule: definition.targetModule,
      missingVariables: variableCheck.missingVariables,
      message: `Cannot run "${definition.name}" because required brand information is missing: ${variableCheck.missingVariables.join(', ')}.`,
      canSave: false,
    };
  }

  const compiled = compilePromptTemplate(definition, verifiedContext, input.variables);

  const aiResponse = await input.executeAi({
    prompt: compiled.combinedPromptText,
    context: compiled.contextPayload,
    model: compiled.model,
    responseMimeType:
      definition.expectedOutputStructure.format === 'json'
        ? 'application/json'
        : undefined,
    responseSchema:
      definition.expectedOutputStructure.format === 'json'
        ? definition.expectedOutputStructure.geminiResponseSchema
        : undefined,
    ...(compiled.maxOutputTokens !== undefined
      ? { maxOutputTokens: compiled.maxOutputTokens }
      : {}),
  });

  const outputCheck = validateStructuredOutput(
    aiResponse.text,
    definition.expectedOutputStructure,
  );

  if (!outputCheck.valid || !outputCheck.data) {
    return {
      status: 'validation_error',
      brandId: verifiedContext.brandId,
      promptId: definition.promptId,
      promptVersion: definition.version,
      targetModule: definition.targetModule,
      model: aiResponse.model,
      generatedAt: aiResponse.generatedAt,
      error: outputCheck.safeError ?? 'AI output failed structured validation.',
      errors: outputCheck.errors,
      canSave: false,
    };
  }

  const metadata = {
    promptId: definition.promptId,
    promptVersion: definition.version,
    targetModule: definition.targetModule,
    sourceClassification: definition.sourceClassification,
    brandId: verifiedContext.brandId,
    model: aiResponse.model,
    generatedAt: aiResponse.generatedAt,
  };

  return {
    status: 'success',
    brandId: verifiedContext.brandId,
    promptId: definition.promptId,
    promptVersion: definition.version,
    targetModule: definition.targetModule,
    sourceClassification: definition.sourceClassification,
    model: aiResponse.model,
    generatedAt: aiResponse.generatedAt,
    rawText: aiResponse.text,
    output: outputCheck.data,
    metadata,
    canSave: true,
  };
}

export function buildStrategyModuleUpsertInput(
  result: PromptExecutionResult,
  status: ModuleStatus = 'in_progress',
): UpsertBrandModuleInput {
  if (result.status !== 'success' || !result.canSave) {
    throw new PromptCompilationError(
      'Cannot save strategy module from an invalid or incomplete prompt execution result.',
    );
  }

  const successResult = result as PromptExecutionSuccess;
  return {
    status,
    content: successResult.output,
    promptId: successResult.metadata.promptId,
    promptVersion: successResult.metadata.promptVersion,
    model: successResult.metadata.model,
    generatedAt: successResult.metadata.generatedAt,
  };
}
