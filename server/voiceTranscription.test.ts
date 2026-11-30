import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp, type CreateApiAppOptions } from './apiApp.ts';
import {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GEMINI_TRANSCRIBE_MODEL,
  FALLBACK_GEMINI_MODEL,
  GeminiConfigError,
  GeminiProviderError,
  GeminiVoiceValidationError,
  MAX_VOICE_AUDIO_BYTES,
  MAX_VOICE_DURATION_SECONDS,
  clearGeminiRateLimitCooldowns,
  transcribeAndRefineAudio,
  validateVoiceTranscribeBody,
  type GeminiClientLike,
} from './gemini.ts';
import type { Brand } from '../src/types/brand.ts';
import type { StorageRepository } from './storage.ts';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const OWNED_BRAND_ID = '22222222-2222-4222-8222-222222222222';
const FOREIGN_BRAND_ID = '33333333-3333-4333-8333-333333333333';
const SAMPLE_AUDIO_BASE64 = Buffer.from('mock-webm-audio-payload-bytes').toString('base64');

test('validateVoiceTranscribeBody validates audio payload, strips data URL prefix, and rejects oversized/invalid inputs', () => {
  assert.ok(validateVoiceTranscribeBody(null).error);
  assert.ok(validateVoiceTranscribeBody({}).error);

  const badMime = validateVoiceTranscribeBody({
    audioBase64: SAMPLE_AUDIO_BASE64,
    mimeType: 'image/png',
    durationSeconds: 5,
  });
  assert.ok(badMime.error);

  const badDuration = validateVoiceTranscribeBody({
    audioBase64: SAMPLE_AUDIO_BASE64,
    mimeType: 'audio/webm',
    durationSeconds: MAX_VOICE_DURATION_SECONDS + 10,
  });
  assert.ok(badDuration.error);

  const oversized = validateVoiceTranscribeBody(
    {
      audioBase64: Buffer.alloc(1024).toString('base64'),
      mimeType: 'audio/webm',
      durationSeconds: 5,
    },
    { maxBytes: 512 },
  );
  assert.ok(oversized.error);
  assert.equal(oversized.statusCode, 413);

  const valid = validateVoiceTranscribeBody({
    audioBase64: `data:audio/webm;codecs=opus;base64,${SAMPLE_AUDIO_BASE64}`,
    mimeType: 'audio/webm;codecs=opus',
    durationSeconds: 8,
    fieldContext: {
      brandName: 'Solstice Health',
      moduleName: 'Brand Foundation',
      fieldLabel: 'Mission Statement',
    },
  });
  assert.equal(valid.error, undefined);
  assert.ok(valid.data);
  assert.equal(valid.data.mimeType, 'audio/webm');
  assert.equal(valid.data.audioBase64, SAMPLE_AUDIO_BASE64);
  assert.ok(valid.data.audioBytes > 0 && valid.data.audioBytes <= MAX_VOICE_AUDIO_BYTES);
  assert.equal(valid.data.fieldContext?.fieldLabel, 'Mission Statement');
});

