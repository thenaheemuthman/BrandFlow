import type {
  ContentAssetBody,
  ContentAssetFormatCategory,
  ContentLengthPreference,
  ContentStudioRefinementAction,
} from '../types/brand.ts';

export interface ContentLengthRule {
  minWords: number;
  maxWords: number;
  softMinWords: number;
  softMaxWords: number;
  minSlides?: number;
  maxSlides?: number;
  minScenes?: number;
  maxScenes?: number;
  minSections?: number;
  maxSections?: number;
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
  depthExpectation: string;
  structuralRule: string;
  maxOutputTokens: number;
}

export interface ContentLengthTargetSpec extends ContentLengthRule {
  contentLength: ContentLengthPreference;
  formatCategory: ContentAssetFormatCategory;
  platform: string;
  targetLabel: string;
  targetRangeHint: string;
  platformConstraintNote?: string;
}

export type ContentLengthComplianceStatus =
  | 'within_target'
  | 'slightly_short'
  | 'substantially_short'
  | 'above_target';

export interface ContentLengthMeasurement {
  wordCount: number;
  slideCount?: number;
  slideWordCount?: number;
  sceneCount?: number;
  dialogueWordCount?: number;
  estimatedDurationSeconds?: number;
  sectionCount?: number;
}

export interface ContentLengthEvaluation extends ContentLengthMeasurement {
  contentLength: ContentLengthPreference;
  formatCategory: ContentAssetFormatCategory;
  platform: string;
  targetMinWords: number;
  targetMaxWords: number;
  softMinWords: number;
  softMaxWords: number;
  targetMinSlides?: number;
  targetMaxSlides?: number;
  targetMinScenes?: number;
  targetMaxScenes?: number;
  targetMinSections?: number;
  targetMaxSections?: number;
  targetMinDurationSeconds?: number;
  targetMaxDurationSeconds?: number;
  targetRangeHint: string;
  status: ContentLengthComplianceStatus;
  meetsTarget: boolean;
  needsExpansion: boolean;
  expansionAttempted?: boolean;
  expansionApplied?: boolean;
  initialWordCount?: number;
  summary: string;
  notice?: string;
}

const FORMAT_LENGTH_RULES: Record<
  ContentAssetFormatCategory,
  Record<ContentLengthPreference, ContentLengthRule>
