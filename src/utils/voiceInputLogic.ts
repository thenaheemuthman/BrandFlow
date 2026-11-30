import type { VoiceFieldContext, VoiceInsertionMode } from '../types/brand.ts';

export const DEFAULT_MAX_VOICE_DURATION_SECONDS = 180; // 3 minutes
export const DEFAULT_MAX_VOICE_AUDIO_BYTES = 3 * 1024 * 1024; // 3 MB raw audio (~4 MB base64, safely under Vercel 4.5 MB limit)
export const MAX_VOICE_REFINEMENT_PROMPT_LENGTH = 12_000;
export const VOICE_NO_SPEECH_SENTINEL = '[NO_SPEECH]';

export const SUPPORTED_VOICE_MIME_TYPES: readonly string[] = [
  'audio/webm',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/flac',
];

export const PREFERRED_RECORDER_MIME_TYPES: readonly string[] = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
  'audio/wav',
];

/**
 * Strips codec parameters (e.g. `audio/webm;codecs=opus` -> `audio/webm`)
 * and normalizes casing for server validation and Gemini inlineData.
 */
export function normalizeAudioMimeType(rawMimeType: string): string {
  const base = rawMimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (base === 'audio/m4a' || base === 'audio/x-m4a') return 'audio/mp4';
  if (base === 'audio/mp3') return 'audio/mpeg';
  if (base === 'audio/x-wav') return 'audio/wav';
  return base;
}

export function isSupportedAudioMimeType(rawMimeType: string): boolean {
  const base = rawMimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!base) return false;
  return (
    (SUPPORTED_VOICE_MIME_TYPES as readonly string[]).includes(base) ||
    (SUPPORTED_VOICE_MIME_TYPES as readonly string[]).includes(normalizeAudioMimeType(base))
  );
}

export interface MediaRecorderSupportChecker {
  isTypeSupported?: (mimeType: string) => boolean;
}