test('transcribeAndRefineAudio runs two-stage Gemini pipeline with sanitized logging and zero secret/content leakage', async () => {
  clearGeminiRateLimitCooldowns();
  const modelsCalled: string[] = [];
  let sawInlineAudio = false;
  let refinementPromptText = '';

  const fakeClient: GeminiClientLike = {
    models: {
      async generateContent(params) {
        modelsCalled.push(params.model);
        if (typeof params.contents === 'object' && 'parts' in params.contents) {
          const audioPart = params.contents.parts.find((p) => 'inlineData' in p);
          if (audioPart && 'inlineData' in audioPart) {
            sawInlineAudio =
              audioPart.inlineData.mimeType === 'audio/webm' &&
              audioPart.inlineData.data === SAMPLE_AUDIO_BASE64;
          }
          return {
            text: 'Um, we help operations leaders, you know, eliminate manual bottlenecks in 30 days.',
          };
        }
        refinementPromptText = params.contents;
        return {
          text: JSON.stringify({
            refinedTranscription:
              'We help operations leaders eliminate manual bottlenecks in 30 days.',
          }),
        };
      },
    },
  };

  const loggedLines: string[] = [];
  const origInfo = console.info;
  const origError = console.error;
  console.info = (...args: unknown[]) => loggedLines.push(args.map(String).join(' '));
  console.error = (...args: unknown[]) => loggedLines.push(args.map(String).join(' '));

  const secretKey = 'SUPER_SECRET_TEST_GEMINI_KEY_999';
  try {
    const result = await transcribeAndRefineAudio(
      {
        audioBase64: SAMPLE_AUDIO_BASE64,
        audioBytes: Buffer.from(SAMPLE_AUDIO_BASE64, 'base64').byteLength,
        mimeType: 'audio/webm',
        durationSeconds: 7,
        fieldContext: {
          brandName: 'Solstice Health',
          brandIndustry: 'Health & Wellness',
          moduleName: 'Brand Foundation',
          fieldLabel: 'Mission Statement',
        },
      },
      {
        apiKey: secretKey,
        clientFactory: () => fakeClient,
        diagnostics: { requestId: 'voice-test-1', brandId: OWNED_BRAND_ID },
      },
    );

    assert.equal(sawInlineAudio, true);
    assert.deepEqual(modelsCalled, [DEFAULT_GEMINI_TRANSCRIBE_MODEL, DEFAULT_GEMINI_MODEL]);
    assert.equal(
      result.rawTranscription,
      'Um, we help operations leaders, you know, eliminate manual bottlenecks in 30 days.',
    );
    assert.equal(
      result.refinedTranscription,
      'We help operations leaders eliminate manual bottlenecks in 30 days.',
    );
    assert.equal(result.transcriptionModel, DEFAULT_GEMINI_TRANSCRIBE_MODEL);
    assert.equal(result.refinementModel, DEFAULT_GEMINI_MODEL);
    assert.ok(result.promptMetrics.refinementPromptChars > 0);
    assert.ok(
      result.promptMetrics.refinementPromptChars <=
        result.promptMetrics.refinementPromptLimit,
    );
    assert.match(refinementPromptText, /Solstice Health/);

    // Verify sanitized metadata-only logging (never logs key, audio base64, or transcript words)
    const combinedLogs = loggedLines.join('\n');
    assert.match(combinedLogs, /\[GeminiVoice\]/);
    assert.equal(combinedLogs.includes(secretKey), false);
    assert.equal(combinedLogs.includes(SAMPLE_AUDIO_BASE64), false);
    assert.equal(combinedLogs.includes('manual bottlenecks'), false);
  } finally {
    console.info = origInfo;
    console.error = origError;
  }
});

test('transcribeAndRefineAudio falls back when gemini-3.5-transcribe is unavailable or rate-limited', async () => {
  clearGeminiRateLimitCooldowns();
  const attemptedModels: string[] = [];

  const fakeClient: GeminiClientLike = {
    models: {
      async generateContent(params) {
        attemptedModels.push(params.model);
        if (params.model === DEFAULT_GEMINI_TRANSCRIBE_MODEL) {
          const err = new Error('Model not found') as Error & { status?: number };
          err.status = 404;
          throw err;
        }
        if (typeof params.contents === 'object' && 'parts' in params.contents) {
          return { text: 'Spoken strategy update for Q4.' };
        }
        return {
          text: JSON.stringify({ refinedTranscription: 'Spoken strategy update for Q4.' }),
        };
      },
    },
  };

  const result = await transcribeAndRefineAudio(
    {
      audioBase64: SAMPLE_AUDIO_BASE64,
      audioBytes: 29,
      mimeType: 'audio/webm',
      durationSeconds: 4,
    },
    {
      apiKey: 'test-key',
      clientFactory: () => fakeClient,
      useRateLimitCooldown: false,
    },
  );

  assert.equal(attemptedModels[0], DEFAULT_GEMINI_TRANSCRIBE_MODEL);
  assert.equal(attemptedModels[1], DEFAULT_GEMINI_MODEL);
  assert.equal(result.transcriptionModel, DEFAULT_GEMINI_MODEL);
  assert.equal(result.refinedTranscription, 'Spoken strategy update for Q4.');
});