> = {
  social_post: {
    short: {
      minWords: 60,
      maxWords: 100,
      softMinWords: 50,
      softMaxWords: 120,
      depthExpectation: 'Tight hook, one crisp point grounded in verified facts, and a direct CTA.',
      structuralRule: 'Write 60–100 words total across hook, mainCopy, and CTA (1–2 short paragraphs).',
      maxOutputTokens: 1600,
    },
    medium: {
      minWords: 120,
      maxWords: 180,
      softMinWords: 102,
      softMaxWords: 215,
      depthExpectation: 'Clear context, 1–2 concrete supporting points or steps, and a strong CTA.',
      structuralRule: 'Write 120–180 words total across hook, mainCopy, and CTA (3–4 scannable paragraphs).',
      maxOutputTokens: 2200,
    },
    long: {
      minWords: 200,
      maxWords: 300,
      softMinWords: 170,
      softMaxWords: 350,
      depthExpectation: 'Thorough perspective, multiple distinct takeaways or mini-scenario, nuance, and CTA.',
      structuralRule: 'Write 200–300 words total across hook, mainCopy, and CTA (structured narrative or bulleted steps).',
      maxOutputTokens: 2800,
    },
  },
  educational_post: {
    short: {
      minWords: 80,
      maxWords: 120,
      softMinWords: 68,
      softMaxWords: 145,
      depthExpectation: 'Focused micro-lesson with 1 actionable takeaway and brief example.',
      structuralRule: 'Write 80–120 words total across hook, mainCopy, and CTA.',
      maxOutputTokens: 1700,
    },
    medium: {
      minWords: 180,
      maxWords: 250,
      softMinWords: 152,
      softMaxWords: 295,
      depthExpectation: 'Step-by-step framework (3–4 clear steps) with brief practical reasoning and CTA.',
      structuralRule: 'Write 180–250 words total across hook, mainCopy, and CTA.',
      maxOutputTokens: 2500,
    },
    long: {
      minWords: 300,
      maxWords: 450,
      softMinWords: 255,
      softMaxWords: 525,
      depthExpectation: 'Deep teaching breakdown with structured sub-points, common mistake/objection contrast, and actionable execution.',
      structuralRule: 'Write 300–450 words total across hook, mainCopy, and CTA.',
      maxOutputTokens: 3400,
    },
  },
  story_post: {
    short: {
      minWords: 100,
      maxWords: 150,
      softMinWords: 85,
      softMaxWords: 180,
      depthExpectation: 'Crisp single-moment story arc: tension, turning point, and one clear lesson.',
      structuralRule: 'Write 100–150 words total across hook, mainCopy, and CTA.',
      maxOutputTokens: 1800,
    },
    medium: {
      minWords: 200,
      maxWords: 300,
      softMinWords: 170,
      softMaxWords: 350,
      depthExpectation: 'Developed narrative with scene context, decision/shift, tangible takeaway, and CTA.',
      structuralRule: 'Write 200–300 words total across hook, mainCopy, and CTA.',
      maxOutputTokens: 2700,
    },
    long: {
      minWords: 350,
      maxWords: 500,
      softMinWords: 295,
      softMaxWords: 580,
      depthExpectation: 'Rich multi-beat story exploring context, friction, nuanced reflection, practical lesson, and CTA.',
      structuralRule: 'Write 350–500 words total across hook, mainCopy, and CTA.',
      maxOutputTokens: 3600,
    },
  },
  promotional_post: {
    short: {
      minWords: 60,
      maxWords: 100,
      softMinWords: 50,
      softMaxWords: 120,
      depthExpectation: 'Direct buyer pain hook, verified offer value, and single clear conversion CTA.',
      structuralRule: 'Write 60–100 words total across hook, mainCopy, and CTA.',
      maxOutputTokens: 1600,
    },
    medium: {
      minWords: 120,
      maxWords: 180,
      softMinWords: 102,
      softMaxWords: 215,
      depthExpectation: 'Problem framing, concrete verified deliverables/benefits, objection clarity, and CTA.',
      structuralRule: 'Write 120–180 words total across hook, mainCopy, and CTA.',
      maxOutputTokens: 2200,
    },
    long: {
      minWords: 200,
      maxWords: 300,
      softMinWords: 170,
      softMaxWords: 350,
      depthExpectation: 'Full value breakdown: buyer bottleneck, who it is for, verified offer mechanism, and clear CTA.',
      structuralRule: 'Write 200–300 words total across hook, mainCopy, and CTA.',
      maxOutputTokens: 2800,
    },
  },
  long_form_article: {
    short: {
      minWords: 500,
      maxWords: 700,
      softMinWords: 425,
      softMaxWords: 820,
      minSections: 3,
      maxSections: 4,
      depthExpectation: 'Focused executive brief: ~70–100 word mainCopy intro plus 3–4 substantive articleSections (~130–170 words each, 1–2 developed paragraphs per section) and clear CTA.',
      structuralRule: 'Write 500–700 total article words across a ~70–100 word mainCopy introduction and 3–4 developed articleSections (~130–170 words per section).',
      maxOutputTokens: 3800,
    },
    medium: {
      minWords: 900,
      maxWords: 1200,
      softMinWords: 765,
      softMaxWords: 1400,
      minSections: 4,
      maxSections: 5,
      depthExpectation: 'Complete multi-section editorial article: ~100–150 word mainCopy framing intro plus 4–5 well-developed articleSections (~180–230 words each across 2–3 substantive paragraphs with practical sub-points, context, and concrete steps) and closing CTA.',
      structuralRule: 'Write 900–1,200 total article words across a ~100–150 word mainCopy introduction and 4–5 multi-paragraph articleSections (~180–230 words per section).',
      maxOutputTokens: 6000,
    },
    long: {
      minWords: 1500,
      maxWords: 2000,
      softMinWords: 1275,
      softMaxWords: 2350,
      minSections: 5,
      maxSections: 7,
      depthExpectation: 'Authoritative deep-dive guide: ~140–200 word mainCopy thesis intro plus 5–7 thorough articleSections (~240–300 words each across 2–4 well-developed paragraphs covering mechanics, buyer objections/trade-offs, practical scenarios, and implementation steps) and closing CTA.',
      structuralRule: 'Write 1,500–2,000 total article words across a ~140–200 word mainCopy introduction and 5–7 multi-paragraph articleSections (~240–300 words per section).',
      maxOutputTokens: 8192,
    },
  },
  carousel: {
    short: {
      minWords: 75,
      maxWords: 150,
      softMinWords: 60,
      softMaxWords: 185,
      minSlides: 4,
      maxSlides: 5,
      depthExpectation: 'Punchy 4–5 slide swipe deck: sharp cover hook, 2–3 crisp point slides, closing CTA.',
      structuralRule: 'Populate 4–5 carouselSlides (15–25 words per slide body, ~75–150 slide words total) plus a concise caption.',
      maxOutputTokens: 2100,
    },
    medium: {
      minWords: 140,
      maxWords: 260,
      softMinWords: 115,
      softMaxWords: 315,
      minSlides: 5,
      maxSlides: 6,
      depthExpectation: 'Balanced 5–6 slide breakdown: cover hook, 3–4 substantive teaching slides with clear micro-examples, closing CTA.',
      structuralRule: 'Populate 5–6 carouselSlides (25–40 words per slide body, ~140–260 slide words total) without overcrowding any slide.',
      maxOutputTokens: 2900,
    },
    long: {
      minWords: 240,
      maxWords: 450,
      softMinWords: 195,
      softMaxWords: 540,
      minSlides: 6,
      maxSlides: 8,
      depthExpectation: 'Comprehensive 6–8 slide playbook: cover hook, problem/shift framing, 4–5 deep tactical slides, closing CTA. Add depth via more structured slides rather than crowded walls of text.',
      structuralRule: 'Populate 6–8 carouselSlides (35–55 words per slide body, ~240–450 slide words total) plus a substantive summary caption.',
      maxOutputTokens: 3800,
    },
  },
  short_video_script: {
    short: {
      minWords: 35,
      maxWords: 65,
      softMinWords: 28,
      softMaxWords: 85,
      minScenes: 3,
      maxScenes: 3,
      minDurationSeconds: 15,
      maxDurationSeconds: 25,
      depthExpectation: 'Fast 15–25s script: 0–3s pattern-interrupt hook, 1 sharp insight scene, quick spoken CTA.',
      structuralRule: 'Populate videoScript with 3 scenes totaling 15–25s and 35–65 spoken dialogue words.',
      maxOutputTokens: 1900,
    },
    medium: {
      minWords: 75,
      maxWords: 115,
      softMinWords: 62,
      softMaxWords: 140,
      minScenes: 4,
      maxScenes: 5,
      minDurationSeconds: 30,
      maxDurationSeconds: 45,
      depthExpectation: 'Complete 30–45s script: hook, tension/setup, 1–2 value beats, and spoken CTA.',
      structuralRule: 'Populate videoScript with 4–5 scenes totaling 30–45s and 75–115 spoken dialogue words.',
      maxOutputTokens: 2600,
    },
    long: {
      minWords: 120,
      maxWords: 175,
      softMinWords: 98,
      softMaxWords: 215,
      minScenes: 5,
      maxScenes: 7,
      minDurationSeconds: 45,
      maxDurationSeconds: 65,
      depthExpectation: 'Detailed 45–60s+ script: hook, problem breakdown, concrete multi-step example, proof/takeaway, and spoken CTA.',
      structuralRule: 'Populate videoScript with 5–7 detailed scenes totaling 45–60s+ and 120–175 spoken dialogue words.',
      maxOutputTokens: 3400,
    },
  },
  platform_adaptation: {
    short: {
      minWords: 60,
      maxWords: 100,
      softMinWords: 50,
      softMaxWords: 120,
      depthExpectation: 'Concise platform-native adaptation focused on one core angle and CTA.',
      structuralRule: 'Write 60–100 words natively adapted for the target platform.',
      maxOutputTokens: 1700,
    },
    medium: {
      minWords: 120,
      maxWords: 180,
      softMinWords: 102,
      softMaxWords: 215,
      depthExpectation: 'Balanced platform-native adaptation with supporting context and clear CTA.',
      structuralRule: 'Write 120–180 words natively adapted for the target platform.',
      maxOutputTokens: 2400,
    },
    long: {
      minWords: 200,
      maxWords: 300,
      softMinWords: 170,
      softMaxWords: 350,
      depthExpectation: 'Thorough platform-native adaptation with multi-part depth and strong CTA.',
      structuralRule: 'Write 200–300 words natively adapted for the target platform.',
      maxOutputTokens: 3000,
    },
  },
};