export function selectSupportedAudioMimeType(
  mediaRecorderCtor?: MediaRecorderSupportChecker | null,
): string | null {
  if (!mediaRecorderCtor) return null;
  if (typeof mediaRecorderCtor.isTypeSupported !== 'function') {
    return 'audio/webm';
  }
  for (const candidate of PREFERRED_RECORDER_MIME_TYPES) {
    try {
      if (mediaRecorderCtor.isTypeSupported(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore browser quirks on unsupported codec strings
    }
  }
  return '';
}

export function isBrowserVoiceCaptureSupported(env?: {
  hasMediaDevices?: boolean;
  hasGetUserMedia?: boolean;
  hasMediaRecorder?: boolean;
  isSecureContext?: boolean;
}): { supported: boolean; reason?: string } {
  const hasWindow = typeof window !== 'undefined';
  const hasNavigator = typeof navigator !== 'undefined';
  const isSecureContext =
    env?.isSecureContext ??
    (hasWindow ? Boolean(window.isSecureContext) : true);
  const hasMediaDevices =
    env?.hasMediaDevices ??
    (hasNavigator && typeof navigator.mediaDevices === 'object' && navigator.mediaDevices !== null);
  const hasGetUserMedia =
    env?.hasGetUserMedia ??
    (hasMediaDevices &&
      hasNavigator &&
      typeof navigator.mediaDevices.getUserMedia === 'function');
  const hasMediaRecorder =
    env?.hasMediaRecorder ?? typeof MediaRecorder !== 'undefined';

  if (!isSecureContext) {
    return {
      supported: false,
      reason: 'Voice recording requires a secure HTTPS connection.',
    };
  }
  if (!hasMediaDevices || !hasGetUserMedia) {
    return {
      supported: false,
      reason: 'This browser does not support microphone capture.',
    };
  }
  if (!hasMediaRecorder) {
    return {
      supported: false,
      reason: 'This browser does not support audio recording (MediaRecorder unavailable).',
    };
  }
  return { supported: true };
}

export function formatRecordingDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Computes a normalized 0..1 audio level from time-domain PCM byte samples
 * returned by AnalyserNode.getByteTimeDomainData (centered at 128).
 */
export function computeNormalizedAudioLevel(samples: ArrayLike<number>): number {
  if (!samples || samples.length === 0) return 0;
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const centered = (samples[i] - 128) / 128;
    sumSquares += centered * centered;
  }
  const rms = Math.sqrt(sumSquares / samples.length);
  // Amplify subtle voice levels gently while capping at 1
  return Math.min(1, Math.max(0, rms * 2.8));
}

export interface MicrophoneEnvironmentSnapshot {
  isSecureContext: boolean;
  hasMediaDevices: boolean;
  hasGetUserMedia: boolean;
  hasMediaRecorder: boolean;
  isInIframe: boolean;
  permissionsPolicyAllowsMicrophone: boolean | null;
}

export interface MicrophonePermissionDiagnostics extends MicrophoneEnvironmentSnapshot {
  permissionState: PermissionState | 'unsupported' | 'unknown';
  errorName: string | null;
  errorMessage: string | null;
}

interface DocumentWithPolicies {
  permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
  featurePolicy?: { allowsFeature?: (feature: string) => boolean };
}

/**
 * Inspects browser microphone capabilities and iframe / Permissions-Policy state
 * synchronously without triggering any permission prompts or accessing audio.
 */
export function detectMicrophoneEnvironment(overrides?: Partial<MicrophoneEnvironmentSnapshot>): MicrophoneEnvironmentSnapshot {
  const hasWindow = typeof window !== 'undefined';
  const hasNavigator = typeof navigator !== 'undefined';
  const hasDocument = typeof document !== 'undefined';

  let detectedIframe = false;
  if (hasWindow) {
    try {
      detectedIframe = window.self !== window.top;
    } catch {
      // Cross-origin access to window.top throws SecurityError, which confirms iframe embedding
      detectedIframe = true;
    }
  }

  let policyAllows: boolean | null = null;
  if (hasDocument) {
    const policyDoc = document as unknown as DocumentWithPolicies;
    const policyApi = policyDoc.permissionsPolicy ?? policyDoc.featurePolicy;
    if (policyApi && typeof policyApi.allowsFeature === 'function') {
      try {
        policyAllows = Boolean(policyApi.allowsFeature('microphone'));
      } catch {
        policyAllows = null;
      }
    }
  }

  const hasMediaDevices =
    overrides?.hasMediaDevices ??
    (hasNavigator && typeof navigator.mediaDevices === 'object' && navigator.mediaDevices !== null);
  const hasGetUserMedia =
    overrides?.hasGetUserMedia ??
    (hasMediaDevices &&
      hasNavigator &&
      typeof navigator.mediaDevices.getUserMedia === 'function');

  return {
    isSecureContext: overrides?.isSecureContext ?? (hasWindow ? Boolean(window.isSecureContext) : false),
    hasMediaDevices,
    hasGetUserMedia,
    hasMediaRecorder: overrides?.hasMediaRecorder ?? typeof MediaRecorder !== 'undefined',
    isInIframe: overrides?.isInIframe ?? detectedIframe,
    permissionsPolicyAllowsMicrophone:
      overrides?.permissionsPolicyAllowsMicrophone !== undefined
        ? overrides.permissionsPolicyAllowsMicrophone
        : policyAllows,
  };
}

/**
 * Collects safe, non-sensitive microphone diagnostics (never logs audio, API keys, or PII).
 * Note: Only call `permissions.query()` for passive diagnostics AFTER a request or failure —
 * never use permission status to block calling `navigator.mediaDevices.getUserMedia()`.
 */
export async function collectMicrophoneDiagnostics(options?: {
  error?: unknown;
  env?: Partial<MicrophoneEnvironmentSnapshot>;
  queryPermission?: () => Promise<{ state: PermissionState }>;
}): Promise<MicrophonePermissionDiagnostics> {
  const env = detectMicrophoneEnvironment(options?.env);
  let permissionState: PermissionState | 'unsupported' | 'unknown' = 'unsupported';

  try {
    if (options?.queryPermission) {
      const status = await options.queryPermission();
      permissionState = status.state;
    } else if (
      typeof navigator !== 'undefined' &&
      navigator.permissions &&
      typeof navigator.permissions.query === 'function'
    ) {
      const status = await navigator.permissions.query({
        name: 'microphone' as PermissionName,
      });
      permissionState = status.state;
    }
  } catch {
    permissionState = 'unknown';
  }

  const errObj =
    options?.error && typeof options.error === 'object'
      ? (options.error as { name?: unknown; message?: unknown })
      : null;
  const errorName =
    typeof errObj?.name === 'string' && errObj.name.trim()
      ? errObj.name.trim()
      : options?.error instanceof Error && options.error.name
        ? options.error.name
        : null;
  const errorMessage =
    typeof errObj?.message === 'string' && errObj.message.trim()
      ? errObj.message.trim()
      : options?.error instanceof Error && options.error.message
        ? options.error.message
        : options?.error != null
          ? String(options.error)
          : null;

  return {
    ...env,
    permissionState,
    errorName,
    errorMessage,
  };
}

export interface ClassifiedMicError {
  code:
    | 'permissions_policy_blocked'
    | 'permission_denied'
    | 'no_microphone'
    | 'device_in_use'
    | 'unsupported'
    | 'recording_failed';
  message: string;
}

export function classifyMicrophoneError(
  err: unknown,
  context?: {
    isInIframe?: boolean;
    permissionsPolicyAllowsMicrophone?: boolean | null;
  },
): ClassifiedMicError {
  const errObj =
    err && typeof err === 'object' ? (err as { name?: unknown; message?: unknown }) : null;
  const name =
    typeof errObj?.name === 'string'
      ? errObj.name
      : err instanceof Error
        ? err.name
        : '';
  const msg =
    typeof errObj?.message === 'string'
      ? errObj.message
      : err instanceof Error
        ? err.message
        : String(err ?? '');

  const policyExplicitlyBlocked =
    context?.permissionsPolicyAllowsMicrophone === false ||
    /permissions?\s*policy|feature\s*policy|not allowed in this document|disallowed by permissions/i.test(
      msg,
    );

  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    /permission\s*denied|not\s*allowed|denied\s*permission/i.test(msg)
  ) {
    if (policyExplicitlyBlocked) {
      return {
        code: 'permissions_policy_blocked',
        message:
          'Microphone access is blocked by the embedded preview frame permissions policy. Reload the preview or open BrandFlow AI directly in a standalone Chrome tab to allow microphone access.',
      };
    }

    if (context?.isInIframe) {
      return {
        code: 'permission_denied',
        message:
          'Microphone access was denied. If Chrome did not show a permission prompt inside this embedded preview, reload the preview or open BrandFlow AI directly in a new Chrome tab and allow microphone access.',
      };
    }

    return {
      code: 'permission_denied',
      message:
        'Microphone access was denied. Please allow microphone permissions for this site in your browser and OS settings, then try again.',
    };
  }

  if (
    name === 'NotFoundError' ||
    name === 'DevicesNotFoundError' ||
    /requested device not found|no\s*audio\s*input|no\s*microphone/i.test(msg)
  ) {
    return {
      code: 'no_microphone',
      message:
        'No microphone was detected on this device. Connect a microphone and try again.',
    };
  }

  if (
    name === 'NotReadableError' ||
    name === 'TrackStartError' ||
    /could not start audio source|device in use|hardware error/i.test(msg)
  ) {
    return {
      code: 'device_in_use',
      message:
        'Your microphone is currently in use by another application or could not be accessed.',
    };
  }

  if (
    name === 'NotSupportedError' ||
    name === 'SecurityError' ||
    /not\s*supported|mediarecorder|secure\s*context/i.test(msg)
  ) {
    return {
      code: 'unsupported',
      message: 'Voice recording is not supported in this browser or context.',
    };
  }

  return {
    code: 'recording_failed',
    message: 'Unable to start or complete audio recording. Please try again.',
  };
}

