import type {
  PromptDefinition,
  VerifiedBrandContext,
} from './types.ts';
import {
  extractVerifiedCustomerLists,
  extractVerifiedMarketingList,
  measureCompiledPromptLength,
  projectCompactBrandFoundation,
  projectCompactBrandMessaging,
  sortByStrategicPriority,
  trimSentenceBounded,
} from './marketingContextBudget.ts';
import {
  extractVerifiedContentList,
  projectCompactMessagingForGovernance,
} from './contentContextBudget.ts';

export const CONTENT_STUDIO_PROMPT_TARGET_BUDGET = 9_500;

export const CONTENT_STUDIO_PROMPT_IDS = [
  'content_studio_generate_asset',
  'content_studio_refine_asset',
] as const;

export type ContentStudioPromptId = (typeof CONTENT_STUDIO_PROMPT_IDS)[number];

const CONTENT_STUDIO_PROMPT_ID_SET = new Set<string>(CONTENT_STUDIO_PROMPT_IDS);

export function isContentStudioPromptId(promptId: string): promptId is ContentStudioPromptId {
  return CONTENT_STUDIO_PROMPT_ID_SET.has(promptId);
}

type CompactionTier = 'full' | 'lean' | 'minimal' | 'ultra';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function trimStringArray(
  value: unknown,
  maxItems: number,
  maxItemChars: number,
): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const cleaned = trimSentenceBounded(entry, maxItemChars);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out.length > 0 ? out : undefined;
}

function extractApprovedFoundationValues(
  content: Record<string, unknown>,
  maxItems: number,
  maxItemChars: number,
): string[] | undefined {
  const summary = isRecord(content.approvedSummary) ? content.approvedSummary : null;
  const rawSources: unknown[] = [];

  if (summary && Array.isArray(summary.coreValues)) {
    rawSources.push(...summary.coreValues);
  } else if (summary && isRecord(summary.coreValues) && Array.isArray(summary.coreValues.attributes)) {
    rawSources.push(...summary.coreValues.attributes);
  } else if (summary && isRecord(summary.coreValues) && Array.isArray(summary.coreValues.values)) {
    rawSources.push(...summary.coreValues.values);
  } else if (isRecord(content.coreValues) && content.coreValues.approved === true) {
    if (Array.isArray(content.coreValues.values)) {
      rawSources.push(...content.coreValues.values);
    } else if (Array.isArray(content.coreValues.attributes)) {
      rawSources.push(...content.coreValues.attributes);
    }
  } else if (Array.isArray(content.coreValues)) {
    rawSources.push(...content.coreValues);
  }

  const normalized = rawSources
    .map((entry) => {
      if (typeof entry === 'string') return entry;
      if (isRecord(entry)) {
        const name = asTrimmedString(entry.name || entry.value || entry.title);
        return name;
      }
      return '';
    })
    .filter(Boolean);

  return trimStringArray(normalized, maxItems, maxItemChars);
}

function extractApprovedFoundationStatement(
  content: Record<string, unknown>,
  key: 'mission' | 'purpose',
): string {
  const summary = isRecord(content.approvedSummary) ? content.approvedSummary : null;
  const summaryStmtKey = key === 'mission' ? 'missionStatement' : 'purposeStatement';

  if (summary) {
    const fromSummary =
      asTrimmedString(summary[summaryStmtKey]) ||
      asTrimmedString(summary[key]) ||
      (isRecord(summary[key]) ? asTrimmedString(summary[key].statement) : '');
    if (fromSummary) return fromSummary;
  }

  const section = content[key];
  if (isRecord(section)) {
    if (section.approved === false) return '';
    return asTrimmedString(section.statement);
  }

  return asTrimmedString(content[summaryStmtKey]) || asTrimmedString(content[key]);
}

/**
 * Priority 1: Brand Foundation & Brand Messaging (identity, positioning,
 * value proposition, pillars, voice & tone guardrails).
 */