function normalizeLengthPreference(value: unknown): ContentLengthPreference {
  if (value === 'short' || value === 'medium' || value === 'long') {
    return value;
  }
  return 'medium';
}

function normalizeFormatCategory(value: unknown): ContentAssetFormatCategory {
  if (
    value === 'social_post' ||
    value === 'educational_post' ||
    value === 'promotional_post' ||
    value === 'story_post' ||
    value === 'short_video_script' ||
    value === 'carousel' ||
    value === 'long_form_article' ||
    value === 'platform_adaptation'
  ) {
    return value;
  }
  return 'social_post';
}

function getPlatformAdaptationOverride(
  platform: string,
  contentLength: ContentLengthPreference,
): (Partial<ContentLengthRule> & { platformConstraintNote: string }) | null {
  const p = platform.trim().toLowerCase();
  if (!p) return null;

  if (/\b(x|twitter)\b|x\s*\/\s*twitter/.test(p)) {
    if (contentLength === 'short') {
      return {
        minWords: 30,
        maxWords: 50,
        softMinWords: 22,
        softMaxWords: 60,
        depthExpectation: 'Single ultra-punchy X/Twitter post fitting cleanly inside ~280 characters.',
        structuralRule: 'Write 30–50 words (single tight post <= 280 chars if possible) with one sharp POV.',
        maxOutputTokens: 1500,
        platformConstraintNote: 'X / Twitter short-post character constraint honored.',
      };
    }
    if (contentLength === 'medium') {
      return {
        minWords: 70,
        maxWords: 120,
        softMinWords: 58,
        softMaxWords: 145,
        depthExpectation: 'Tight 2–3 post X/Twitter mini-thread with clear hook and concrete takeaway.',
        structuralRule: 'Write 70–120 words formatted as a crisp 2–3 post thread.',
        maxOutputTokens: 2000,
        platformConstraintNote: 'X / Twitter mini-thread pacing honored.',
      };
    }
    return {
      minWords: 140,
      maxWords: 230,
      softMinWords: 118,
      softMaxWords: 275,
      depthExpectation: 'Structured 4–6 post X/Twitter thread with numbered insights and closing CTA.',
      structuralRule: 'Write 140–230 words formatted as a cohesive 4–6 post thread.',
      maxOutputTokens: 2700,
      platformConstraintNote: 'X / Twitter multi-post thread format honored.',
    };
  }

  if (/blog|website|medium|newsletter|email/.test(p)) {
    if (contentLength === 'short') {
      return {
        minWords: 220,
        maxWords: 360,
        softMinWords: 185,
        softMaxWords: 420,
        depthExpectation: 'Focused brief newsletter or web note with one core insight and CTA.',
        structuralRule: 'Write 220–360 words tailored for email/blog reading.',
        maxOutputTokens: 2500,
        platformConstraintNote: 'Long-form editorial platform adaptation (concise tier).',
      };
    }
    if (contentLength === 'medium') {
      return {
        minWords: 420,
        maxWords: 650,
        softMinWords: 355,
        softMaxWords: 760,
        depthExpectation: 'Developed newsletter/blog adaptation with clear sub-points, example, and CTA.',
        structuralRule: 'Write 420–650 words tailored for email/blog reading.',
        maxOutputTokens: 3600,
        platformConstraintNote: 'Long-form editorial platform adaptation (standard tier).',
      };
    }
    return {
      minWords: 750,
      maxWords: 1100,
      softMinWords: 640,
      softMaxWords: 1300,
      depthExpectation: 'Deep newsletter/blog edition with structured sections, practical nuance, and CTA.',
      structuralRule: 'Write 750–1,100 words tailored for email/blog reading.',
      maxOutputTokens: 5200,
      platformConstraintNote: 'Long-form editorial platform adaptation (deep-dive tier).',
    };
  }

  if (/tiktok|reel|youtube/.test(p)) {
    if (contentLength === 'short') {
      return {
        minWords: 40,
        maxWords: 75,
        softMinWords: 32,
        softMaxWords: 95,
        depthExpectation: 'Punchy short-video caption + spoken-style hook.',
        structuralRule: 'Write 40–75 words suited for short-form video caption or quick spoken delivery.',
        maxOutputTokens: 1600,
        platformConstraintNote: 'Short-form video platform pacing honored.',
      };
    }
    if (contentLength === 'medium') {
      return {
        minWords: 80,
        maxWords: 130,
        softMinWords: 68,
        softMaxWords: 160,
        depthExpectation: 'Balanced short-video adaptation with hook, context, and CTA.',
        structuralRule: 'Write 80–130 words suited for short-form video audience.',
        maxOutputTokens: 2100,
        platformConstraintNote: 'Short-form video platform pacing honored.',
      };
    }
    return {
      minWords: 135,
      maxWords: 210,
      softMinWords: 112,
      softMaxWords: 250,
      depthExpectation: 'Detailed short-video / Shorts caption or talking-points adaptation with depth and CTA.',
      structuralRule: 'Write 135–210 words suited for short-form video.',
      maxOutputTokens: 2600,
      platformConstraintNote: 'Short-form video platform pacing honored.',
    };
  }

  return null;
}

