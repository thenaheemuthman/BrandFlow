import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVoiceTranscribeEndpoint,
  transcribeVoiceRecording,
} from './voiceTranscription.ts';
import { UserCancelledRequestError, type FetchLike } from './apiResilience.ts';
import { ClassifiedAiError } from './promptResponseParser.ts';

function makeAudioBlob(sizeBytes = 512, type = 'audio/webm'): Blob {
  return new Blob([new Uint8Array(sizeBytes).fill(65)], { type });
}

test('buildVoiceTranscribeEndpoint scopes to brand route when brandId is provided', () => {
  assert.equal(
    buildVoiceTranscribeEndpoint('22222222-2222-4222-8222-222222222222'),
    '/api/brands/22222222-2222-4222-8222-222222222222/voice/transcribe',
  );
  assert.equal(buildVoiceTranscribeEndpoint(null), '/api/voice/transcribe');
  assert.equal(buildVoiceTranscribeEndpoint('   '), '/api/voice/transcribe');
});

test('transcribeVoiceRecording sends authenticated payload and parses structured response', async () => {
  let capturedUrl = '';
  let capturedAuth = '';
  let capturedBody: Record<string, unknown> = {};

  const mockFetch: FetchLike = async (input, init) => {
    capturedUrl = String(input);
    const headers = init?.headers as Record<string, string>;
    capturedAuth = headers?.Authorization ?? '';
    capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        status: 'success',
        requestId: 'req-voice-1',
        rawTranscription: 'Um, we help teams launch faster.',
        refinedTranscription: 'We help teams launch faster.',
        transcriptionModel: 'gemini-3.5-transcribe',
        refinementModel: 'gemini-4-hydrogen',
        durationSeconds: 6,
        generatedAt: '2026-11-23T23:00:00.000Z',
        promptMetrics: {
          rawTranscriptionChars: 32,
          refinementPromptChars: 1450,
          refinementPromptLimit: 12000,
        },
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      },
    );
  };

  const result = await transcribeVoiceRecording({
    blob: makeAudioBlob(256, 'audio/webm;codecs=opus'),
    mimeType: 'audio/webm;codecs=opus',
    durationSeconds: 6,
    brandId: '22222222-2222-4222-8222-222222222222',
    fieldContext: {
      moduleName: 'Brand Foundation',
      fieldLabel: 'Mission Statement',
    },
    accessToken: 'owner-token',
    fetchImpl: mockFetch,
  });

  assert.equal(
    capturedUrl,
    '/api/brands/22222222-2222-4222-8222-222222222222/voice/transcribe',
  );
  assert.equal(capturedAuth, 'Bearer owner-token');
  assert.equal(capturedBody.mimeType, 'audio/webm');
  assert.equal(typeof capturedBody.audioBase64, 'string');
  assert.ok((capturedBody.audioBase64 as string).length > 0);
  assert.equal(result.rawTranscription, 'Um, we help teams launch faster.');
  assert.equal(result.refinedTranscription, 'We help teams launch faster.');
  assert.equal(result.requestId, 'req-voice-1');
});

test('transcribeVoiceRecording rejects empty or unsupported audio before calling fetch', async () => {
  let called = false;
  const mockFetch: FetchLike = async () => {
    called = true;
    return new Response('{}', { status: 200 });
  };

  await assert.rejects(
    () =>
      transcribeVoiceRecording({
        blob: new Blob([], { type: 'audio/webm' }),
        mimeType: 'audio/webm',
        durationSeconds: 4,
        accessToken: 'owner-token',
        fetchImpl: mockFetch,
      }),
    (err: unknown) =>
      err instanceof ClassifiedAiError && err.status === 400 && /empty/i.test(err.message),
  );
  assert.equal(called, false);

  await assert.rejects(
    () =>
      transcribeVoiceRecording({
        blob: makeAudioBlob(128, 'text/plain'),
        mimeType: 'text/plain',
        durationSeconds: 4,
        accessToken: 'owner-token',
        fetchImpl: mockFetch,
      }),
    (err: unknown) =>
      err instanceof ClassifiedAiError &&
      err.status === 400 &&
      /Unsupported audio format/i.test(err.message),
  );
  assert.equal(called, false);
});