export function compactStudioBrandSummary(
  verifiedContext: VerifiedBrandContext,
  tier: CompactionTier,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    brandName: trimSentenceBounded(verifiedContext.brandName, 80),
  };

  const foundationMod = verifiedContext.approvedStrategyModules.brandFoundation;
  if (foundationMod && isRecord(foundationMod.content)) {
    const f = projectCompactBrandFoundation(foundationMod.content);
    const maxField = tier === 'ultra' ? 95 : tier === 'minimal' ? 125 : tier === 'lean' ? 160 : 210;
    const compactF: Record<string, unknown> = {};
    if (typeof f.positioning === 'string' && f.positioning) {
      compactF.positioning = trimSentenceBounded(f.positioning, maxField);
    }
    if (Array.isArray(f.differentiationAttributes)) {
      const diff = trimStringArray(
        f.differentiationAttributes,
        tier === 'ultra' ? 2 : tier === 'minimal' ? 3 : 4,
        tier === 'ultra' ? 40 : 65,
      );
      if (diff) compactF.differentiationAttributes = diff;
    }
    const mission = extractApprovedFoundationStatement(foundationMod.content, 'mission');
    if (mission && tier !== 'ultra') {
      compactF.mission = trimSentenceBounded(mission, maxField);
    }
    const purpose = extractApprovedFoundationStatement(foundationMod.content, 'purpose');
    if (purpose && (tier === 'full' || tier === 'lean')) {
      compactF.purpose = trimSentenceBounded(purpose, maxField);
    }
    if (tier !== 'ultra') {
      const vals = extractApprovedFoundationValues(
        foundationMod.content,
        tier === 'minimal' ? 3 : 4,
        45,
      );
      if (vals) compactF.coreValues = vals;
    }
    if (Object.keys(compactF).length > 0) out.foundation = compactF;
  }

  const messagingMod = verifiedContext.approvedStrategyModules.brandMessaging;
  if (messagingMod && isRecord(messagingMod.content)) {
    const m = projectCompactBrandMessaging(messagingMod.content);
    const govVoice = projectCompactMessagingForGovernance(
      messagingMod.content,
      tier === 'ultra' || tier === 'minimal' ? 'minimal' : 'lean',
    );
    const maxField = tier === 'ultra' ? 95 : tier === 'minimal' ? 130 : tier === 'lean' ? 170 : 220;
    const compactM: Record<string, unknown> = {};
    const cvp =
      (typeof m.coreValueProposition === 'string' && m.coreValueProposition) ||
      (typeof govVoice.coreValueProposition === 'string' && govVoice.coreValueProposition) ||
      '';
    if (cvp) {
      compactM.coreValueProposition = trimSentenceBounded(cvp, maxField);
    }
    if (Array.isArray(m.messagingPillars)) {
      const pillars = trimStringArray(
        m.messagingPillars.map((p) => (typeof p === 'string' ? p : isRecord(p) ? asTrimmedString(p.title || p.name || p.statement) : '')),
        tier === 'ultra' ? 2 : tier === 'minimal' ? 3 : 4,
        tier === 'ultra' ? 65 : 95,
      );
      if (pillars) compactM.pillars = pillars;
    }
    if (isRecord(govVoice.voiceAndTone)) {
      compactM.voiceAndTone = govVoice.voiceAndTone;
    } else if (isRecord(m.voiceAndTone)) {
      const voiceObj: Record<string, unknown> = {};
      const attrs = trimStringArray(
        m.voiceAndTone.attributes,
        tier === 'ultra' || tier === 'minimal' ? 3 : 5,
        55,
      );
      if (attrs) voiceObj.attributes = attrs;
      const guardrails = trimStringArray(
        m.voiceAndTone.guardrails,
        tier === 'ultra' || tier === 'minimal' ? 3 : 5,
        tier === 'ultra' || tier === 'minimal' ? 75 : 110,
      );
      if (guardrails) voiceObj.guardrails = guardrails;
      if (Object.keys(voiceObj).length > 0) {
        compactM.voiceAndTone = voiceObj;
      }
    } else if (typeof m.voiceAndTone === 'string' && m.voiceAndTone) {
      compactM.voiceAndTone = trimSentenceBounded(m.voiceAndTone, maxField);
    }
    if (Object.keys(compactM).length > 0) out.messaging = compactM;
  }

  return out;
}