function formatNumber(value: number): string {
  return value.toLocaleString('en-US');
}

export function resolveContentLengthTarget(input: {
  formatCategory?: ContentAssetFormatCategory | string;
  contentLength?: ContentLengthPreference | string;
  platform?: string;
}): ContentLengthTargetSpec {
  const formatCategory = normalizeFormatCategory(input.formatCategory);
  const contentLength = normalizeLengthPreference(input.contentLength);
  const platform = typeof input.platform === 'string' && input.platform.trim()
    ? input.platform.trim()
    : 'LinkedIn';

  const baseRule = FORMAT_LENGTH_RULES[formatCategory][contentLength];
  const platformOverride =
    formatCategory === 'platform_adaptation'
      ? getPlatformAdaptationOverride(platform, contentLength)
      : null;

  const merged: ContentLengthRule = platformOverride
    ? { ...baseRule, ...platformOverride }
    : baseRule;

  let targetRangeHint = `${formatNumber(merged.minWords)}–${formatNumber(merged.maxWords)} words`;
  if (formatCategory === 'carousel' && merged.minSlides && merged.maxSlides) {
    targetRangeHint = `${merged.minSlides}–${merged.maxSlides} slides (${formatNumber(merged.minWords)}–${formatNumber(merged.maxWords)} slide words)`;
  } else if (
    formatCategory === 'short_video_script' &&
    merged.minScenes &&
    merged.maxScenes &&
    merged.minDurationSeconds &&
    merged.maxDurationSeconds
  ) {
    const sceneText =
      merged.minScenes === merged.maxScenes
        ? `${merged.minScenes} scenes`
        : `${merged.minScenes}–${merged.maxScenes} scenes`;
    targetRangeHint = `${merged.minDurationSeconds}–${merged.maxDurationSeconds}s · ${sceneText} (${merged.minWords}–${merged.maxWords} spoken words)`;
  } else if (formatCategory === 'long_form_article' && merged.minSections && merged.maxSections) {
    targetRangeHint = `${formatNumber(merged.minWords)}–${formatNumber(merged.maxWords)} words (${merged.minSections}–${merged.maxSections} sections)`;
  }

  const targetLabel = contentLength === 'short' ? 'Short' : contentLength === 'long' ? 'Long' : 'Medium';

  return {
    ...merged,
    contentLength,
    formatCategory,
    platform,
    targetLabel,
    targetRangeHint,
    platformConstraintNote: platformOverride?.platformConstraintNote,
  };
}

