import type { PromptDefinition, VerifiedBrandContext } from './types.ts';
import {
  cleanValueForCompactPrompt,
  compactApprovedList,
  extractVerifiedCustomerLists,
  measureCompiledPromptLength,
  trimSentenceBounded,
} from './marketingContextBudget.ts';

export const CUSTOMER_INTELLIGENCE_PROMPT_TARGET_BUDGET = 9_500;

export const CUSTOMER_INTELLIGENCE_PROMPT_IDS = [
  'customer_personas_synthesis',
  'customer_audience_interests',
] as const;

export type CustomerIntelligencePromptId =
  (typeof CUSTOMER_INTELLIGENCE_PROMPT_IDS)[number];

export function isCustomerIntelligencePromptId(
  promptId: string,
): promptId is CustomerIntelligencePromptId {
  return (CUSTOMER_INTELLIGENCE_PROMPT_IDS as readonly string[]).includes(promptId);
}

type CompactionTier = 'full' | 'lean' | 'minimal' | 'ultra';
type UltraSubTier = 'ultra_a' | 'ultra_b' | 'ultra_c' | 'ultra_d';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function boundStringList(
  value: unknown,
  maxItems: number,
  maxCharsPerItem: number,
): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    const raw = asTrimmedString(entry);
    if (!raw) continue;
    const bounded = trimSentenceBounded(raw, maxCharsPerItem);
    if (!bounded) continue;
    const key = bounded.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(bounded);
    if (out.length >= maxItems) break;
  }
  return out.length > 0 ? out : undefined;
}

function stripRedundantPersonaNotes(additionalNotes: string): string {
  if (!additionalNotes || additionalNotes === 'Not provided') return additionalNotes;
  const segments = additionalNotes
    .split(/\s*\|\s*/)
    .map((s) => s.trim())
    .filter((s) => s && !/^Existing approved personas:/i.test(s));
  return segments.length > 0 ? segments.join(' | ') : 'Not provided';
}

function trimOptionalProfileVars(
  vars: Record<string, string>,
  keys: readonly string[],
  maxChars: number,
): void {
  for (const key of keys) {
    const val = vars[key];
    if (!val || val === 'Not provided') continue;
    if (val.length > maxChars) {
      vars[key] = trimSentenceBounded(val, maxChars);
    }
  }
}

function extractCoreValueNames(rawCoreValues: unknown, tier: CompactionTier): unknown {
  if (!Array.isArray(rawCoreValues)) return undefined;
  if (tier === 'full') {
    const items = compactApprovedList(rawCoreValues, {
      fields: ['name', 'behaviors', 'whyItMatters'],
    });
    return items.length > 0
      ? items.slice(0, 5).map((item) => ({
          ...(item.name ? { name: trimSentenceBounded(String(item.name), 80) } : {}),
          ...(item.behaviors
            ? { behaviors: trimSentenceBounded(String(item.behaviors), 140) }
            : {}),
          ...(item.whyItMatters
            ? { whyItMatters: trimSentenceBounded(String(item.whyItMatters), 120) }
            : {}),
        }))
      : undefined;
  }
  if (tier === 'lean') {
    const items = compactApprovedList(rawCoreValues, {
      fields: ['name', 'behaviors'],
    });
    return items.length > 0
      ? items.slice(0, 4).map((item) => ({
          ...(item.name ? { name: trimSentenceBounded(String(item.name), 60) } : {}),
          ...(item.behaviors
            ? { behaviors: trimSentenceBounded(String(item.behaviors), 80) }
            : {}),
        }))
      : undefined;
  }
  const names = rawCoreValues
    .map((entry) => {
      if (typeof entry === 'string') return asTrimmedString(entry);
      if (isRecord(entry)) return asTrimmedString(entry.name);
      return '';
    })
    .filter(Boolean)
    .slice(0, tier === 'minimal' ? 4 : 2)
    .map((n) => trimSentenceBounded(n, 50));
  return names.length > 0 ? names : undefined;
}