/**
 * Priority 2: Target Audience & Customer Intelligence (personas, pain points, goals, interests).
 */
function compactStudioAudienceSummary(
  verifiedContext: VerifiedBrandContext,
  tier: CompactionTier,
  preferredAudienceHint?: string,
): Record<string, unknown> {
  const { personas, interests } = extractVerifiedCustomerLists(verifiedContext);
  const personaLimit = tier === 'ultra' ? 1 : tier === 'minimal' ? 2 : 3;
  const interestLimit = tier === 'ultra' ? 2 : tier === 'minimal' ? 3 : 4;

  const hintLower = (preferredAudienceHint ?? '').toLowerCase();
  const approvedPersonas = personas
    .filter((p): p is Record<string, unknown> => isRecord(p) && p.approved !== false)
    .sort((a, b) => {
      if (!hintLower) return 0;
      const aMatch = asTrimmedString(a.name).toLowerCase().includes(hintLower) ||
        hintLower.includes(asTrimmedString(a.name).toLowerCase());
      const bMatch = asTrimmedString(b.name).toLowerCase().includes(hintLower) ||
        hintLower.includes(asTrimmedString(b.name).toLowerCase());
      if (aMatch !== bMatch) return aMatch ? -1 : 1;
      return 0;
    });

  const compactPersonas = approvedPersonas
    .slice(0, personaLimit)
    .map((p) => {
      const entry: Record<string, unknown> = {
        name: trimSentenceBounded(asTrimmedString(p.name), 55),
      };
      const painPoints = trimStringArray(
        p.painPoints,
        tier === 'ultra' ? 1 : 2,
        tier === 'ultra' ? 65 : 85,
      );
      if (painPoints) entry.painPoints = painPoints;
      if (tier === 'full' || tier === 'lean') {
        const goals = trimStringArray(p.goals, 2, 75);
        if (goals) entry.goals = goals;
      }
      if (tier === 'full') {
        const objections = trimStringArray(p.objections, 1, 75);
        if (objections) entry.objections = objections;
      }
      return entry;
    })
    .filter((p) => p.name);

  const compactInterests = interests
    .filter((i): i is Record<string, unknown> => isRecord(i) && i.approved !== false)
    .slice(0, interestLimit)
    .map((i) => {
      const entry: Record<string, unknown> = {
        topic: trimSentenceBounded(asTrimmedString(i.topic), 60),
      };
      if (tier === 'full' || tier === 'lean') {
        const questions = trimStringArray(i.frequentQuestions, 1, 75);
        if (questions) entry.question = questions[0];
      }
      return entry;
    })
    .filter((i) => i.topic);

  return {
    personas: compactPersonas,
    ...(compactInterests.length > 0 ? { interests: compactInterests } : {}),
  };
}

/**
 * Priority 5: Approved Marketing & Content Strategy context (compact reference).
 */