export function resolveStudioMaxOutputTokens(input: {
  formatCategory?: ContentAssetFormatCategory | string;
  contentLength?: ContentLengthPreference | string;
  platform?: string;
  refinementAction?: ContentStudioRefinementAction | string;
}): number {
  const spec = resolveContentLengthTarget(input);
  let tokens = spec.maxOutputTokens;

  if (input.refinementAction === 'shorten') {
    tokens = Math.max(1500, Math.round(tokens * 0.85));
  } else if (input.refinementAction === 'expand') {
    tokens = Math.min(8192, Math.max(tokens, Math.round(tokens * 1.25)));
  } else if (input.refinementAction === 'alternative_hooks') {
    tokens = Math.min(2400, tokens);
  }

  return Math.max(1200, Math.min(8192, Math.round(tokens)));
}

export function formatLengthOptionLabel(
  contentLength: ContentLengthPreference,
  formatCategory: ContentAssetFormatCategory,
  platform?: string,
): string {
  const spec = resolveContentLengthTarget({ contentLength, formatCategory, platform });
  return `${spec.targetLabel} — ${spec.targetRangeHint}`;
}

export function buildStudioLengthPromptInstruction(input: {
  formatCategory?: ContentAssetFormatCategory | string;
  contentLength?: ContentLengthPreference | string;
  platform?: string;
}): string {
  const spec = resolveContentLengthTarget(input);
  const lines = [
    `Selected Length: ${spec.targetLabel.toUpperCase()} (${spec.targetRangeHint}) for ${spec.formatCategory} on ${spec.platform}.`,
    `Structural Target: ${spec.structuralRule}`,
    `Depth Expectation: ${spec.depthExpectation}`,
  ];
  if (spec.formatCategory === 'long_form_article') {
    const perSectionRange =
      spec.contentLength === 'short'
        ? '130–170'
        : spec.contentLength === 'long'
          ? '240–300'
          : '180–230';
    const sectionParagraphs =
      spec.contentLength === 'short'
        ? '1–2'
        : spec.contentLength === 'long'
          ? '2–4'
          : '2–3';
    lines.push(
      `Long-Form Allocation: Populate ${spec.minSections ?? 4}–${spec.maxSections ?? 5} distinct articleSections items (never collapse them into mainCopy) with ~${perSectionRange} words and ${sectionParagraphs} substantive paragraphs per section body so total article words comfortably reach ${spec.minWords}–${spec.maxWords}.`,
    );
  }
  if (spec.platformConstraintNote) {
    lines.push(`Platform Note: ${spec.platformConstraintNote}`);
  }
  lines.push(
    'Quality & Grounding Rules: Meet this length through concrete sub-points, verified brand specifics, and practical reasoning — NEVER pad with fluff or repetition, and NEVER invent stats, testimonials, pricing, or capabilities. Count copy fields only (exclude hashtags, alternativeHooks, visualDirection, and metadata).',
  );
  return lines.join(' ');
}