export function compactBrandFoundationForPrompt(
  content: Record<string, unknown>,
  tier: CompactionTier,
): Record<string, unknown> {
  const summary = isRecord(content.approvedSummary) ? content.approvedSummary : null;
  const purposeObj = isRecord(content.purpose) ? content.purpose : null;
  const missionObj = isRecord(content.mission) ? content.mission : null;
  const visionObj = isRecord(content.vision) ? content.vision : null;
  const positioningObj = isRecord(content.positioning) ? content.positioning : null;
  const coreValuesObj = isRecord(content.coreValues) ? content.coreValues : null;

  const purpose = asTrimmedString(
    summary?.purposeStatement ??
      summary?.purpose ??
      purposeObj?.statement ??
      content.purposeStatement ??
      (typeof content.purpose === 'string' ? content.purpose : ''),
  );
  const mission = asTrimmedString(
    summary?.missionStatement ??
      summary?.mission ??
      missionObj?.statement ??
      content.missionStatement ??
      (typeof content.mission === 'string' ? content.mission : ''),
  );
  const vision = asTrimmedString(
    summary?.visionStatement ??
      summary?.vision ??
      visionObj?.statement ??
      content.visionStatement ??
      (typeof content.vision === 'string' ? content.vision : ''),
  );
  const positioning = asTrimmedString(
    summary?.positioningStatement ??
      summary?.positioning ??
      positioningObj?.statement ??
      content.positioningStatement ??
      (typeof content.positioning === 'string' ? content.positioning : ''),
  );
  const rawDiff =
    summary?.differentiationAttributes ??
    positioningObj?.differentiationAttributes ??
    content.differentiationAttributes;
  const rawValues =
    summary?.coreValues ??
    coreValuesObj?.values ??
    coreValuesObj?.attributes ??
    content.coreValues;

  const projected: Record<string, unknown> = {};

  if (tier === 'full') {
    if (purpose) projected.purpose = trimSentenceBounded(purpose, 280);
    if (mission) projected.mission = trimSentenceBounded(mission, 280);
    if (vision) projected.vision = trimSentenceBounded(vision, 260);
    if (positioning) projected.positioning = trimSentenceBounded(positioning, 320);
    const diff = boundStringList(rawDiff, 5, 110);
    if (diff) projected.differentiationAttributes = diff;
    const values = extractCoreValueNames(rawValues, 'full');
    if (values) projected.coreValues = values;
  } else if (tier === 'lean') {
    if (purpose) projected.purpose = trimSentenceBounded(purpose, 180);
    if (mission) projected.mission = trimSentenceBounded(mission, 180);
    if (vision) projected.vision = trimSentenceBounded(vision, 150);
    if (positioning) projected.positioning = trimSentenceBounded(positioning, 220);
    const diff = boundStringList(rawDiff, 4, 85);
    if (diff) projected.differentiationAttributes = diff;
    const values = extractCoreValueNames(rawValues, 'lean');
    if (values) projected.coreValues = values;
  } else if (tier === 'minimal') {
    if (positioning) projected.positioning = trimSentenceBounded(positioning, 170);
    if (mission) projected.mission = trimSentenceBounded(mission, 130);
    const diff = boundStringList(rawDiff, 3, 70);
    if (diff) projected.differentiationAttributes = diff;
    const values = extractCoreValueNames(rawValues, 'minimal');
    if (values) projected.coreValues = values;
  } else {
    if (positioning) projected.positioning = trimSentenceBounded(positioning, 135);
    else if (mission) projected.mission = trimSentenceBounded(mission, 135);
    const diff = boundStringList(rawDiff, 2, 60);
    if (diff) projected.differentiationAttributes = diff;
  }

  if (Object.keys(projected).length === 0) {
    const cleaned = cleanValueForCompactPrompt(content, tier === 'full' ? 5 : 3);
    if (isRecord(cleaned)) return cleaned;
  }

  return projected;
}