function compactStudioStrategySummary(
  verifiedContext: VerifiedBrandContext,
  tier: CompactionTier,
): Record<string, unknown> {
  const objectives = sortByStrategicPriority(
    extractVerifiedMarketingList(verifiedContext, 'objectives').filter(isRecord),
  );
  const contentPillars = extractVerifiedContentList(verifiedContext, 'pillars');
  const governance = extractVerifiedContentList(verifiedContext, 'governance');

  const compactObjectives = objectives
    .filter((o) => o.approved !== false)
    .slice(0, tier === 'ultra' ? 1 : tier === 'minimal' ? 2 : 3)
    .map((o) => trimSentenceBounded(asTrimmedString(o.title), 70))
    .filter(Boolean);

  const compactPillars = contentPillars
    .filter((p): p is Record<string, unknown> => isRecord(p) && p.approved !== false)
    .slice(0, tier === 'ultra' ? 2 : tier === 'minimal' ? 3 : 4)
    .map((p) => ({
      name: trimSentenceBounded(asTrimmedString(p.name), 55),
      ...(tier === 'full' || tier === 'lean'
        ? { purpose: trimSentenceBounded(asTrimmedString(p.strategicPurpose), 75) || undefined }
        : {}),
    }))
    .filter((p) => p.name);

  const compactGovernance = governance
    .filter((g): g is Record<string, unknown> => isRecord(g) && g.approved !== false)
    .slice(0, tier === 'ultra' ? 1 : 2)
    .map((g) => {
      const title = asTrimmedString(g.title || g.ruleTitle || g.rule || g.description || g.statement);
      const category = asTrimmedString(g.category);
      const compliance = asTrimmedString(g.brandVoiceCompliance || g.messagingConsistency);
      const parts = [
        title,
        category ? `[${category}]` : '',
        compliance ? `(Compliance: ${compliance})` : '',
      ].filter(Boolean);
      return trimSentenceBounded(parts.join(' — '), 140);
    })
    .filter(Boolean);

  return {
    ...(compactObjectives.length > 0 ? { marketingObjectives: compactObjectives } : {}),
    ...(compactPillars.length > 0 ? { contentPillars: compactPillars } : {}),
    ...(compactGovernance.length > 0 ? { governanceGuardrails: compactGovernance } : {}),
  };
}

/**
 * Priority 3: Selected Calendar Entry / Handoff Brief.
 */
function compactStudioBriefVariable(
  raw: string | undefined,
  tier: CompactionTier,
): string {
  if (!raw || raw === 'Not provided') return 'Standalone draft (no calendar entry selected)';
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed)) {
      const maxShort = tier === 'ultra' ? 70 : tier === 'minimal' ? 95 : tier === 'lean' ? 130 : 180;
      const maxMed = tier === 'ultra' ? 110 : tier === 'minimal' ? 160 : tier === 'lean' ? 230 : 320;
      const cleaned: Record<string, unknown> = {};
      const copyField = (key: string, maxLen: number) => {
        const val = asTrimmedString(parsed[key]);
        if (val) cleaned[key] = trimSentenceBounded(val, maxLen);
      };
      copyField('title', maxShort);
      copyField('platform', 45);
      copyField('contentFormat', 55);
      copyField('contentPillar', 65);
      copyField('contentTheme', maxShort);
      copyField('targetAudience', maxShort);
      copyField('audiencePainPoint', maxMed);
      copyField('contentObjective', maxShort);
      copyField('coreMessage', maxMed);
      copyField('suggestedAngle', maxMed);
      copyField('intendedCta', maxShort);
      if (tier !== 'ultra') {
        copyField('relatedMarketingObjective', maxShort);
        copyField('relevantKpi', 65);
        copyField('scheduledDate', 20);
        copyField('productionNotes', maxMed);
      }
      return Object.keys(cleaned).length > 0 ? JSON.stringify(cleaned) : 'Standalone draft';
    }
  } catch {
    // Plain text fallback
  }
  return trimSentenceBounded(raw, tier === 'ultra' ? 350 : tier === 'minimal' ? 520 : 800) || 'Standalone draft';
}

/**
 * Priority 4: Platform & Format Requirements + Generation Options.
 */