export function buildStudioRefineLengthInstruction(input: {
  formatCategory?: ContentAssetFormatCategory | string;
  contentLength?: ContentLengthPreference | string;
  platform?: string;
  refinementAction?: ContentStudioRefinementAction | string;
}): string {
  const spec = resolveContentLengthTarget(input);
  const action = input.refinementAction;

  if (action === 'expand') {
    if (spec.formatCategory === 'long_form_article') {
      const perSectionRange =
        spec.contentLength === 'short'
          ? '130–170'
          : spec.contentLength === 'long'
            ? '240–300'
            : '180–230';
      const sectionParagraphs =
        spec.contentLength === 'short'
          ? '1–2'
          : spec.contentLength === 'long'
            ? '2–4'
            : '2–3';
      return `Refinement Length Mode (EXPAND): Expand this long-form article to reach ${spec.targetRangeHint} (${spec.minWords}–${spec.maxWords} total words across ${spec.minSections ?? 4}–${spec.maxSections ?? 5} articleSections). Preserve the existing title, thesis, and strong existing sections; deepen every articleSections item into ${sectionParagraphs} well-developed paragraphs (~${perSectionRange} words per section) using concrete reasoning, verified buyer objections/trade-offs, and practical steps, and add distinct new articleSections up to ${spec.maxSections ?? 5} sections if currently below target. Keep structured articleSections populated—never flatten sections into mainCopy, never pad with fluff/repetition, and never invent unverified facts.`;
    }
    return `Refinement Length Mode (EXPAND): Substantially deepen and expand the existing draft (~40–60% deeper, reaching at least ${spec.targetRangeHint} when applicable) with concrete tactical steps, nuanced examples, or structured sections/slides/scenes grounded strictly in verified brand context. Never pad with repetition or invent unverified facts.`;
  }
  if (action === 'shorten') {
    return 'Refinement Length Mode (SHORTEN): Condense the existing draft tightly (~30–50% shorter) while keeping the core opening hook, verified proof points, and CTA intact.';
  }
  if (action === 'regenerate' || action === 'adapt_platform') {
    return buildStudioLengthPromptInstruction(input);
  }
  return `Preserve the existing draft's overall ${spec.targetLabel} depth (${spec.targetRangeHint}) unless refinementInstructions explicitly asks to change length. Keep all verified brand facts accurate.`;
}

export function countWords(text: unknown): number {
  if (typeof text !== 'string') return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

function isIncludedInText(haystack: string, needle: string): boolean {
  const h = haystack.trim().toLowerCase();
  const n = needle.trim().toLowerCase();
  if (!n) return true;
  if (!h) return false;
  return h.includes(n);
}

function parseDurationHintSeconds(hint: unknown): number {
  if (typeof hint !== 'string') return 0;
  const cleaned = hint.trim().toLowerCase();
  if (!cleaned) return 0;
  const rangeMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*[-–to]+\s*(\d+(?:\.\d+)?)\s*s?/);
  if (rangeMatch) {
    const low = Number(rangeMatch[1]);
    const high = Number(rangeMatch[2]);
    if (Number.isFinite(low) && Number.isFinite(high) && high >= low) {
      return (low + high) / 2;
    }
  }
  const singleMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*(m|min|s|sec)?/);
  if (singleMatch) {
    const num = Number(singleMatch[1]);
    if (Number.isFinite(num) && num > 0) {
      const unit = singleMatch[2] ?? 's';
      return unit.startsWith('m') ? num * 60 : num;
    }
  }
  return 0;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Counts actual words in relevant copy fields only.
 * Strictly excludes metadata, alternativeHooks, hashtags, visualDirection,
 * adaptationNotes, suppliedFactsUsed, missingContextNotes, researchCaveat,
 * slide visualCue, and video scene visual direction.
 */
