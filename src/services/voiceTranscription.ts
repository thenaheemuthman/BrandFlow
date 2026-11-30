import type {
  AiErrorCategory,
  VoiceFieldContext,
  VoiceTranscribeResponse,
} from '../types/brand.ts';
import {
  DEFAULT_MAX_VOICE_AUDIO_BYTES,
  DEFAULT_MAX_VOICE_DURATION_SECONDS,
  validateAudioPayloadMetadata,
} from '../utils/voiceInputLogic.ts';
import {
  DEFAULT_AI_CLIENT_TIMEOUT_MS,
  UserCancelledRequestError,
  formatFriendlyNetworkError,
  isTransientNetworkError,
  isUserCancelledError,
  type FetchLike,
} from './apiResilience.ts';
import { ClassifiedAiError } from './promptResponseParser.ts';

export async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = result.indexOf(',');
        const base64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
        if (!base64) {
          reject(new Error('Unable to encode audio recording.'));
          return;
        }
        resolve(base64);
      };
      reader.onerror = () => reject(new Error('Failed to read recorded audio data.'));
      reader.readAsDataURL(blob);
    });
  }

  // Fallback for Node test environments where FileReader is unavailable
  const arrayBuffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(arrayBuffer).toString('base64');
  }
  return btoa(binary);
}

export interface TranscribeVoiceRecordingParams {
  blob: Blob;
  mimeType: string;
  durationSeconds: number;
  brandId?: string | null;
  fieldContext?: VoiceFieldContext;
  accessToken: string;
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  maxBytes?: number;
  maxDurationSeconds?: number;
}

function looksLikeHtml(contentType: string | null, bodyText: string): boolean {
  if (contentType && /text\/html/i.test(contentType)) return true;
  return /^<!doctype\s+html|^<html\b/i.test(bodyText.trimStart());
}

function inferVoiceErrorCategory(
  status: number,
  parsedCategory?: unknown,
): AiErrorCategory {
  if (
    typeof parsedCategory === 'string' &&
    [
      'authentication_failure',
      'rate_limited',
      'provider_unavailable',
      'request_timeout',
      'network_failure',
      'invalid_ai_response',
      'request_cancelled',
    ].includes(parsedCategory)
  ) {
    return parsedCategory as AiErrorCategory;
  }
  if (status === 401 || status === 403) return 'authentication_failure';
  if (status === 429) return 'rate_limited';
  if (status === 504) return 'request_timeout';
  if (status === 400 || status === 413 || status === 422) return 'invalid_ai_response';
  return 'provider_unavailable';
}

export function buildVoiceTranscribeEndpoint(brandId?: string | null): string {
  const trimmed = brandId?.trim();
  if (trimmed) {
    return `/api/brands/${encodeURIComponent(trimmed)}/voice/transcribe`;
  }
  return '/api/voice/transcribe';
}

/**
 * Sends a recorded audio Blob to the authenticated server-side Gemini transcription
 * & refinement endpoint with timeout protection, AbortSignal cancellation, and
 * structured error classification.
 */
export async function transcribeVoiceRecording(
  params: TranscribeVoiceRecordingParams,
): Promise<VoiceTranscribeResponse> {
  if (!params.accessToken?.trim()) {
    throw new ClassifiedAiError(
      'Please sign in to transcribe voice recordings.',
      'authentication_failure',
      { status: 401 },
    );
  }

  const effectiveMime = params.mimeType?.trim() || params.blob.type || 'audio/webm';
  const metaCheck = validateAudioPayloadMetadata(
    {
      byteLength: params.blob.size,
      mimeType: effectiveMime,
      durationSeconds: params.durationSeconds,
    },
    {
      maxBytes: params.maxBytes ?? DEFAULT_MAX_VOICE_AUDIO_BYTES,
      maxDurationSeconds:
        params.maxDurationSeconds ?? DEFAULT_MAX_VOICE_DURATION_SECONDS,
    },
  );

  if (!metaCheck.valid) {
    throw new ClassifiedAiError(metaCheck.error, 'invalid_ai_response', { status: 400 });
  }

  if (params.signal?.aborted) {
    throw new UserCancelledRequestError();
  }

  const audioBase64 = await blobToBase64(params.blob);
  if (params.signal?.aborted) {
    throw new UserCancelledRequestError();
  }

  const fetchImpl: FetchLike = params.fetchImpl ?? (globalThis.fetch as FetchLike);
  const timeoutMs = params.timeoutMs ?? DEFAULT_AI_CLIENT_TIMEOUT_MS;
  const endpoint = buildVoiceTranscribeEndpoint(params.brandId);

  const controller = new AbortController();
  let cancelledByUser = false;
  const onExternalAbort = () => {
    cancelledByUser = true;
    controller.abort();
  };
  if (params.signal) {
    params.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.accessToken}`,
      },
      body: JSON.stringify({
        audioBase64,
        mimeType: metaCheck.normalizedMimeType,
        durationSeconds: params.durationSeconds,
        fieldContext: params.fieldContext,
      }),
      signal: controller.signal,
    });

    const bodyText = await response.text();
    const contentType = response.headers.get('content-type');

    if (looksLikeHtml(contentType, bodyText)) {
      throw new ClassifiedAiError(
        'Voice transcription service returned a temporary gateway page. Your recording is saved — click Retry.',
        'provider_unavailable',
        { status: response.status },
      );
    }

    let parsed: Record<string, unknown> | null = null;
    try {
      const json: unknown = bodyText.trim() ? JSON.parse(bodyText) : null;
      if (typeof json === 'object' && json !== null && !Array.isArray(json)) {
        parsed = json as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const message =
        typeof parsed?.error === 'string' && parsed.error.trim()
          ? parsed.error.trim()
          : `Voice transcription failed (status ${response.status}). Your recording is preserved — click Retry.`;
      const category = inferVoiceErrorCategory(response.status, parsed?.errorCategory);
      const retryAfterSeconds =
        typeof parsed?.retryAfterSeconds === 'number' && parsed.retryAfterSeconds > 0
          ? parsed.retryAfterSeconds
          : undefined;
      const requestId =
        typeof parsed?.requestId === 'string' && parsed.requestId.trim()
          ? parsed.requestId.trim()
          : undefined;
      throw new ClassifiedAiError(message, category, {
        status: response.status,
        requestId,
        retryAfterSeconds,
      });
    }

    if (
      !parsed ||
      parsed.status !== 'success' ||
      typeof parsed.rawTranscription !== 'string' ||
      typeof parsed.refinedTranscription !== 'string' ||
      !parsed.refinedTranscription.trim()
    ) {
      throw new ClassifiedAiError(
        'Voice transcription returned an incomplete response. Your recording is preserved — click Retry.',
        'invalid_ai_response',
        { status: response.status },
      );
    }

    return parsed as unknown as VoiceTranscribeResponse;
  } catch (err) {
    if (cancelledByUser || params.signal?.aborted || isUserCancelledError(err)) {
      throw new UserCancelledRequestError();
    }
    if (err instanceof ClassifiedAiError) {
      throw err;
    }
    if (isTransientNetworkError(err)) {
      throw new ClassifiedAiError(
        'Network connection was interrupted during transcription. Your recording is preserved — click Retry.',
        'network_failure',
      );
    }
    throw formatFriendlyNetworkError(err, 'ai');
  } finally {
    clearTimeout(timer);
    if (params.signal) {
      params.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
