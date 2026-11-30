import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MAX_VOICE_AUDIO_BYTES,
  DEFAULT_MAX_VOICE_DURATION_SECONDS,
  MAX_VOICE_REFINEMENT_PROMPT_LENGTH,
  VOICE_NO_SPEECH_SENTINEL,
  buildVoiceRefinementPrompt,
  classifyMicrophoneError,
  collectMicrophoneDiagnostics,
  computeNormalizedAudioLevel,
  formatRecordingDuration,
  insertVoiceTranscript,
  isBrowserVoiceCaptureSupported,
  isNoSpeechTranscript,
  isSupportedAudioMimeType,
  normalizeAudioMimeType,
  selectSupportedAudioMimeType,
  validateAudioPayloadMetadata,
} from './voiceInputLogic.ts';

test('normalizeAudioMimeType strips codec parameters and normalizes aliases', () => {
  assert.equal(normalizeAudioMimeType('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMimeType('AUDIO/MP4; codecs=mp4a.40.2'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('audio/m4a'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('audio/x-m4a'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('audio/mp3'), 'audio/mpeg');
  assert.equal(normalizeAudioMimeType('audio/x-wav'), 'audio/wav');
  assert.equal(isSupportedAudioMimeType('audio/webm;codecs=opus'), true);
  assert.equal(isSupportedAudioMimeType('audio/ogg'), true);
  assert.equal(isSupportedAudioMimeType('video/mp4'), false);
  assert.equal(isSupportedAudioMimeType('text/plain'), false);
  assert.equal(isSupportedAudioMimeType(''), false);
});

test('selectSupportedAudioMimeType selects the first supported browser format', () => {
  assert.equal(selectSupportedAudioMimeType(null), null);
  assert.equal(
    selectSupportedAudioMimeType({
      isTypeSupported: (mime) => mime === 'audio/mp4',
    }),
    'audio/mp4',
  );
  assert.equal(
    selectSupportedAudioMimeType({
      isTypeSupported: (mime) => mime === 'audio/webm;codecs=opus',
    }),
    'audio/webm;codecs=opus',
  );
  assert.equal(
    selectSupportedAudioMimeType({
      isTypeSupported: () => false,
    }),
    '',
  );
});

test('isBrowserVoiceCaptureSupported validates secure context, getUserMedia, and MediaRecorder', () => {
  const insecure = isBrowserVoiceCaptureSupported({
    isSecureContext: false,
    hasMediaDevices: true,
    hasGetUserMedia: true,
    hasMediaRecorder: true,
  });
  assert.equal(insecure.supported, false);
  assert.match(insecure.reason ?? '', /HTTPS/i);

  const noMicApi = isBrowserVoiceCaptureSupported({
    isSecureContext: true,
    hasMediaDevices: false,
    hasGetUserMedia: false,
    hasMediaRecorder: true,
  });
  assert.equal(noMicApi.supported, false);
  assert.match(noMicApi.reason ?? '', /microphone capture/i);

  const noRecorder = isBrowserVoiceCaptureSupported({
    isSecureContext: true,
    hasMediaDevices: true,
    hasGetUserMedia: true,
    hasMediaRecorder: false,
  });
  assert.equal(noRecorder.supported, false);
  assert.match(noRecorder.reason ?? '', /MediaRecorder/i);

  const ok = isBrowserVoiceCaptureSupported({
    isSecureContext: true,
    hasMediaDevices: true,
    hasGetUserMedia: true,
    hasMediaRecorder: true,
  });
  assert.equal(ok.supported, true);
});

test('formatRecordingDuration and computeNormalizedAudioLevel handle boundary values', () => {
  assert.equal(formatRecordingDuration(0), '00:00');
  assert.equal(formatRecordingDuration(9.9), '00:09');
  assert.equal(formatRecordingDuration(65), '01:05');
  assert.equal(formatRecordingDuration(-4), '00:00');
  assert.equal(formatRecordingDuration(Number.NaN), '00:00');

  // Silence centered at 128 -> level 0
  assert.equal(computeNormalizedAudioLevel([128, 128, 128, 128]), 0);
  assert.equal(computeNormalizedAudioLevel([]), 0);
  // Loud wave -> bounded in (0, 1]
  const loud = computeNormalizedAudioLevel([0, 255, 0, 255]);
  assert.equal(loud, 1);
  const moderate = computeNormalizedAudioLevel([128, 148, 128, 108]);
  assert.ok(moderate > 0 && moderate < 1);
});

test('insertVoiceTranscript supports empty fields, non-destructive add, explicit replace, and cursor insertion', () => {
  // 1. Empty field
  const emptyRes = insertVoiceTranscript({
    currentValue: '',
    transcript: '  We help founders simplify operations.  ',
    mode: 'add',
  });
  assert.equal(emptyRes.nextValue, 'We help founders simplify operations.');
  assert.equal(emptyRes.nextCursorPosition, 'We help founders simplify operations.'.length);
  assert.equal(emptyRes.changed, true);

  // 2. Populated field in default `add` mode preserves existing text
  const appendRes = insertVoiceTranscript({
    currentValue: 'First sentence.',
    transcript: 'Second sentence.',
    mode: 'add',
  });
  assert.equal(appendRes.nextValue, 'First sentence. Second sentence.');
  assert.equal(appendRes.changed, true);

  // 3. Multi-paragraph `add` separates cleanly with blank line
  const multiParaRes = insertVoiceTranscript({
    currentValue: 'Line one\nLine two',
    transcript: 'New paragraph.',
    mode: 'add',
  });
  assert.equal(multiParaRes.nextValue, 'Line one\nLine two\n\nNew paragraph.');

  // 4. Explicit `replace` overwrites existing value
  const replaceRes = insertVoiceTranscript({
    currentValue: 'Old draft copy.',
    transcript: 'Fresh brand positioning statement.',
    mode: 'replace',
  });
  assert.equal(replaceRes.nextValue, 'Fresh brand positioning statement.');
  assert.equal(replaceRes.nextCursorPosition, 'Fresh brand positioning statement.'.length);

  // 5. `cursor` insertion mid-sentence adds smart leading/trailing spaces and exact caret
  const cursorRes = insertVoiceTranscript({
    currentValue: 'Build strong systems.',
    transcript: 'repeatable',
    mode: 'cursor',
    selectionStart: 12,
    selectionEnd: 12,
  });
  assert.equal(cursorRes.nextValue, 'Build strong repeatable systems.');
  assert.equal(cursorRes.nextCursorPosition, 'Build strong repeatable'.length);

  // 6. `cursor` replacing selected range
  const cursorReplace = insertVoiceTranscript({
    currentValue: 'Build slow systems.',
    transcript: 'fast',
    mode: 'cursor',
    selectionStart: 6,
    selectionEnd: 10,
  });
  assert.equal(cursorReplace.nextValue, 'Build fast systems.');

  // 7. Empty transcript is a safe no-op
  const noop = insertVoiceTranscript({
    currentValue: 'Keep untouched.',
    transcript: '   ',
    mode: 'replace',
  });
  assert.equal(noop.nextValue, 'Keep untouched.');
  assert.equal(noop.changed, false);
});

test('DEF-14: cursor insertion at position zero, middle, end, and selected range', () => {
  const existing = 'Systems and tools.';

  // 1. Cursor at position 0 prepends text cleanly with proper trailing spacing
  const atZero = insertVoiceTranscript({
    currentValue: existing,
    transcript: 'Modern',
    mode: 'cursor',
    selectionStart: 0,
    selectionEnd: 0,
  });
  assert.equal(atZero.nextValue, 'Modern Systems and tools.');
  assert.equal(atZero.nextCursorPosition, 'Modern'.length);
  assert.equal(atZero.changed, true);

  // 2. Cursor in the middle inserts with smart leading and trailing spacing
  const atMiddle = insertVoiceTranscript({
    currentValue: existing,
    transcript: 'automated',
    mode: 'cursor',
    selectionStart: 8,
    selectionEnd: 8,
  });
  assert.equal(atMiddle.nextValue, 'Systems automated and tools.');
  assert.equal(atMiddle.nextCursorPosition, 'Systems automated'.length);

  // 3. Cursor at the very end
  const atEnd = insertVoiceTranscript({
    currentValue: existing,
    transcript: 'Built to scale.',
    mode: 'cursor',
    selectionStart: existing.length,
    selectionEnd: existing.length,
  });
  assert.equal(atEnd.nextValue, 'Systems and tools. Built to scale.');
  assert.equal(atEnd.nextCursorPosition, 'Systems and tools. Built to scale.'.length);

  // 4. Cursor replacing range
  const rangeReplace = insertVoiceTranscript({
    currentValue: existing,
    transcript: 'workflows',
    mode: 'cursor',
    selectionStart: 12,
    selectionEnd: 17,
  });
  assert.equal(rangeReplace.nextValue, 'Systems and workflows.');

  // 5. Cursor eligibility check logic: position 0 is eligible
  const isCursorEligible = (start: unknown, len: number) =>
    len > 0 && typeof start === 'number' && start >= 0 && start <= len;

  assert.equal(isCursorEligible(0, existing.length), true);
  assert.equal(isCursorEligible(8, existing.length), true);
  assert.equal(isCursorEligible(existing.length, existing.length), true);
  assert.equal(isCursorEligible(-1, existing.length), false);
  assert.equal(isCursorEligible(null, existing.length), false);
  assert.equal(isCursorEligible(undefined, existing.length), false);
  assert.equal(isCursorEligible(0, 0), false);
});

test('validateAudioPayloadMetadata rejects invalid MIME, empty bytes, oversized payloads, and invalid duration', () => {
  const badMime = validateAudioPayloadMetadata({
    byteLength: 1024,
    mimeType: 'application/pdf',
    durationSeconds: 5,
  });
  assert.equal(badMime.valid, false);

  const emptyBytes = validateAudioPayloadMetadata({
    byteLength: 0,
    mimeType: 'audio/webm',
    durationSeconds: 5,
  });
  assert.equal(emptyBytes.valid, false);

  const oversized = validateAudioPayloadMetadata({
    byteLength: DEFAULT_MAX_VOICE_AUDIO_BYTES + 1,
    mimeType: 'audio/webm',
    durationSeconds: 10,
  });
  assert.equal(oversized.valid, false);
  if (!oversized.valid) {
    assert.match(oversized.error, /upload limit/i);
  }

  const zeroDuration = validateAudioPayloadMetadata({
    byteLength: 2048,
    mimeType: 'audio/webm',
    durationSeconds: 0,
  });
  assert.equal(zeroDuration.valid, false);

  const tooLong = validateAudioPayloadMetadata({
    byteLength: 2048,
    mimeType: 'audio/webm',
    durationSeconds: DEFAULT_MAX_VOICE_DURATION_SECONDS + 1,
  });
  assert.equal(tooLong.valid, false);

  const valid = validateAudioPayloadMetadata({
    byteLength: 8192,
    mimeType: 'audio/webm;codecs=opus',
    durationSeconds: 12,
  });
  assert.equal(valid.valid, true);
  if (valid.valid) {
    assert.equal(valid.normalizedMimeType, 'audio/webm');
  }
});

test('classifyMicrophoneError maps browser DOMException errors and iframe policy blocks to clear guidance', () => {
  const denied = new Error('Permission denied');
  denied.name = 'NotAllowedError';
  const topLevelDenied = classifyMicrophoneError(denied, {
    isInIframe: false,
    permissionsPolicyAllowsMicrophone: true,
  });
  assert.equal(topLevelDenied.code, 'permission_denied');
  assert.match(topLevelDenied.message, /browser and OS settings/i);

  const iframePolicyBlocked = classifyMicrophoneError(denied, {
    isInIframe: true,
    permissionsPolicyAllowsMicrophone: false,
  });
  assert.equal(iframePolicyBlocked.code, 'permissions_policy_blocked');
  assert.match(iframePolicyBlocked.message, /permissions policy|standalone Chrome tab/i);

  const policyMessageBlocked = classifyMicrophoneError({
    name: 'NotAllowedError',
    message: 'Permissions policy violation: microphone is not allowed in this document.',
  });
  assert.equal(policyMessageBlocked.code, 'permissions_policy_blocked');

  const iframeDenied = classifyMicrophoneError(denied, {
    isInIframe: true,
    permissionsPolicyAllowsMicrophone: null,
  });
  assert.equal(iframeDenied.code, 'permission_denied');
  assert.match(iframeDenied.message, /embedded preview|new Chrome tab/i);

  const notFound = new Error('Requested device not found');
  notFound.name = 'NotFoundError';
  assert.equal(classifyMicrophoneError(notFound).code, 'no_microphone');

  const busy = new Error('Could not start audio source');
  busy.name = 'NotReadableError';
  assert.equal(classifyMicrophoneError(busy).code, 'device_in_use');

  const unsupported = new Error('Not supported');
  unsupported.name = 'NotSupportedError';
  assert.equal(classifyMicrophoneError(unsupported).code, 'unsupported');

  const securityErr = new Error('Only secure origins are allowed');
  securityErr.name = 'SecurityError';
  assert.equal(classifyMicrophoneError(securityErr).code, 'unsupported');

  assert.equal(classifyMicrophoneError(new Error('unexpected')).code, 'recording_failed');
});

test('collectMicrophoneDiagnostics reports environment, iframe, permission state, and error metadata safely', async () => {
  const domErr = {
    name: 'NotAllowedError',
    message: 'Permission denied',
  };
  const diag = await collectMicrophoneDiagnostics({
    error: domErr,
    env: {
      isSecureContext: true,
      hasMediaDevices: true,
      hasGetUserMedia: true,
      hasMediaRecorder: true,
      isInIframe: true,
      permissionsPolicyAllowsMicrophone: false,
    },
    queryPermission: async () => ({ state: 'prompt' }),
  });

  assert.equal(diag.isSecureContext, true);
  assert.equal(diag.hasMediaDevices, true);
  assert.equal(diag.hasGetUserMedia, true);
  assert.equal(diag.isInIframe, true);
  assert.equal(diag.permissionsPolicyAllowsMicrophone, false);
  assert.equal(diag.permissionState, 'prompt');
  assert.equal(diag.errorName, 'NotAllowedError');
  assert.equal(diag.errorMessage, 'Permission denied');

  const noPermApi = await collectMicrophoneDiagnostics({
    env: {
      isSecureContext: true,
      hasMediaDevices: false,
      hasGetUserMedia: false,
      hasMediaRecorder: false,
      isInIframe: false,
      permissionsPolicyAllowsMicrophone: null,
    },
  });
  assert.equal(noPermApi.hasMediaDevices, false);
  assert.equal(noPermApi.hasGetUserMedia, false);
  assert.equal(noPermApi.errorName, null);
  assert.equal(noPermApi.errorMessage, null);
});

test('buildVoiceRefinementPrompt enforces preservation rules and measures exact prompt budget', () => {
  const built = buildVoiceRefinementPrompt({
    rawTranscription: 'Um, we help operations leaders, like, cut onboarding time by 40 percent.',
    fieldContext: {
      brandName: 'Solstice\nHealth',
      brandIndustry: 'Health & Wellness',
      moduleName: 'Brand Foundation',
      fieldLabel: 'Mission Statement',
    },
  });

  assert.equal(built.withinLimit, true);
  assert.equal(built.limit, MAX_VOICE_REFINEMENT_PROMPT_LENGTH);
  assert.equal(built.charLength, built.prompt.length);
  assert.match(built.prompt, /Preserve original meaning/i);
  assert.match(built.prompt, /NEVER invent facts/i);
  assert.match(built.prompt, /NEVER inject generic marketing buzzwords/i);
  assert.match(built.prompt, /NEVER translate the language/i);
  assert.match(built.prompt, /Solstice Health/);
  assert.match(built.prompt, /Mission Statement/);

  // Oversized transcript must be flagged without silently truncating
  const hugeTranscript = 'A'.repeat(MAX_VOICE_REFINEMENT_PROMPT_LENGTH + 50);
  const oversized = buildVoiceRefinementPrompt({
    rawTranscription: hugeTranscript,
  });
  assert.equal(oversized.withinLimit, false);
  assert.ok(oversized.charLength > MAX_VOICE_REFINEMENT_PROMPT_LENGTH);
  assert.ok(oversized.prompt.includes(hugeTranscript));
});

test('isNoSpeechTranscript detects silence sentinels and permits real speech', () => {
  assert.equal(isNoSpeechTranscript(''), true);
  assert.equal(isNoSpeechTranscript('   '), true);
  assert.equal(isNoSpeechTranscript(VOICE_NO_SPEECH_SENTINEL), true);
  assert.equal(isNoSpeechTranscript('[silence]'), true);
  assert.equal(isNoSpeechTranscript('(inaudible)'), true);
  assert.equal(isNoSpeechTranscript('[background noise]'), true);
  assert.equal(isNoSpeechTranscript('We build practical tools for founders.'), false);
});