export function measureContentAssetLength(
  rawBody: Partial<ContentAssetBody> | Record<string, unknown> | null | undefined,
  formatCategory: ContentAssetFormatCategory,
): ContentLengthMeasurement {
  const body = asRecord(rawBody) ?? {};
  const hook = typeof body.hook === 'string' ? body.hook.trim() : '';
  const mainCopy = typeof body.mainCopy === 'string' ? body.mainCopy.trim() : '';
  const cta = typeof body.cta === 'string' ? body.cta.trim() : '';

  if (formatCategory === 'carousel') {
    const rawSlides = Array.isArray(body.carouselSlides) ? body.carouselSlides : [];
    let slideCount = 0;
    let slideWordCount = 0;
    for (const item of rawSlides) {
      const slide = asRecord(item);
      if (!slide) continue;
      const headline = typeof slide.headline === 'string' ? slide.headline.trim() : '';
      const slideBody = typeof slide.body === 'string' ? slide.body.trim() : '';
      if (!headline && !slideBody) continue;
      slideCount += 1;
      slideWordCount += countWords(headline) + countWords(slideBody);
    }

    // If model failed to populate slides and wrote mainCopy instead, surface slideCount=0 and fallback wordCount
    const captionWords =
      countWords(mainCopy) +
      (hook && !isIncludedInText(mainCopy, hook) ? countWords(hook) : 0) +
      (cta && !isIncludedInText(mainCopy, cta) ? countWords(cta) : 0);

    return {
      wordCount: slideCount > 0 ? slideWordCount : captionWords,
      slideCount,
      slideWordCount,
    };
  }

  if (formatCategory === 'short_video_script') {
    const vs = asRecord(body.videoScript);
    const rawScenes = vs && Array.isArray(vs.scenes) ? vs.scenes : [];
    let sceneCount = 0;
    let dialogueWordCount = 0;
    let parsedDurationSec = 0;

    const vsHook = vs && typeof vs.hook === 'string' ? vs.hook.trim() : '';
    const vsCta = vs && typeof vs.cta === 'string' ? vs.cta.trim() : '';
    const effectiveHook = vsHook || hook;
    const effectiveCta = vsCta || cta;

    for (const item of rawScenes) {
      const scene = asRecord(item);
      if (!scene) continue;
      const dialogue = typeof scene.dialogue === 'string' ? scene.dialogue.trim() : '';
      const visual = typeof scene.visual === 'string' ? scene.visual.trim() : '';
      if (!dialogue && !visual) continue;
      sceneCount += 1;
      dialogueWordCount += countWords(dialogue);
      parsedDurationSec += parseDurationHintSeconds(scene.durationHint);
    }

    const joinedDialogue = rawScenes
      .map((s) => {
        const rec = asRecord(s);
        return rec && typeof rec.dialogue === 'string' ? rec.dialogue : '';
      })
      .join(' ');

    if (effectiveHook && !isIncludedInText(joinedDialogue, effectiveHook)) {
      dialogueWordCount += countWords(effectiveHook);
    }
    if (effectiveCta && !isIncludedInText(joinedDialogue, effectiveCta)) {
      dialogueWordCount += countWords(effectiveCta);
    }

    // Fallback if model put script into mainCopy instead of videoScript.scenes
    const effectiveWords =
      dialogueWordCount > 0
        ? dialogueWordCount
        : countWords(mainCopy) +
          (hook && !isIncludedInText(mainCopy, hook) ? countWords(hook) : 0) +
          (cta && !isIncludedInText(mainCopy, cta) ? countWords(cta) : 0);

    const speechBasedDuration = Math.round(effectiveWords / 2.4);
    const estimatedDurationSeconds =
      parsedDurationSec > 0
        ? Math.round(Math.max(parsedDurationSec, speechBasedDuration * 0.8))
        : speechBasedDuration;

    return {
      wordCount: effectiveWords,
      sceneCount,
      dialogueWordCount,
      estimatedDurationSeconds,
    };
  }

  if (formatCategory === 'long_form_article') {
    const rawSections = Array.isArray(body.articleSections) ? body.articleSections : [];
    let sectionCount = 0;
    let sectionWords = 0;
    const sectionCombinedText: string[] = [];

    for (const item of rawSections) {
      const sec = asRecord(item);
      if (!sec) continue;
      const heading = typeof sec.heading === 'string' ? sec.heading.trim() : '';
      const secBody = typeof sec.body === 'string' ? sec.body.trim() : '';
      if (!heading && !secBody) continue;
      sectionCount += 1;
      sectionWords += countWords(heading) + countWords(secBody);
      sectionCombinedText.push(`${heading} ${secBody}`);
    }

    const combinedBody = `${mainCopy}\n${sectionCombinedText.join('\n')}`;
    const totalWords =
      countWords(mainCopy) +
      sectionWords +
      (hook && !isIncludedInText(combinedBody, hook) ? countWords(hook) : 0) +
      (cta && !isIncludedInText(combinedBody, cta) ? countWords(cta) : 0);

    return {
      wordCount: totalWords,
      sectionCount,
    };
  }

  // social_post, educational_post, promotional_post, story_post, platform_adaptation
  const totalWords =
    countWords(mainCopy) +
    (hook && !isIncludedInText(mainCopy, hook) ? countWords(hook) : 0) +
    (cta && !isIncludedInText(mainCopy, cta) ? countWords(cta) : 0);

  return {
    wordCount: totalWords,
  };
}