export interface InsertVoiceTranscriptInput {
  currentValue: string;
  transcript: string;
  mode: VoiceInsertionMode;
  selectionStart?: number | null;
  selectionEnd?: number | null;
}

export interface InsertVoiceTranscriptResult {
  nextValue: string;
  nextCursorPosition: number;
  changed: boolean;
}

/**
 * Pure, predictable text insertion helper for voice transcripts.
 * - `replace`: replaces entire field value with trimmed transcript.
 * - `add`: appends transcript cleanly to existing text without erasing it.
 * - `cursor`: inserts transcript at exact tracked cursor selection with smart spacing.
 */
export function insertVoiceTranscript(
  input: InsertVoiceTranscriptInput,
): InsertVoiceTranscriptResult {
  const incoming = input.transcript.trim();
  const existing = input.currentValue ?? '';

  if (!incoming) {
    return {
      nextValue: existing,
      nextCursorPosition: existing.length,
      changed: false,
    };
  }

  if (input.mode === 'replace' || existing.trim().length === 0) {
    return {
      nextValue: incoming,
      nextCursorPosition: incoming.length,
      changed: incoming !== existing,
    };
  }

  if (input.mode === 'cursor') {
    const rawStart =
      typeof input.selectionStart === 'number' && Number.isFinite(input.selectionStart)
        ? Math.max(0, Math.min(existing.length, Math.floor(input.selectionStart)))
        : existing.length;
    const rawEnd =
      typeof input.selectionEnd === 'number' && Number.isFinite(input.selectionEnd)
        ? Math.max(rawStart, Math.min(existing.length, Math.floor(input.selectionEnd)))
        : rawStart;

    const before = existing.slice(0, rawStart);
    const after = existing.slice(rawEnd);

    const needsLeadingSpace =
      before.length > 0 && !/[\s(\[{'"“‘-]$/.test(before);
    const needsTrailingSpace =
      after.length > 0 && !/^[\s.,!?;:)\]}'"”’-]/.test(after);

    const prefix = needsLeadingSpace ? ' ' : '';
    const suffix = needsTrailingSpace ? ' ' : '';
    const nextValue = `${before}${prefix}${incoming}${suffix}${after}`;
    const nextCursorPosition = before.length + prefix.length + incoming.length;

    return {
      nextValue,
      nextCursorPosition,
      changed: nextValue !== existing,
    };
  }

  // Default `add` mode: append cleanly while preserving existing formatting
  const endsWithNewline = /\n\s*$/.test(existing);
  const endsWithWhitespace = /\s$/.test(existing);
  const hasMultipleParagraphs = existing.includes('\n') || incoming.includes('\n');

  let separator: string;
  if (endsWithNewline) {
    separator = '';
  } else if (hasMultipleParagraphs) {
    separator = '\n\n';
  } else if (endsWithWhitespace) {
    separator = '';
  } else {
    separator = ' ';
  }

  const nextValue = `${existing}${separator}${incoming}`;
  return {
    nextValue,
    nextCursorPosition: nextValue.length,
    changed: nextValue !== existing,
  };
}

export interface AudioValidationLimits {
  maxBytes?: number;
  maxDurationSeconds?: number;
}

export function validateAudioPayloadMetadata(
  params: {
    byteLength: number;
    mimeType: string;
    durationSeconds: number;
  },
  limits?: AudioValidationLimits,
): { valid: true; normalizedMimeType: string } | { valid: false; error: string } {
  const maxBytes = limits?.maxBytes ?? DEFAULT_MAX_VOICE_AUDIO_BYTES;
  const maxDurationSeconds =
    limits?.maxDurationSeconds ?? DEFAULT_MAX_VOICE_DURATION_SECONDS;

  if (!params.mimeType || !isSupportedAudioMimeType(params.mimeType)) {
    return {
      valid: false,
      error:
        'Unsupported audio format. Supported formats include WebM, MP4/M4A, OGG, WAV, MP3, AAC, and FLAC.',
    };
  }

  if (!Number.isFinite(params.byteLength) || params.byteLength <= 0) {
    return {
      valid: false,
      error: 'The recorded audio is empty. Please speak clearly and record again.',
    };
  }

  if (params.byteLength > maxBytes) {
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `Recording exceeds the ${maxMb} MB upload limit. Please record a shorter clip or split your note into two recordings.`,
    };
  }

  if (!Number.isFinite(params.durationSeconds) || params.durationSeconds <= 0) {
    return {
      valid: false,
      error: 'Recording duration must be greater than zero seconds.',
    };
  }

  if (params.durationSeconds > maxDurationSeconds) {
    return {
      valid: false,
      error: `Recording exceeds the ${formatRecordingDuration(maxDurationSeconds)} maximum length.`,
    };
  }

  return {
    valid: true,
    normalizedMimeType: normalizeAudioMimeType(params.mimeType),
  };
}

/**
 * Dedicated, independently managed Gemini Stage 1 instruction for faithful raw transcription.
 * Kept separate from BrandFlow's strategy/content prompt registry so existing prompt budgets
 * and templates remain untouched.
 */
export const VOICE_RAW_TRANSCRIPTION_INSTRUCTION = [
  'Transcribe the spoken words in this audio recording faithfully and accurately.',
  'Rules:',
  '1. Output ONLY the plain spoken transcript with accurate spelling and natural punctuation.',
  '2. Preserve all proper nouns, brand names, personal names, numbers, dates, and terminology exactly as spoken.',
  '3. Do not summarize, paraphrase, translate, answer questions, or add commentary.',
  `4. If the recording contains only silence, background noise, or no intelligible speech, output exactly ${VOICE_NO_SPEECH_SENTINEL} and nothing else.`,
].join('\n');

export const VOICE_REFINEMENT_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    refinedTranscription: {
      type: 'STRING',
      description:
        'The cleanly refined version of the speaker transcript that preserves all original meaning, facts, intent, and personal voice.',
    },
  },
  required: ['refinedTranscription'],
};