function compactStudioOptionsVariable(
  raw: string | undefined,
  tier: CompactionTier,
): string {
  if (!raw || raw === 'Not provided') return '{}';
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed)) {
      const maxField = tier === 'ultra' ? 90 : tier === 'minimal' ? 140 : tier === 'lean' ? 200 : 280;
      const verbatimKeys = new Set(['platform', 'formatCategory', 'formatLabel', 'contentLength']);
      const cleaned: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(parsed)) {
        if (typeof val === 'string') {
          const t = asTrimmedString(val);
          if (t) {
            cleaned[key] = verbatimKeys.has(key)
              ? t
              : trimSentenceBounded(
                  t,
                  key === 'additionalInstructions'
                    ? tier === 'ultra'
                      ? 140
                      : tier === 'minimal'
                        ? 220
                        : 360
                    : maxField,
                );
          }
        } else if (Array.isArray(val)) {
          const arr = trimStringArray(val, tier === 'ultra' ? 3 : 5, 70);
          if (arr) cleaned[key] = arr;
        }
      }
      return JSON.stringify(cleaned);
    }
  } catch {
    // Fallback
  }
  return trimSentenceBounded(raw, tier === 'ultra' ? 320 : 600);
}

/**
 * For `content_studio_refine_asset`, keeps the existing draft readable and JSON-valid
 * while preserving key copy, slides, video scenes, or full article sections whenever budget allows.
 */