export function evaluateContentLengthCompliance(
  rawBody: Partial<ContentAssetBody> | Record<string, unknown> | null | undefined,
  options: {
    formatCategory?: ContentAssetFormatCategory | string;
    contentLength?: ContentLengthPreference | string;
    platform?: string;
  },
): ContentLengthEvaluation {
  const spec = resolveContentLengthTarget(options);
  const measured = measureContentAssetLength(rawBody, spec.formatCategory);

  let status: ContentLengthComplianceStatus = 'within_target';
  let needsExpansion = false;
  let notice: string | undefined;

  if (spec.formatCategory === 'carousel') {
    const slideCount = measured.slideCount ?? 0;
    const minSlides = spec.minSlides ?? 4;
    if (measured.wordCount < spec.softMinWords || slideCount < minSlides) {
      status = 'substantially_short';
      needsExpansion = true;
      notice = `Generated ${slideCount} slides (${measured.wordCount} slide words), shorter than the ${spec.targetLabel} target (${spec.targetRangeHint}).`;
    } else if (measured.wordCount < spec.minWords) {
      status = 'slightly_short';
    } else if (measured.wordCount > spec.softMaxWords) {
      status = 'above_target';
    }
  } else if (spec.formatCategory === 'short_video_script') {
    const sceneCount = measured.sceneCount ?? 0;
    const minScenes = spec.minScenes ?? 3;
    const duration = measured.estimatedDurationSeconds ?? 0;
    const softMinDuration = Math.round((spec.minDurationSeconds ?? 15) * 0.75);
    if (
      measured.wordCount < spec.softMinWords ||
      sceneCount < minScenes ||
      duration < softMinDuration
    ) {
      status = 'substantially_short';
      needsExpansion = true;
      notice = `Generated ${sceneCount} scenes (~${duration}s, ${measured.wordCount} spoken words), shorter than the ${spec.targetLabel} target (${spec.targetRangeHint}).`;
    } else if (measured.wordCount < spec.minWords) {
      status = 'slightly_short';
    } else if (measured.wordCount > spec.softMaxWords) {
      status = 'above_target';
    }
  } else if (spec.formatCategory === 'long_form_article') {
    const sectionCount = measured.sectionCount ?? 0;
    const minSections = spec.minSections ?? 3;
    if (measured.wordCount < spec.softMinWords || (sectionCount > 0 && sectionCount < minSections && measured.wordCount < spec.minWords)) {
      status = 'substantially_short';
      needsExpansion = true;
      notice = `Generated ${formatNumber(measured.wordCount)} words (${sectionCount} sections), shorter than the ${spec.targetLabel} article target (${spec.targetRangeHint}).`;
    } else if (measured.wordCount < spec.minWords) {
      status = 'slightly_short';
    } else if (measured.wordCount > spec.softMaxWords) {
      status = 'above_target';
    }
  } else {
    if (measured.wordCount < spec.softMinWords) {
      status = 'substantially_short';
      needsExpansion = true;
      notice = `Generated ${formatNumber(measured.wordCount)} words, shorter than your ${spec.targetLabel} target (${spec.targetRangeHint}).`;
    } else if (measured.wordCount < spec.minWords) {
      status = 'slightly_short';
    } else if (measured.wordCount > spec.softMaxWords) {
      status = 'above_target';
    }
  }

  let summary = `${formatNumber(measured.wordCount)} words (target ${spec.targetRangeHint})`;
  if (spec.formatCategory === 'carousel') {
    summary = `${measured.slideCount ?? 0} slides · ${formatNumber(measured.wordCount)} words (target ${spec.targetRangeHint})`;
  } else if (spec.formatCategory === 'short_video_script') {
    summary = `${measured.sceneCount ?? 0} scenes · ~${measured.estimatedDurationSeconds ?? 0}s · ${formatNumber(measured.wordCount)} spoken words (target ${spec.targetRangeHint})`;
  } else if (spec.formatCategory === 'long_form_article') {
    summary = `${formatNumber(measured.wordCount)} words · ${measured.sectionCount ?? 0} sections (target ${spec.targetRangeHint})`;
  }

  return {
    ...measured,
    contentLength: spec.contentLength,
    formatCategory: spec.formatCategory,
    platform: spec.platform,
    targetMinWords: spec.minWords,
    targetMaxWords: spec.maxWords,
    softMinWords: spec.softMinWords,
    softMaxWords: spec.softMaxWords,
    targetMinSlides: spec.minSlides,
    targetMaxSlides: spec.maxSlides,
    targetMinScenes: spec.minScenes,
    targetMaxScenes: spec.maxScenes,
    targetMinSections: spec.minSections,
    targetMaxSections: spec.maxSections,
    targetMinDurationSeconds: spec.minDurationSeconds,
    targetMaxDurationSeconds: spec.maxDurationSeconds,
    targetRangeHint: spec.targetRangeHint,
    status,
    meetsTarget: status === 'within_target' || status === 'slightly_short',
    needsExpansion,
    summary,
    ...(notice ? { notice } : {}),
  };
}