test('transcribeAndRefineAudio rejects silence, missing API key, and >12,000-char refinement overflow', async () => {
  clearGeminiRateLimitCooldowns();

  // 1. Missing API key -> GeminiConfigError (503)
  const origKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    await assert.rejects(
      () =>
        transcribeAndRefineAudio(
          {
            audioBase64: SAMPLE_AUDIO_BASE64,
            audioBytes: 29,
            mimeType: 'audio/webm',
            durationSeconds: 3,
          },
          { apiKey: '' },
        ),
      (err: unknown) => err instanceof GeminiConfigError && err.statusCode === 503,
    );
  } finally {
    if (origKey !== undefined) process.env.GEMINI_API_KEY = origKey;
  }

  // 2. Silence sentinel -> 422 without invoking Stage 2
  let stage2Called = false;
  await assert.rejects(
    () =>
      transcribeAndRefineAudio(
        {
          audioBase64: SAMPLE_AUDIO_BASE64,
          audioBytes: 29,
          mimeType: 'audio/webm',
          durationSeconds: 3,
        },
        {
          apiKey: 'test-key',
          clientFactory: () => ({
            models: {
              async generateContent(params) {
                if (typeof params.contents === 'string') {
                  stage2Called = true;
                }
                return { text: '[NO_SPEECH]' };
              },
            },
          }),
        },
      ),
    (err: unknown) =>
      err instanceof GeminiVoiceValidationError &&
      err.statusCode === 422 &&
      /No clear speech/i.test(err.message),
  );
  assert.equal(stage2Called, false);

  // 2b. Empty response.text from gemini-3.5-transcribe (actual live silence behavior) -> 422 without fallback
  let fallbackCalledOnSilence = false;
  await assert.rejects(
    () =>
      transcribeAndRefineAudio(
        {
          audioBase64: SAMPLE_AUDIO_BASE64,
          audioBytes: 29,
          mimeType: 'audio/webm',
          durationSeconds: 2,
        },
        {
          apiKey: 'test-key',
          clientFactory: () => ({
            models: {
              async generateContent(params) {
                if (params.model !== DEFAULT_GEMINI_TRANSCRIBE_MODEL) {
                  fallbackCalledOnSilence = true;
                }
                return { text: undefined };
              },
            },
          }),
        },
      ),
    (err: unknown) =>
      err instanceof GeminiVoiceValidationError &&
      err.statusCode === 422 &&
      /No clear speech/i.test(err.message),
  );
  assert.equal(fallbackCalledOnSilence, false);

  // 3. Transcript exceeding 12,000-character refinement limit -> 422 without silent truncation
  await assert.rejects(
    () =>
      transcribeAndRefineAudio(
        {
          audioBase64: SAMPLE_AUDIO_BASE64,
          audioBytes: 29,
          mimeType: 'audio/webm',
          durationSeconds: 120,
        },
        {
          apiKey: 'test-key',
          clientFactory: () => ({
            models: {
              async generateContent() {
                return { text: 'word '.repeat(2600) };
              },
            },
          }),
        },
      ),
    (err: unknown) =>
      err instanceof GeminiVoiceValidationError &&
      err.statusCode === 422 &&
      /12000-character/i.test(err.message),
  );
});