function compactExistingDraftVariable(
  raw: string | undefined,
  tier: CompactionTier,
  maxDraftChars?: number,
): string {
  if (!raw || raw === 'Not provided') return '{}';
  const defaultCopyMax = tier === 'ultra' ? 950 : tier === 'minimal' ? 1600 : tier === 'lean' ? 2400 : 3600;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed)) {
      const hasBudgetCap = typeof maxDraftChars === 'number' && maxDraftChars > 0;
      const budget = hasBudgetCap ? maxDraftChars : undefined;

      // Determine generous initial caps, tightening proportionally only when a tight draft budget requires it.
      const scaleFactor = budget ? Math.min(1, Math.max(0.22, budget / 5500)) : 1;
      const maxCopy = hasBudgetCap
        ? Math.max(450, Math.round(2800 * scaleFactor))
        : defaultCopyMax;

      const buildCleaned = (
        copyCap: number,
        secLimit: number,
        secBodyCap: number,
        slideLimit: number,
        slideBodyCap: number,
        sceneLimit: number,
        dialogueCap: number,
      ): string => {
        const cleaned: Record<string, unknown> = {};
        const title = asTrimmedString(parsed.title);
        if (title) cleaned.title = trimSentenceBounded(title, 120);
        const hook = asTrimmedString(parsed.hook);
        if (hook) cleaned.hook = trimSentenceBounded(hook, 220);
        const mainCopy = asTrimmedString(parsed.mainCopy);
        if (mainCopy) cleaned.mainCopy = trimSentenceBounded(mainCopy, copyCap);
        const cta = asTrimmedString(parsed.cta);
        if (cta) cleaned.cta = trimSentenceBounded(cta, 180);
        if (Array.isArray(parsed.hashtags)) {
          const tags = trimStringArray(parsed.hashtags, 8, 35);
          if (tags) cleaned.hashtags = tags;
        }
        if (Array.isArray(parsed.carouselSlides) && parsed.carouselSlides.length > 0) {
          cleaned.carouselSlides = parsed.carouselSlides
            .filter(isRecord)
            .slice(0, slideLimit)
            .map((s, idx) => ({
              slideNumber: typeof s.slideNumber === 'number' ? s.slideNumber : idx + 1,
              headline: trimSentenceBounded(asTrimmedString(s.headline), 85),
              body: trimSentenceBounded(asTrimmedString(s.body), slideBodyCap),
              ...(tier !== 'ultra'
                ? { visualCue: trimSentenceBounded(asTrimmedString(s.visualCue), 80) }
                : {}),
            }));
        }
        if (isRecord(parsed.videoScript)) {
          const vs = parsed.videoScript;
          const scenes = Array.isArray(vs.scenes)
            ? vs.scenes
                .filter(isRecord)
                .slice(0, sceneLimit)
                .map((sc, idx) => ({
                  sceneNumber: typeof sc.sceneNumber === 'number' ? sc.sceneNumber : idx + 1,
                  visual: trimSentenceBounded(asTrimmedString(sc.visual), tier === 'ultra' ? 85 : 140),
                  dialogue: trimSentenceBounded(asTrimmedString(sc.dialogue), dialogueCap),
                  durationHint: trimSentenceBounded(asTrimmedString(sc.durationHint), 25),
                }))
            : [];
          cleaned.videoScript = {
            hook: trimSentenceBounded(asTrimmedString(vs.hook), 180),
            scenes,
            cta: trimSentenceBounded(asTrimmedString(vs.cta), 140),
          };
        }
        if (Array.isArray(parsed.articleSections) && parsed.articleSections.length > 0) {
          const sections = parsed.articleSections.filter(isRecord).slice(0, secLimit);
          cleaned.articleSections = sections.map((sec) => ({
            heading: trimSentenceBounded(asTrimmedString(sec.heading), 95),
            body: trimSentenceBounded(asTrimmedString(sec.body), secBodyCap),
          }));
        }
        return JSON.stringify(cleaned);
      };

      const sectionCount = Array.isArray(parsed.articleSections)
        ? Math.min(10, parsed.articleSections.filter(isRecord).length)
        : 0;
      const perSectionInitialCap = budget && sectionCount > 0
        ? Math.max(260, Math.floor((budget - Math.min(maxCopy, 1200) - 450) / sectionCount))
        : tier === 'ultra'
          ? 360
          : tier === 'minimal'
            ? 700
            : tier === 'lean'
              ? 1400
              : 2000;

      let serialized = buildCleaned(
        maxCopy,
        sectionCount > 0 ? Math.min(10, sectionCount) : 8,
        perSectionInitialCap,
        tier === 'ultra' ? 8 : 10,
        tier === 'ultra' ? 140 : tier === 'minimal' ? 220 : 320,
        tier === 'ultra' ? 6 : 8,
        tier === 'ultra' ? 160 : 260,
      );

      if (budget && serialized.length > budget) {
        // Proportionally tighten fields while retaining as many sections as possible
        const ratio = Math.max(0.18, (budget - 220) / Math.max(serialized.length, 1));
        const tightCopy = Math.max(280, Math.floor(maxCopy * ratio));
        const tightSecLimit = sectionCount > 0
          ? Math.max(3, Math.min(sectionCount, Math.floor((budget - 300) / 220)))
          : 7;
        const tightSecBody = Math.max(140, Math.floor(perSectionInitialCap * ratio));
        serialized = buildCleaned(
          tightCopy,
          tightSecLimit,
          tightSecBody,
          Math.max(4, Math.floor(8 * ratio)),
          Math.max(90, Math.floor(220 * ratio)),
          Math.max(3, Math.floor(6 * ratio)),
          Math.max(90, Math.floor(200 * ratio)),
        );
      }

      if (budget && serialized.length > budget) {
        // Hard final pass guaranteeing valid JSON strictly inside maxDraftChars
        const minimalSecLimit = sectionCount > 0 ? Math.min(sectionCount, 5) : 4;
        const hardSecBody = Math.max(
          80,
          Math.floor((budget - 420) / Math.max(minimalSecLimit, 1)) - 60,
        );
        serialized = buildCleaned(
          Math.min(450, Math.max(180, Math.floor(budget * 0.22))),
          minimalSecLimit,
          hardSecBody,
          5,
          95,
          4,
          100,
        );
      }

      return serialized;
    }
  } catch {
    // Plain text fallback
  }
  return trimSentenceBounded(raw, maxDraftChars ? Math.max(300, maxDraftChars) : defaultCopyMax);
}