test('transcribeVoiceRecording handles cancellation, network failure, HTML gateway page, 429 rate limit, and retry with preserved Blob', async () => {
  // 1. User cancellation
  const abortCtrl = new AbortController();
  abortCtrl.abort();
  await assert.rejects(
    () =>
      transcribeVoiceRecording({
        blob: makeAudioBlob(),
        mimeType: 'audio/webm',
        durationSeconds: 5,
        accessToken: 'owner-token',
        signal: abortCtrl.signal,
        fetchImpl: async () => new Response('{}'),
      }),
    (err: unknown) => err instanceof UserCancelledRequestError,
  );

  // 2. Network interruption preserves recording guidance
  await assert.rejects(
    () =>
      transcribeVoiceRecording({
        blob: makeAudioBlob(),
        mimeType: 'audio/webm',
        durationSeconds: 5,
        accessToken: 'owner-token',
        fetchImpl: async () => {
          throw new TypeError('Failed to fetch');
        },
      }),
    (err: unknown) =>
      err instanceof ClassifiedAiError &&
      err.errorCategory === 'network_failure' &&
      /preserved/i.test(err.message),
  );

  // 3. Gateway HTML response
  await assert.rejects(
    () =>
      transcribeVoiceRecording({
        blob: makeAudioBlob(),
        mimeType: 'audio/webm',
        durationSeconds: 5,
        accessToken: 'owner-token',
        fetchImpl: async () =>
          new Response('<!doctype html><html><body>502</body></html>', {
            status: 502,
            headers: { 'content-type': 'text/html' },
          }),
      }),
    (err: unknown) =>
      err instanceof ClassifiedAiError && err.errorCategory === 'provider_unavailable',
  );

  // 4. Rate limit 429 preserves retryAfterSeconds
  await assert.rejects(
    () =>
      transcribeVoiceRecording({
        blob: makeAudioBlob(),
        mimeType: 'audio/webm',
        durationSeconds: 5,
        accessToken: 'owner-token',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: 'AI provider rate limit reached.',
              errorCategory: 'rate_limited',
              retryAfterSeconds: 22,
            }),
            { status: 429, headers: { 'content-type': 'application/json' } },
          ),
      }),
    (err: unknown) =>
      err instanceof ClassifiedAiError &&
      err.errorCategory === 'rate_limited' &&
      err.status === 429 &&
      err.retryAfterSeconds === 22,
  );

  // 5. Retry using the exact preserved Blob succeeds after an initial 503 failure
  const preservedBlob = makeAudioBlob(300, 'audio/webm');
  let attempt = 0;
  const flakyFetch: FetchLike = async () => {
    attempt += 1;
    if (attempt === 1) {
      return new Response(
        JSON.stringify({
          error: 'AI service is temporarily busy.',
          errorCategory: 'provider_unavailable',
        }),
        { status: 503, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        status: 'success',
        requestId: 'req-retry-ok',
        rawTranscription: 'Retry worked cleanly.',
        refinedTranscription: 'Retry worked cleanly.',
        transcriptionModel: 'gemini-3.5-transcribe',
        refinementModel: 'gemini-4-hydrogen',
        durationSeconds: 5,
        generatedAt: '2026-11-23T23:01:00.000Z',
        promptMetrics: {
          rawTranscriptionChars: 21,
          refinementPromptChars: 1300,
          refinementPromptLimit: 12000,
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  await assert.rejects(
    () =>
      transcribeVoiceRecording({
        blob: preservedBlob,
        mimeType: 'audio/webm',
        durationSeconds: 5,
        accessToken: 'owner-token',
        fetchImpl: flakyFetch,
      }),
    (err: unknown) => err instanceof ClassifiedAiError && err.status === 503,
  );

  const retrySuccess = await transcribeVoiceRecording({
    blob: preservedBlob,
    mimeType: 'audio/webm',
    durationSeconds: 5,
    accessToken: 'owner-token',
    fetchImpl: flakyFetch,
  });
  assert.equal(retrySuccess.refinedTranscription, 'Retry worked cleanly.');
  assert.equal(attempt, 2);
});