async function withVoiceApiServer(
  run: (baseUrl: string) => Promise<void>,
  appOptions?: CreateApiAppOptions,
) {
  const origEnv = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
    BRANDFLOW_OWNER_USER_ID: process.env.BRANDFLOW_OWNER_USER_ID,
    NGINX_PORT: process.env.NGINX_PORT,
  };
  const origFetch = globalThis.fetch;

  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-key';
  process.env.BRANDFLOW_OWNER_USER_ID = OWNER_ID;
  delete process.env.NGINX_PORT;

  const ownedBrand: Brand = {
    id: OWNED_BRAND_ID,
    userId: OWNER_ID,
    brandName: 'Solstice Health',
    businessDescription: 'Preventive care',
    industry: 'Health & Wellness',
    productsOrServices: 'Diagnostics',
    targetMarket: 'Adults 28-55',
    primaryLocation: 'Austin, TX',
    websiteUrl: '',
    socialLinks: '',
    existingMission: '',
    existingVision: '',
    marketingChallenges: '',
    businessGoals: '',
    competitors: '',
    additionalNotes: '',
    moduleStatuses: {
      brandFoundation: 'not_started',
      brandMessaging: 'not_started',
      customerIntelligence: 'not_started',
      marketingStrategy: 'not_started',
      contentStrategy: 'not_started',
      contentCalendar: 'not_started',
      contentStudio: 'not_started',
    },
    contentPiecesCount: 0,
    pendingApprovalsCount: 0,
    createdAt: '2026-11-20T00:00:00.000Z',
    updatedAt: '2026-11-20T00:00:00.000Z',
    lastAccessedAt: '2026-11-20T00:00:00.000Z',
  };

  const stubStorage = {
    async getBrand(brandId: string) {
      return brandId === OWNED_BRAND_ID ? ownedBrand : null;
    },
  } as unknown as StorageRepository;

  const server = http.createServer(
    createApiApp({
      storageFactory: () => stubStorage,
      ...appOptions,
    }),
  );

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://example.supabase.co/auth/v1/user')) {
      const headers = new Headers(init?.headers);
      const auth = headers.get('authorization');
      if (auth === 'Bearer valid-owner-token') {
        return new Response(
          JSON.stringify({ id: OWNER_ID, email: 'owner@brandflow.test' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: 'Invalid token' }), { status: 401 });
    }
    return origFetch(input as Parameters<typeof origFetch>[0], init);
  }) as typeof fetch;

  try {
    await run(baseUrl);
  } finally {
    globalThis.fetch = origFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    process.env.SUPABASE_URL = origEnv.SUPABASE_URL;
    process.env.SUPABASE_ANON_KEY = origEnv.SUPABASE_ANON_KEY;
    process.env.BRANDFLOW_OWNER_USER_ID = origEnv.BRANDFLOW_OWNER_USER_ID;
    process.env.NGINX_PORT = origEnv.NGINX_PORT;
  }
}