/**
 * Deterministic 4-tier prompt context optimizer for Content Studio prompts.
 * Priority retention order:
 *   1. Brand Foundation & Brand Messaging (identity, positioning, value prop, pillars, voice)
 *   2. Target Audience & Customer Intelligence (personas, pain points, interests)
 *   3. Selected Calendar Entry / Handoff Brief
 *   4. Platform & Format Requirements + User Generation Options & Length Spec
 *   5. Approved Marketing & Content Strategy context
 * Guarantees valid JSON strings and targets <= 9,500 chars (well below the 12,000 hard limit).
 */
export function optimizeContentStudioPromptVariables(
  definition: PromptDefinition,
  verifiedContext: VerifiedBrandContext,
  compiledSystemInstructions: string,
  resolvedVariables: Record<string, string>,
): Record<string, string> {
  if (!isContentStudioPromptId(definition.promptId)) {
    return resolvedVariables;
  }

  let preferredAudienceHint = '';
  let formatCategory = '';
  try {
    const parsedOptions = JSON.parse(resolvedVariables.studioGenerationOptions || '{}');
    if (isRecord(parsedOptions)) {
      if (typeof parsedOptions.targetAudience === 'string') {
        preferredAudienceHint = parsedOptions.targetAudience;
      }
      if (typeof parsedOptions.formatCategory === 'string') {
        formatCategory = parsedOptions.formatCategory;
      }
    }
  } catch {
    // ignore
  }

  const isRefinePrompt = definition.promptId === 'content_studio_refine_asset';
  const isExpandAction = isRefinePrompt && resolvedVariables.refinementAction === 'expand';
  const prioritizeFullDraft = isExpandAction || (isRefinePrompt && formatCategory === 'long_form_article');

  const buildCandidateForTier = (
    tier: CompactionTier,
    draftBudgetOverride?: number,
  ): Record<string, string> => {
    const candidate: Record<string, string> = { ...resolvedVariables };

    // Priority 1: Brand Foundation & Brand Messaging
    candidate.studioBrandContext = JSON.stringify(
      compactStudioBrandSummary(verifiedContext, tier),
    );

    // Priority 2: Target Audience & Customer Intelligence
    candidate.studioAudienceContext = JSON.stringify(
      compactStudioAudienceSummary(verifiedContext, tier, preferredAudienceHint),
    );

    // Priority 3: Selected Calendar Entry / Handoff Brief
    candidate.studioCalendarBrief = compactStudioBriefVariable(
      resolvedVariables.studioCalendarBrief,
      tier,
    );

    // Priority 4: Platform & Format Requirements + User Generation Options & Length Spec
    candidate.studioGenerationOptions = compactStudioOptionsVariable(
      resolvedVariables.studioGenerationOptions,
      tier,
    );
    if (
      tier === 'ultra' &&
      typeof candidate.studioLengthSpec === 'string' &&
      candidate.studioLengthSpec.length > 480 &&
      !prioritizeFullDraft
    ) {
      candidate.studioLengthSpec = trimSentenceBounded(candidate.studioLengthSpec, 480);
    }

    // Priority 5: Approved Marketing & Content Strategy context
    candidate.studioStrategyContext = JSON.stringify(
      compactStudioStrategySummary(verifiedContext, tier),
    );

    // Compact profile strings
    const maxProfile = tier === 'ultra' ? 85 : tier === 'minimal' ? 120 : tier === 'lean' ? 160 : 210;
    if (candidate.productsOrServices) {
      candidate.productsOrServices = trimSentenceBounded(candidate.productsOrServices, maxProfile);
    }
    if (candidate.targetMarket) {
      candidate.targetMarket = trimSentenceBounded(candidate.targetMarket, maxProfile);
    }

    // Refinement-specific variables
    if (isRefinePrompt) {
      if (candidate.refinementInstructions && candidate.refinementInstructions !== 'Not provided') {
        candidate.refinementInstructions = trimSentenceBounded(
          candidate.refinementInstructions,
          tier === 'ultra' && !prioritizeFullDraft
            ? 240
            : tier === 'minimal' && !prioritizeFullDraft
              ? 400
              : 650,
        );
      }
      if (candidate.selectedSectionText && candidate.selectedSectionText !== 'Not provided') {
        candidate.selectedSectionText = trimSentenceBounded(
          candidate.selectedSectionText,
          tier === 'ultra' ? 300 : tier === 'minimal' ? 500 : 850,
        );
      }

      if (draftBudgetOverride !== undefined) {
        candidate.existingDraft = compactExistingDraftVariable(
          resolvedVariables.existingDraft,
          tier,
          draftBudgetOverride,
        );
      } else if (prioritizeFullDraft) {
        // Measure remaining prompt budget for existingDraft so long-form sections stay intact whenever possible
        const probeCandidate = { ...candidate, existingDraft: '{}' };
        const nonDraftLen = measureCompiledPromptLength(
          definition,
          compiledSystemInstructions,
          probeCandidate,
        );
        const remainingForDraft = Math.max(1200, CONTENT_STUDIO_PROMPT_TARGET_BUDGET - nonDraftLen - 20);
        candidate.existingDraft = compactExistingDraftVariable(
          resolvedVariables.existingDraft,
          tier,
          remainingForDraft,
        );
      } else {
        candidate.existingDraft = compactExistingDraftVariable(
          resolvedVariables.existingDraft,
          tier,
        );
      }
    }

    return candidate;
  };

  const tiers: readonly CompactionTier[] = ['full', 'lean', 'minimal', 'ultra'];
  let candidate = { ...resolvedVariables };

  if (prioritizeFullDraft) {
    // First pass: find the richest context tier that lets the unchopped existing draft fit <= 9,500
    for (const tier of tiers) {
      candidate = buildCandidateForTier(tier, 100_000);
      const compiledLen = measureCompiledPromptLength(
        definition,
        compiledSystemInstructions,
        candidate,
      );
      if (compiledLen <= CONTENT_STUDIO_PROMPT_TARGET_BUDGET) {
        return candidate;
      }
    }
    // Second pass: compact context to minimal/ultra and let existingDraft use the full remaining budget
    for (const tier of ['lean', 'minimal', 'ultra'] as const) {
      candidate = buildCandidateForTier(tier);
      const compiledLen = measureCompiledPromptLength(
        definition,
        compiledSystemInstructions,
        candidate,
      );
      if (compiledLen <= CONTENT_STUDIO_PROMPT_TARGET_BUDGET) {
        return candidate;
      }
    }
  } else {
    for (const tier of tiers) {
      candidate = buildCandidateForTier(tier);
      const compiledLen = measureCompiledPromptLength(
        definition,
        compiledSystemInstructions,
        candidate,
      );
      if (compiledLen <= CONTENT_STUDIO_PROMPT_TARGET_BUDGET) {
        return candidate;
      }
    }
  }

  // Guaranteed final budget clamp if a very large draft + long brand inputs still exceeded target
  if (isRefinePrompt) {
    const probe = buildCandidateForTier('ultra', 1);
    const baseLen = measureCompiledPromptLength(definition, compiledSystemInstructions, probe);
    const hardDraftBudget = Math.max(500, CONTENT_STUDIO_PROMPT_TARGET_BUDGET - baseLen - 20);
    candidate = buildCandidateForTier('ultra', hardDraftBudget);
  }

  return candidate;
}

/**
 * Keeps supplemental context lean and strictly under the 24,000-char context limit
 * because Content Studio prompts already embed compact verified brand, audience,
 * and strategy context directly inside their templated variables.
 */
export function projectStudioSupplementalModule(
  moduleKey: string,
  content: Record<string, unknown>,
): Record<string, unknown> | null {
  if (moduleKey === 'brandFoundation') {
    const projected = projectCompactBrandFoundation(content);
    return Object.keys(projected).length > 0 ? projected : null;
  }
  if (moduleKey === 'brandMessaging') {
    const projected = projectCompactMessagingForGovernance(content, 'minimal');
    return Object.keys(projected).length > 0 ? projected : null;
  }
  return null;
}