export function compactBrandMessagingForPrompt(
  content: Record<string, unknown>,
  tier: CompactionTier,
): Record<string, unknown> {
  const summary = isRecord(content.approvedSummary) ? content.approvedSummary : null;
  const cvpObj = isRecord(content.coreValueProposition) ? content.coreValueProposition : null;

  const coreValueProposition = asTrimmedString(
    summary?.coreValueProposition ??
      cvpObj?.statement ??
      (typeof content.coreValueProposition === 'string'
        ? content.coreValueProposition
        : ''),
  );
  const brandPromise = asTrimmedString(summary?.brandPromise ?? content.brandPromise);

  const pillarsSource = Array.isArray(summary?.messagingPillars)
    ? summary.messagingPillars
    : isRecord(content.messagingPillars) && Array.isArray(content.messagingPillars.pillars)
      ? content.messagingPillars.pillars
      : Array.isArray(content.messagingPillars)
        ? content.messagingPillars
        : [];
  const voiceSource = isRecord(summary?.voiceAndTone)
    ? summary.voiceAndTone
    : isRecord(content.voiceAndTone)
      ? content.voiceAndTone
      : null;
  const anglesSource = Array.isArray(summary?.audienceAngles)
    ? summary.audienceAngles
    : isRecord(content.audienceAngles) && Array.isArray(content.audienceAngles.angles)
      ? content.audienceAngles.angles
      : Array.isArray(content.audienceAngles)
        ? content.audienceAngles
        : [];

  const projected: Record<string, unknown> = {};

  if (tier === 'full') {
    if (coreValueProposition) {
      projected.coreValueProposition = trimSentenceBounded(coreValueProposition, 300);
    }
    if (brandPromise) projected.brandPromise = trimSentenceBounded(brandPromise, 220);

    const pillars = compactApprovedList(pillarsSource, { fields: ['title', 'summary'] })
      .slice(0, 5)
      .map((p) => ({
        ...(p.title ? { title: trimSentenceBounded(String(p.title), 80) } : {}),
        ...(p.summary ? { summary: trimSentenceBounded(String(p.summary), 160) } : {}),
      }));
    if (pillars.length > 0) projected.messagingPillars = pillars;

    if (voiceSource) {
      const attributes = boundStringList(voiceSource.attributes, 6, 50);
      const guardrails = boundStringList(voiceSource.guardrails, 4, 100);
      if (attributes || guardrails) {
        projected.voiceAndTone = {
          ...(attributes ? { attributes } : {}),
          ...(guardrails ? { guardrails } : {}),
        };
      }
    }

    const angles = compactApprovedList(anglesSource, { fields: ['audience', 'message'] })
      .slice(0, 4)
      .map((a) => ({
        ...(a.audience ? { audience: trimSentenceBounded(String(a.audience), 80) } : {}),
        ...(a.message ? { message: trimSentenceBounded(String(a.message), 150) } : {}),
      }));
    if (angles.length > 0) projected.audienceAngles = angles;
  } else if (tier === 'lean') {
    if (coreValueProposition) {
      projected.coreValueProposition = trimSentenceBounded(coreValueProposition, 210);
    }
    if (brandPromise) projected.brandPromise = trimSentenceBounded(brandPromise, 140);

    const pillars = compactApprovedList(pillarsSource, { fields: ['title', 'summary'] })
      .slice(0, 4)
      .map((p) => ({
        ...(p.title ? { title: trimSentenceBounded(String(p.title), 65) } : {}),
        ...(p.summary ? { summary: trimSentenceBounded(String(p.summary), 100) } : {}),
      }));
    if (pillars.length > 0) projected.messagingPillars = pillars;

    if (voiceSource) {
      const attributes = boundStringList(voiceSource.attributes, 5, 40);
      const guardrails = boundStringList(voiceSource.guardrails, 3, 75);
      if (attributes || guardrails) {
        projected.voiceAndTone = {
          ...(attributes ? { attributes } : {}),
          ...(guardrails ? { guardrails } : {}),
        };
      }
    }

    const angles = compactApprovedList(anglesSource, { fields: ['audience', 'message'] })
      .slice(0, 3)
      .map((a) => ({
        ...(a.audience ? { audience: trimSentenceBounded(String(a.audience), 65) } : {}),
        ...(a.message ? { message: trimSentenceBounded(String(a.message), 100) } : {}),
      }));
    if (angles.length > 0) projected.audienceAngles = angles;
  } else if (tier === 'minimal') {
    if (coreValueProposition) {
      projected.coreValueProposition = trimSentenceBounded(coreValueProposition, 155);
    }
    const pillars = compactApprovedList(pillarsSource, { fields: ['title', 'summary'] })
      .slice(0, 3)
      .map((p) => ({
        ...(p.title ? { title: trimSentenceBounded(String(p.title), 55) } : {}),
        ...(p.summary ? { summary: trimSentenceBounded(String(p.summary), 65) } : {}),
      }));
    if (pillars.length > 0) projected.messagingPillars = pillars;

    if (voiceSource) {
      const attributes = boundStringList(voiceSource.attributes, 4, 35);
      if (attributes) projected.voiceAttributes = attributes;
    }

    const angles = compactApprovedList(anglesSource, { fields: ['audience', 'message'] })
      .slice(0, 2)
      .map((a) => ({
        ...(a.audience ? { audience: trimSentenceBounded(String(a.audience), 55) } : {}),
        ...(a.message ? { message: trimSentenceBounded(String(a.message), 70) } : {}),
      }));
    if (angles.length > 0) projected.audienceAngles = angles;
  } else {
    if (coreValueProposition) {
      projected.coreValueProposition = trimSentenceBounded(coreValueProposition, 125);
    }
    const pillarTitles = compactApprovedList(pillarsSource, { fields: ['title'] })
      .slice(0, 3)
      .map((p) => trimSentenceBounded(String(p.title ?? ''), 45))
      .filter(Boolean);
    if (pillarTitles.length > 0) projected.pillarTitles = pillarTitles;
    if (voiceSource) {
      const attributes = boundStringList(voiceSource.attributes, 3, 30);
      if (attributes) projected.voiceAttributes = attributes;
    }
  }

  if (Object.keys(projected).length === 0) {
    const cleaned = cleanValueForCompactPrompt(content, tier === 'full' ? 5 : 3);
    if (isRecord(cleaned)) return cleaned;
  }

  return projected;
}