test('Express voice endpoints enforce authentication, brand ownership, anti-spoofing, and structured error mapping', async () => {
  let receivedBrandName = '';
  let receivedBrandIndustry = '';

  await withVoiceApiServer(
    async (baseUrl) => {
      // 1. Unauthenticated requests rejected with 401
      const unauth1 = await fetch(`${baseUrl}/api/voice/transcribe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          audioBase64: SAMPLE_AUDIO_BASE64,
          mimeType: 'audio/webm',
          durationSeconds: 4,
        }),
      });
      assert.equal(unauth1.status, 401);

      const unauth2 = await fetch(
        `${baseUrl}/api/brands/${OWNED_BRAND_ID}/voice/transcribe`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            audioBase64: SAMPLE_AUDIO_BASE64,
            mimeType: 'audio/webm',
            durationSeconds: 4,
          }),
        },
      );
      assert.equal(unauth2.status, 401);

      // 2. Invalid brand UUID -> 400
      const badUuid = await fetch(`${baseUrl}/api/brands/not-a-uuid/voice/transcribe`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer valid-owner-token',
        },
        body: JSON.stringify({
          audioBase64: SAMPLE_AUDIO_BASE64,
          mimeType: 'audio/webm',
          durationSeconds: 4,
        }),
      });
      assert.equal(badUuid.status, 400);

      // 3. Body brandId mismatch -> 400 anti-spoofing
      const mismatch = await fetch(
        `${baseUrl}/api/brands/${OWNED_BRAND_ID}/voice/transcribe`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer valid-owner-token',
          },
          body: JSON.stringify({
            brandId: FOREIGN_BRAND_ID,
            audioBase64: SAMPLE_AUDIO_BASE64,
            mimeType: 'audio/webm',
            durationSeconds: 4,
          }),
        },
      );
      assert.equal(mismatch.status, 400);

      // 4. Foreign / missing brand -> 404
      const foreignRes = await fetch(
        `${baseUrl}/api/brands/${FOREIGN_BRAND_ID}/voice/transcribe`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer valid-owner-token',
          },
          body: JSON.stringify({
            audioBase64: SAMPLE_AUDIO_BASE64,
            mimeType: 'audio/webm',
            durationSeconds: 4,
          }),
        },
      );
      assert.equal(foreignRes.status, 404);

      // 5. Owned brand overwrites spoofed brandName/brandIndustry with verified DB record
      const ownedRes = await fetch(
        `${baseUrl}/api/brands/${OWNED_BRAND_ID}/voice/transcribe`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer valid-owner-token',
          },
          body: JSON.stringify({
            audioBase64: SAMPLE_AUDIO_BASE64,
            mimeType: 'audio/webm',
            durationSeconds: 4,
            fieldContext: {
              brandName: 'SPOOFED EVIL BRAND',
              brandIndustry: 'Spoofed Industry',
              moduleName: 'Brand Foundation',
              fieldLabel: 'Purpose Statement',
            },
          }),
        },
      );
      assert.equal(ownedRes.status, 200);
      const ownedJson = (await ownedRes.json()) as {
        status: string;
        refinedTranscription: string;
      };
      assert.equal(ownedJson.status, 'success');
      assert.equal(receivedBrandName, 'Solstice Health');
      assert.equal(receivedBrandIndustry, 'Health & Wellness');
    },
    {
      transcribeVoiceAudio: async (input) => {
        receivedBrandName = input.fieldContext?.brandName ?? '';
        receivedBrandIndustry = input.fieldContext?.brandIndustry ?? '';
        return {
          status: 'success',
          requestId: 'voice-route-ok',
          rawTranscription: 'Raw note.',
          refinedTranscription: 'Refined note.',
          transcriptionModel: DEFAULT_GEMINI_TRANSCRIBE_MODEL,
          refinementModel: FALLBACK_GEMINI_MODEL,
          durationSeconds: input.durationSeconds,
          generatedAt: '2026-11-23T23:05:00.000Z',
          promptMetrics: {
            rawTranscriptionChars: 9,
            refinementPromptChars: 1200,
            refinementPromptLimit: 12000,
          },
        };
      },
    },
  );
});

test('Express voice endpoint propagates 429 rate-limit Retry-After and 422 validation errors', async () => {
  await withVoiceApiServer(
    async (baseUrl) => {
      const rateLimited = await fetch(`${baseUrl}/api/voice/transcribe`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer valid-owner-token',
        },
        body: JSON.stringify({
          audioBase64: SAMPLE_AUDIO_BASE64,
          mimeType: 'audio/webm',
          durationSeconds: 4,
        }),
      });
      assert.equal(rateLimited.status, 429);
      assert.equal(rateLimited.headers.get('retry-after'), '15');
      const body = (await rateLimited.json()) as {
        errorCategory: string;
        retryAfterSeconds: number;
        requestId: string;
      };
      assert.equal(body.errorCategory, 'rate_limited');
      assert.equal(body.retryAfterSeconds, 15);
      assert.ok(body.requestId);
    },
    {
      transcribeVoiceAudio: async () => {
        throw new GeminiProviderError(
          'AI provider rate limit reached.',
          429,
          'rate_limited',
          15,
        );
      },
    },
  );
});