function sanitizeContextSnippet(value: string | undefined, maxChars: number): string {
  if (!value) return '';
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, maxChars);
}

export interface BuiltVoiceRefinementPrompt {
  prompt: string;
  charLength: number;
  withinLimit: boolean;
  limit: number;
}

/**
 * Builds the dedicated Stage 2 Gemini refinement prompt and measures its exact length
 * against BrandFlow's 12,000-character server prompt limit without ever silently truncating
 * the user's transcript.
 */
export function buildVoiceRefinementPrompt(params: {
  rawTranscription: string;
  fieldContext?: VoiceFieldContext;
  maxPromptLength?: number;
}): BuiltVoiceRefinementPrompt {
  const limit = params.maxPromptLength ?? MAX_VOICE_REFINEMENT_PROMPT_LENGTH;
  const raw = params.rawTranscription.trim();

  const contextLines: string[] = [];
  const brandName = sanitizeContextSnippet(params.fieldContext?.brandName, 80);
  const brandIndustry = sanitizeContextSnippet(params.fieldContext?.brandIndustry, 80);
  const moduleName = sanitizeContextSnippet(params.fieldContext?.moduleName, 80);
  const fieldLabel = sanitizeContextSnippet(params.fieldContext?.fieldLabel, 100);

  if (brandName) contextLines.push(`- Brand name (for accurate spelling only): ${brandName}`);
  if (brandIndustry) contextLines.push(`- Industry context (for terminology accuracy only): ${brandIndustry}`);
  if (moduleName) contextLines.push(`- Workspace module: ${moduleName}`);
  if (fieldLabel) contextLines.push(`- Target form field: ${fieldLabel}`);

  const contextBlock =
    contextLines.length > 0
      ? `\nOptional context (use ONLY to spell names/terms correctly; NEVER invent content from it):\n${contextLines.join('\n')}\n`
      : '';

  const prompt = [
    'You are a careful editorial transcription refiner.',
    'Refine the spoken transcript below into clean, clear, well-punctuated written text while preserving the speaker\'s exact meaning, facts, and authentic voice.',
    '',
    'STRICT REFINEMENT RULES:',
    '- Preserve original meaning, intent, factual details, numbers, dates, names, brand terminology, emphasis, and personal voice.',
    '- Remove filler words (um, uh, like, you know, basically, actually when used as filler), verbal stumbles, repeated words, false starts, and non-verbal noise tags.',
    '- Fix grammar, sentence boundaries, capitalization, punctuation, and logical paragraphing.',
    '- Smooth spoken phrasing into clear written prose without changing what the speaker meant.',
    '- NEVER invent facts, claims, statistics, examples, or extra sentences.',
    '- NEVER summarize or shorten the speaker\'s ideas unnecessarily.',
    '- NEVER inject generic marketing buzzwords, corporate fluff, or promotional copy.',
    '- NEVER alter the speaker\'s opinion, stance, or tone.',
    '- NEVER translate the language unless the speaker explicitly requested translation inside the recording.',
    '- Return JSON matching the schema with the refined text in "refinedTranscription".',
    contextBlock,
    'RAW SPOKEN TRANSCRIPT:',
    '"""',
    raw,
    '"""',
  ].join('\n');

  return {
    prompt,
    charLength: prompt.length,
    withinLimit: prompt.length <= limit,
    limit,
  };
}

export function isNoSpeechTranscript(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return true;
  if (cleaned.toUpperCase() === VOICE_NO_SPEECH_SENTINEL) return true;
  // Also guard against common bracketed silence-only outputs like [silence], (inaudible)
  if (/^[\[(]\s*(no[\s_-]*speech|silence|inaudible|background noise|blank[\s_-]*audio|music)\s*[\])]$/i.test(cleaned)) {
    return true;
  }
  return false;
}