function compactDemographics(rawDemo: unknown, maxFieldChars: number): Record<string, string> | undefined {
  if (!isRecord(rawDemo)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawDemo)) {
    const str = asTrimmedString(v);
    if (!str) continue;
    out[k] = trimSentenceBounded(str, maxFieldChars);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Deterministic persona projection across tiers 1..4.
 * Preserves EVERY approved persona record and never drops approved personas
 * when 6+ personas exist.
 */
export function compactPersonasForAudienceInterests(
  rawPersonas: readonly unknown[],
  mode: 'full' | 'lean' | 'minimal' | UltraSubTier,
): Record<string, unknown>[] {
  const approvedRaw = rawPersonas.filter(
    (item): item is Record<string, unknown> => isRecord(item) && item.approved !== false,
  );

  const out: Record<string, unknown>[] = [];

  for (const p of approvedRaw) {
    const name = asTrimmedString(p.name);
    const roleOrSegment = asTrimmedString(p.roleOrSegment);
    const summary = asTrimmedString(p.summary);
    const demographics =
      p.demographicsRelevant === false ? undefined : p.demographics;

    const record: Record<string, unknown> = {};

    if (mode === 'full') {
      if (name) record.name = trimSentenceBounded(name, 120);
      if (roleOrSegment) record.roleOrSegment = trimSentenceBounded(roleOrSegment, 120);
      if (summary) record.summary = trimSentenceBounded(summary, 240);
      const goals = boundStringList(p.goals, 4, 120);
      const painPoints = boundStringList(p.painPoints, 4, 120);
      const motivations = boundStringList(p.motivations, 3, 110);
      const objections = boundStringList(p.objections, 3, 110);
      const purchasingTriggers = boundStringList(p.purchasingTriggers, 3, 110);
      const decisionFactors = boundStringList(p.decisionFactors, 3, 110);
      const informationSources = boundStringList(p.informationSources, 3, 95);
      const communicationPreferences = boundStringList(p.communicationPreferences, 3, 95);
      const demo = compactDemographics(demographics, 80);

      if (goals) record.goals = goals;
      if (painPoints) record.painPoints = painPoints;
      if (motivations) record.motivations = motivations;
      if (objections) record.objections = objections;
      if (purchasingTriggers) record.purchasingTriggers = purchasingTriggers;
      if (decisionFactors) record.decisionFactors = decisionFactors;
      if (informationSources) record.informationSources = informationSources;
      if (communicationPreferences) record.communicationPreferences = communicationPreferences;
      if (demo) record.demographics = demo;
    } else if (mode === 'lean') {
      if (name) record.name = trimSentenceBounded(name, 95);
      if (roleOrSegment) record.roleOrSegment = trimSentenceBounded(roleOrSegment, 85);
      if (summary) record.summary = trimSentenceBounded(summary, 130);
      const painPoints = boundStringList(p.painPoints, 2, 100);
      const goals = boundStringList(p.goals, 2, 100);
      const motivations = boundStringList(p.motivations, 2, 90);
      const purchasingTriggers = boundStringList(p.purchasingTriggers, 2, 90);
      const decisionFactors = boundStringList(p.decisionFactors, 2, 90);
      const objections = boundStringList(p.objections, 2, 90);
      const informationSources = boundStringList(p.informationSources, 2, 70);
      const communicationPreferences = boundStringList(p.communicationPreferences, 2, 70);
      const demo = compactDemographics(demographics, 55);

      if (painPoints) record.painPoints = painPoints;
      if (goals) record.goals = goals;
      if (motivations) record.motivations = motivations;
      if (purchasingTriggers) record.purchasingTriggers = purchasingTriggers;
      if (decisionFactors) record.decisionFactors = decisionFactors;
      if (objections) record.objections = objections;
      if (informationSources) record.informationSources = informationSources;
      if (communicationPreferences) record.communicationPreferences = communicationPreferences;
      if (demo) record.demographics = demo;
    } else if (mode === 'minimal') {
      if (name) record.name = trimSentenceBounded(name, 85);
      if (roleOrSegment) record.roleOrSegment = trimSentenceBounded(roleOrSegment, 75);
      const painPoints = boundStringList(p.painPoints, 2, 85);
      const goals = boundStringList(p.goals, 2, 85);
      const motivations = boundStringList(p.motivations, 1, 75);
      const purchasingTriggers = boundStringList(p.purchasingTriggers, 1, 75);
      const objections = boundStringList(p.objections, 1, 75);
      const decisionFactors = boundStringList(p.decisionFactors, 1, 75);

      if (painPoints) record.painPoints = painPoints;
      if (goals) record.goals = goals;
      if (motivations) record.motivations = motivations;
      if (purchasingTriggers) record.purchasingTriggers = purchasingTriggers;
      if (objections) record.objections = objections;
      if (decisionFactors) record.decisionFactors = decisionFactors;
    } else if (mode === 'ultra_a') {
      if (name) record.name = trimSentenceBounded(name, 75);
      if (roleOrSegment) record.roleOrSegment = trimSentenceBounded(roleOrSegment, 65);
      const painPoints = boundStringList(p.painPoints, 1, 75);
      const goals = boundStringList(p.goals, 1, 75);
      const purchasingTriggers = boundStringList(p.purchasingTriggers, 1, 70);
      const objections = boundStringList(p.objections, 1, 70);

      if (painPoints) record.painPoints = painPoints;
      if (goals) record.goals = goals;
      if (purchasingTriggers) record.purchasingTriggers = purchasingTriggers;
      if (objections) record.objections = objections;
    } else if (mode === 'ultra_b') {
      if (name) record.name = trimSentenceBounded(name, 65);
      if (roleOrSegment) record.roleOrSegment = trimSentenceBounded(roleOrSegment, 55);
      const pain = boundStringList(p.painPoints, 1, 65);
      const goal = boundStringList(p.goals, 1, 65);
      const trigger = boundStringList(p.purchasingTriggers, 1, 60);
      if (pain) record.primaryPainPoint = pain[0];
      if (goal) record.primaryGoal = goal[0];
      if (trigger) record.primaryTrigger = trigger[0];
    } else if (mode === 'ultra_c') {
      if (name) record.name = trimSentenceBounded(name, 55);
      if (roleOrSegment) record.roleOrSegment = trimSentenceBounded(roleOrSegment, 45);
      const pain = boundStringList(p.painPoints, 1, 50);
      const goal = boundStringList(p.goals, 1, 50);
      if (pain) record.primaryPainPoint = pain[0];
      if (goal) record.primaryGoal = goal[0];
    } else {
      // ultra_d — preserves every approved persona identity + primary strategic driver
      if (name) record.name = trimSentenceBounded(name, 45);
      if (roleOrSegment) record.roleOrSegment = trimSentenceBounded(roleOrSegment, 38);
      const pain = boundStringList(p.painPoints, 1, 42);
      const goal = boundStringList(p.goals, 1, 42);
      if (pain) record.pain = pain[0];
      else if (goal) record.goal = goal[0];
      else if (summary) record.summary = trimSentenceBounded(summary, 42);
    }

    if (Object.keys(record).length > 0) {
      out.push(record);
    }
  }

  return out;
}

export function optimizeAudienceInterestsVariables(
  definition: PromptDefinition,
  verifiedContext: VerifiedBrandContext,
  compiledSystemInstructions: string,
  resolvedVariables: Record<string, string>,
): Record<string, string> {
  const vars = { ...resolvedVariables };
  const { personas: rawPersonas } = extractVerifiedCustomerLists(verifiedContext);
  const foundationMod = verifiedContext.approvedStrategyModules.brandFoundation;
  const messagingMod = verifiedContext.approvedStrategyModules.brandMessaging;

  const currentLength = () =>
    measureCompiledPromptLength(definition, compiledSystemInstructions, vars);

  // If raw prompt already fits comfortably under target budget, preserve existing output unchanged.
  if (currentLength() <= CUSTOMER_INTELLIGENCE_PROMPT_TARGET_BUDGET) {
    return vars;
  }

  const applyFoundation = (tier: CompactionTier) => {
    if (!foundationMod?.content) return;
    const compacted = compactBrandFoundationForPrompt(foundationMod.content, tier);
    if (Object.keys(compacted).length > 0) {
      vars.approvedBrandFoundation = JSON.stringify(compacted);
    }
  };

  const applyMessaging = (tier: CompactionTier) => {
    if (!messagingMod?.content) return;
    const compacted = compactBrandMessagingForPrompt(messagingMod.content, tier);
    if (Object.keys(compacted).length > 0) {
      vars.approvedBrandMessaging = JSON.stringify(compacted);
    }
  };

  const applyPersonas = (mode: 'full' | 'lean' | 'minimal' | UltraSubTier) => {
    if (rawPersonas.length === 0) return;
    const compacted = compactPersonasForAudienceInterests(rawPersonas, mode);
    if (compacted.length > 0) {
      vars.approvedCustomerPersonas = JSON.stringify(compacted);
    }
  };

  // Tier 1 (Full): Clean structured compaction without dropping persona attributes
  applyFoundation('full');
  applyMessaging('full');
  applyPersonas('full');
  if (currentLength() <= CUSTOMER_INTELLIGENCE_PROMPT_TARGET_BUDGET) {
    return vars;
  }

  // Tier 2 (Lean): Strip duplicate persona summary in additionalNotes, bound optional prose & use lean projections
  if (vars.additionalNotes && rawPersonas.length > 0) {
    vars.additionalNotes = stripRedundantPersonaNotes(vars.additionalNotes);
  }
  trimOptionalProfileVars(
    vars,
    ['additionalNotes', 'marketingChallenges', 'businessGoals', 'competitors'],
    180,
  );
  applyFoundation('lean');
  applyMessaging('lean');
  applyPersonas('lean');
  if (currentLength() <= CUSTOMER_INTELLIGENCE_PROMPT_TARGET_BUDGET) {
    return vars;
  }

  // Tier 3 (Minimal): Keep EVERY approved persona identity + top strategic differentiators
  trimOptionalProfileVars(
    vars,
    ['additionalNotes', 'marketingChallenges', 'businessGoals', 'competitors', 'primaryLocation'],
    110,
  );
  applyFoundation('minimal');
  applyMessaging('minimal');
  applyPersonas('minimal');
  if (currentLength() <= CUSTOMER_INTELLIGENCE_PROMPT_TARGET_BUDGET) {
    return vars;
  }

  // Tier 4 (Ultra): Step down per-persona footprint cleanly while retaining EVERY approved persona
  trimOptionalProfileVars(
    vars,
    ['additionalNotes', 'marketingChallenges', 'businessGoals', 'competitors', 'primaryLocation'],
    75,
  );
  applyFoundation('ultra');
  applyMessaging('ultra');

  for (const ultraMode of ['ultra_a', 'ultra_b', 'ultra_c', 'ultra_d'] as const) {
    applyPersonas(ultraMode);
    if (currentLength() <= CUSTOMER_INTELLIGENCE_PROMPT_TARGET_BUDGET) {
      return vars;
    }
  }

  // Final conservative pass on unusually long required profile fields before ultra_d if still over budget
  trimOptionalProfileVars(vars, ['productsOrServices', 'targetMarket'], 200);
  if (currentLength() <= CUSTOMER_INTELLIGENCE_PROMPT_TARGET_BUDGET) {
    return vars;
  }
  applyPersonas('ultra_d');

  return vars;
}

export function optimizeCustomerPersonasOrMessagingVariables(
  definition: PromptDefinition,
  verifiedContext: VerifiedBrandContext,
  compiledSystemInstructions: string,
  resolvedVariables: Record<string, string>,
): Record<string, string> {
  const vars = { ...resolvedVariables };
  const foundationMod = verifiedContext.approvedStrategyModules.brandFoundation;
  const messagingMod = verifiedContext.approvedStrategyModules.brandMessaging;

  const currentLength = () =>
    measureCompiledPromptLength(definition, compiledSystemInstructions, vars);

  if (currentLength() <= CUSTOMER_INTELLIGENCE_PROMPT_TARGET_BUDGET) {
    return vars;
  }

  for (const tier of ['full', 'lean', 'minimal', 'ultra'] as const) {
    if (foundationMod?.content) {
      const compactedFoundation = compactBrandFoundationForPrompt(foundationMod.content, tier);
      if (Object.keys(compactedFoundation).length > 0) {
        vars.approvedBrandFoundation = JSON.stringify(compactedFoundation);
      }
    }
    if (messagingMod?.content && vars.approvedBrandMessaging && vars.approvedBrandMessaging !== 'Not provided') {
      const compactedMessaging = compactBrandMessagingForPrompt(messagingMod.content, tier);
      if (Object.keys(compactedMessaging).length > 0) {
        vars.approvedBrandMessaging = JSON.stringify(compactedMessaging);
      }
    }
    if (tier !== 'full') {
      const optionalCap = tier === 'lean' ? 220 : tier === 'minimal' ? 140 : 90;
      trimOptionalProfileVars(
        vars,
        ['additionalNotes', 'marketingChallenges', 'businessGoals', 'competitors'],
        optionalCap,
      );
    }
    if (currentLength() <= CUSTOMER_INTELLIGENCE_PROMPT_TARGET_BUDGET) {
      return vars;
    }
  }

  return vars;
}

export function optimizeCustomerIntelligencePromptVariables(
  definition: PromptDefinition,
  verifiedContext: VerifiedBrandContext,
  compiledSystemInstructions: string,
  resolvedVariables: Record<string, string>,
): Record<string, string> {
  if (definition.promptId === 'customer_audience_interests') {
    return optimizeAudienceInterestsVariables(
      definition,
      verifiedContext,
      compiledSystemInstructions,
      resolvedVariables,
    );
  }
  if (
    definition.promptId === 'customer_personas_synthesis' ||
    definition.promptId === 'brand_messaging_framework'
  ) {
    return optimizeCustomerPersonasOrMessagingVariables(
      definition,
      verifiedContext,
      compiledSystemInstructions,
      resolvedVariables,
    );
  }
  return resolvedVariables;
}
