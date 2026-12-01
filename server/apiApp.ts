import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  BrandAccessError,
  CalendarValidationError,
  ContentAssetValidationError,
  ModuleValidationError,
  createStorageRepository,
  isValidModuleStatus,
  isValidStrategyModuleKey,
  validateServerBrandInput,
  type StorageRepository,
} from './storage.ts';
import {
  AI_REQUEST_BODY_LIMIT,
  DEFAULT_AI_TIMEOUT_MS,
  DEFAULT_GEMINI_MODEL,
  GeminiConfigError,
  GeminiProviderError,
  GeminiTimeoutError,
  GeminiVoiceValidationError,
  VOICE_REQUEST_BODY_LIMIT,
  generateGeminiContent,
  getModelRateLimitCooldownRemainingMs,
  transcribeAndRefineAudio,
  validateAiGenerateBody,
  validateVoiceTranscribeBody,
  type GeminiGenerateFn,
  type GeminiVoiceTranscribeFn,
} from './gemini.ts';
import type {
  AiErrorCategory,
  BrandFormInput,
  CreateContentAssetInput,
  CreateContentAssetVersionInput,
  CreateContentCalendarInput,
  CreateContentCalendarItemInput,
  UpdateContentAssetInput,
  UpdateContentCalendarInput,
  UpdateContentCalendarItemInput,
  UpsertBrandModuleInput,
  UserProfile,
} from '../src/types/brand.ts';
import {
  BrandContextIsolationError,
  PromptCompilationError,
  PromptNotFoundError,
  PromptStatusError,
  executePrompt,
} from '../src/prompts/index.ts';
import {
  evaluateContentLengthCompliance,
  resolveContentLengthTarget,
} from '../src/utils/contentLengthSpec.ts';
import { mergeExpandedStudioAsset } from '../src/utils/contentStudioLogic.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidBrandId(id: string): boolean {
  return UUID_REGEX.test(id.trim());
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseStudioLengthOptionsFromVariables(
  variables: Record<string, unknown> | undefined,
): {
  formatCategory?: string;
  contentLength?: string;
  platform?: string;
  toneOfVoice?: string;
} {
  if (!variables) return {};
  let parsed: Record<string, unknown> | null = null;
  const raw = variables.studioGenerationOptions;
  if (isPlainRecord(raw)) {
    parsed = raw;
  } else if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      const candidate: unknown = JSON.parse(raw);
      if (isPlainRecord(candidate)) {
        parsed = candidate;
      }
    } catch {
      parsed = null;
    }
  }
  if (!parsed) return {};
  return {
    formatCategory: typeof parsed.formatCategory === 'string' ? parsed.formatCategory : undefined,
    contentLength: typeof parsed.contentLength === 'string' ? parsed.contentLength : undefined,
    platform: typeof parsed.platform === 'string' ? parsed.platform : undefined,
    toneOfVoice: typeof parsed.toneOfVoice === 'string' ? parsed.toneOfVoice : undefined,
  };
}

function validateUpsertModuleBody(
  body: unknown,
): { data?: UpsertBrandModuleInput; error?: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { error: 'Request body must be a JSON object.' };
  }

  const raw = body as Record<string, unknown>;
  const data: UpsertBrandModuleInput = {};

  if (raw.status !== undefined) {
    if (typeof raw.status !== 'string' || !isValidModuleStatus(raw.status)) {
      return {
        error: 'Invalid module status. Supported values are not_started, in_progress, and completed.',
      };
    }
    data.status = raw.status;
  }

  if (raw.content !== undefined) {
    if (
      typeof raw.content !== 'object' ||
      raw.content === null ||
      Array.isArray(raw.content)
    ) {
      return { error: 'Strategy module content must be a JSON object.' };
    }
    data.content = raw.content as Record<string, unknown>;
  }

  if (raw.promptId !== undefined) {
    if (raw.promptId !== null && typeof raw.promptId !== 'string') {
      return { error: 'promptId must be a string or null.' };
    }
    data.promptId = raw.promptId;
  }

  if (raw.promptVersion !== undefined) {
    if (raw.promptVersion !== null && typeof raw.promptVersion !== 'string') {
      return { error: 'promptVersion must be a string or null.' };
    }
    data.promptVersion = raw.promptVersion;
  }

  if (raw.model !== undefined) {
    if (raw.model !== null && typeof raw.model !== 'string') {
      return { error: 'model must be a string or null.' };
    }
    data.model = raw.model;
  }

  if (raw.generatedAt !== undefined) {
    if (raw.generatedAt !== null) {
      if (typeof raw.generatedAt !== 'string' || Number.isNaN(Date.parse(raw.generatedAt))) {
        return { error: 'generatedAt must be a valid ISO timestamp string or null.' };
      }
    }
    data.generatedAt = raw.generatedAt;
  }

  if (
    data.status === undefined &&
    data.content === undefined &&
    data.promptId === undefined &&
    data.promptVersion === undefined &&
    data.model === undefined &&
    data.generatedAt === undefined
  ) {
    return { error: 'Provide status or content to update the strategy module.' };
  }

  return { data };
}

function logSanitizedApiError(
  routeLabel: string,
  err: unknown,
  requestId?: string,
) {
  const errorName = err instanceof Error && err.name ? err.name : 'UnknownError';
  const pgCode =
    err &&
    typeof err === 'object' &&
    'pgCode' in err &&
    typeof (err as { pgCode?: unknown }).pgCode === 'string'
      ? (err as { pgCode: string }).pgCode
      : undefined;
  const upstreamStatus =
    err &&
    typeof err === 'object' &&
    'status' in err &&
    typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : undefined;
  const fields = [`[APIError] route=${routeLabel}`, `errorName=${errorName}`];
  if (pgCode) fields.push(`pgCode=${pgCode}`);
  if (upstreamStatus !== undefined) fields.push(`upstreamStatus=${upstreamStatus}`);
  if (requestId) fields.push(`requestId=${requestId}`);
  // Log only sanitized diagnostic metadata — never raw err.message, stack traces, secrets, tokens, SQL, or paths.
  console.error(fields.join(' '));
}

function handleInternalApiError(
  res: Response,
  err: unknown,
  routeLabel: string,
  fallbackMessage: string,
) {
  logSanitizedApiError(routeLabel, err);
  res.status(500).json({ error: fallbackMessage });
}

function handleModuleError(
  res: Response,
  err: unknown,
  fallbackMessage: string,
  routeLabel = 'module_route',
) {
  if (err instanceof BrandAccessError) {
    res.status(404).json({ error: 'Brand not found.' });
    return;
  }
  if (
    err instanceof ModuleValidationError ||
    err instanceof CalendarValidationError ||
    err instanceof ContentAssetValidationError
  ) {
    res.status(400).json({ error: err.message });
    return;
  }
  handleInternalApiError(res, err, routeLabel, fallbackMessage);
}

/**
 * In Google AI Studio preview, an upstream Nginx reverse proxy intercepts
 * HTTP 502/503/504 responses (`error_page 502 503 504 = /warmup.html;`) and
 * replaces Express's sanitized JSON error body with HTTP 200 HTML.
 * When running behind that preview proxy (NGINX_PORT set), map 502/503/504
 * API error responses to HTTP 500 JSON (preserving `upstreamStatus` in the body)
 * so the client always receives the real sanitized error message.
 * Outside preview (Vercel, production, unit tests), return the exact status code.
 */
function sendGatewaySafeError(
  res: Response,
  statusCode: number,
  message: string,
  extra?: { errorCategory?: AiErrorCategory; requestId?: string; retryAfterSeconds?: number },
) {
  const behindPreviewNginx = Boolean(process.env.NGINX_PORT?.trim());
  const retryAfterSeconds =
    typeof extra?.retryAfterSeconds === 'number' &&
    Number.isFinite(extra.retryAfterSeconds) &&
    extra.retryAfterSeconds > 0
      ? Math.ceil(extra.retryAfterSeconds)
      : undefined;
  if (retryAfterSeconds !== undefined) {
    res.setHeader('Retry-After', String(retryAfterSeconds));
  }
  const payload: Record<string, unknown> = {
    error: message,
    ...(extra?.errorCategory ? { errorCategory: extra.errorCategory } : {}),
    ...(extra?.requestId ? { requestId: extra.requestId } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  };
  if (
    behindPreviewNginx &&
    (statusCode === 502 || statusCode === 503 || statusCode === 504)
  ) {
    res.status(500).json({ ...payload, upstreamStatus: statusCode });
    return;
  }
  res.status(statusCode).json(payload);
}

interface AuthenticatedRequest extends Request {
  authenticatedUser?: { id: string; email: string };
  accessToken?: string;
}

async function requireOwner(req: Request, res: Response, next: NextFunction) {
  const authReq = req as AuthenticatedRequest;
  const authorization = req.header('authorization') ?? '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({ error: 'Please sign in to continue.' });
    return;
  }

  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const anonKey = process.env.SUPABASE_ANON_KEY?.trim();
  const ownerUserId = process.env.BRANDFLOW_OWNER_USER_ID?.trim();
  if (!supabaseUrl || !anonKey || !ownerUserId) {
    res.status(503).json({ error: 'Authentication is not fully configured on the server.' });
    return;
  }

  try {
    const response = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${match[1]}` },
    });
    if (!response.ok) {
      res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
      return;
    }
    const user = await response.json() as { id?: string; email?: string };
    if (!user.id || user.id !== ownerUserId) {
      res.status(403).json({ error: 'This account is not authorised to access this private workspace.' });
      return;
    }
    authReq.authenticatedUser = { id: user.id, email: user.email ?? '' };
    authReq.accessToken = match[1];
    next();
  } catch {
    res.status(503).json({ error: 'Unable to verify your session. Please try again.' });
  }
}

function getStorage(req: Request) {
  const authReq = req as AuthenticatedRequest;
  if (!authReq.authenticatedUser || !authReq.accessToken) throw new Error('Unauthenticated request.');
  return createStorageRepository(authReq.authenticatedUser.id, authReq.accessToken, authReq.authenticatedUser.email);
}

export interface CreateApiAppOptions {
  generateAiContent?: GeminiGenerateFn;
  transcribeVoiceAudio?: GeminiVoiceTranscribeFn;
  storageFactory?: (userId: string, accessToken: string, userEmail: string) => StorageRepository;
}

export function createApiApp(options?: CreateApiAppOptions) {
  const app = express();
  const generateAi: GeminiGenerateFn =
    options?.generateAiContent ??
    ((input, diagnostics) =>
      generateGeminiContent(input, {
        diagnostics,
        ...(diagnostics?.timeoutMs ? { timeoutMs: diagnostics.timeoutMs } : {}),
      }));
  const transcribeVoice: GeminiVoiceTranscribeFn =
    options?.transcribeVoiceAudio ??
    ((input, diagnostics) => transcribeAndRefineAudio(input, { diagnostics }));
  const resolveStorage = (req: Request): StorageRepository => {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.authenticatedUser || !authReq.accessToken) {
      throw new Error('Unauthenticated request.');
    }
    if (options?.storageFactory) {
      return options.storageFactory(
        authReq.authenticatedUser.id,
        authReq.accessToken,
        authReq.authenticatedUser.email,
      );
    }
    return getStorage(req);
  };

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.use('/api', requireOwner);
  app.use('/api/ai/generate', express.json({ limit: AI_REQUEST_BODY_LIMIT }));
  app.use('/api/brands/:id/prompts/execute', express.json({ limit: AI_REQUEST_BODY_LIMIT }));
  app.use('/api/voice/transcribe', express.json({ limit: VOICE_REQUEST_BODY_LIMIT }));
  app.use('/api/brands/:id/voice/transcribe', express.json({ limit: VOICE_REQUEST_BODY_LIMIT }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/workspace/overview', async (req, res) => {
    try {
      const storage = resolveStorage(req);
      const [brands, activities, profile] = await Promise.all([
        storage.listBrands(), storage.listActivities(), storage.getProfile(),
      ]);
      res.json({ brands, activities, profile, storage: storage.getStorageStatus() });
    } catch (err) {
      handleInternalApiError(
        res,
        err,
        'GET /api/workspace/overview',
        'Failed to load workspace overview.',
      );
    }
  });

  app.get('/api/brands', async (req, res) => {
    try { res.json({ brands: await resolveStorage(req).listBrands() }); }
    catch (err) {
      handleInternalApiError(res, err, 'GET /api/brands', 'Failed to load brands.');
    }
  });

  app.get('/api/brands/:id', async (req, res) => {
    const brandId = req.params.id.trim();
    if (!isValidBrandId(brandId)) {
      res.status(400).json({ error: 'Invalid brand ID.' });
      return;
    }
    try {
      const storage = resolveStorage(req);
      const brand = await storage.getBrand(brandId, req.query.trackAccess === 'true');
      if (!brand) { res.status(404).json({ error: 'Brand not found.' }); return; }
      res.json({ brand, activities: await storage.listActivities(brand.id) });
    } catch (err) {
      if (err instanceof BrandAccessError) {
        res.status(404).json({ error: 'Brand not found.' });
        return;
      }
      handleInternalApiError(res, err, 'GET /api/brands/:id', 'Failed to load brand.');
    }
  });

  app.post('/api/brands', async (req, res) => {
    try {
      const payload = (req.body ?? {}) as BrandFormInput;
      const validationError = validateServerBrandInput(payload);
      if (validationError) { res.status(400).json({ error: validationError }); return; }
      res.status(201).json({ brand: await resolveStorage(req).createBrand(payload) });
    } catch (err) {
      handleInternalApiError(res, err, 'POST /api/brands', 'Failed to create brand.');
    }
  });

  app.put('/api/brands/:id', async (req, res) => {
    const brandId = req.params.id.trim();
    if (!isValidBrandId(brandId)) {
      res.status(400).json({ error: 'Invalid brand ID.' });
      return;
    }
    try {
      const payload = (req.body ?? {}) as BrandFormInput;
      const validationError = validateServerBrandInput(payload);
      if (validationError) { res.status(400).json({ error: validationError }); return; }
      const updated = await resolveStorage(req).updateBrand(brandId, payload);
      if (!updated) { res.status(404).json({ error: 'Brand not found.' }); return; }
      res.json({ brand: updated });
    } catch (err) {
      if (err instanceof BrandAccessError) {
        res.status(404).json({ error: 'Brand not found.' });
        return;
      }
      handleInternalApiError(res, err, 'PUT /api/brands/:id', 'Failed to update brand.');
    }
  });

  app.delete('/api/brands/:id', async (req, res) => {
    const brandId = req.params.id.trim();
    if (!isValidBrandId(brandId)) {
      res.status(400).json({ error: 'Invalid brand ID.' });
      return;
    }
    try {
      const deleted = await resolveStorage(req).deleteBrand(brandId);
      if (!deleted) { res.status(404).json({ error: 'Brand not found.' }); return; }
      res.json({ deleted: true });
    } catch (err) {
      if (err instanceof BrandAccessError) {
        res.status(404).json({ error: 'Brand not found.' });
        return;
      }
      handleInternalApiError(res, err, 'DELETE /api/brands/:id', 'Failed to delete brand.');
    }
  });

  app.get('/api/brands/:id/strategy-modules', async (req, res) => {
    const brandId = req.params.id.trim();
    if (!isValidBrandId(brandId)) {
      res.status(400).json({ error: 'Invalid brand ID.' });
      return;
    }
    try {
      const modules = await resolveStorage(req).listBrandModules(brandId);
      res.json({ modules });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to load strategy modules.',
        'GET /api/brands/:id/strategy-modules',
      );
    }
  });

  app.get('/api/brands/:id/strategy-modules/:moduleKey', async (req, res) => {
    const brandId = req.params.id.trim();
    const moduleKey = req.params.moduleKey.trim();
    if (!isValidBrandId(brandId)) {
      res.status(400).json({ error: 'Invalid brand ID.' });
      return;
    }
    if (!isValidStrategyModuleKey(moduleKey)) {
      res.status(400).json({
        error:
          'Unsupported strategy module key. Supported keys are brandFoundation, brandMessaging, customerIntelligence, marketingStrategy, and contentStrategy.',
      });
      return;
    }
    try {
      const module = await resolveStorage(req).getBrandModule(brandId, moduleKey);
      if (!module) {
        res.status(404).json({ error: 'Strategy module not found.' });
        return;
      }
      res.json({ module });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to load strategy module.',
        'GET /api/brands/:id/strategy-modules/:moduleKey',
      );
    }
  });

  app.put('/api/brands/:id/strategy-modules/:moduleKey', async (req, res) => {
    const brandId = req.params.id.trim();
    const moduleKey = req.params.moduleKey.trim();
    if (!isValidBrandId(brandId)) {
      res.status(400).json({ error: 'Invalid brand ID.' });
      return;
    }
    if (!isValidStrategyModuleKey(moduleKey)) {
      res.status(400).json({
        error:
          'Unsupported strategy module key. Supported keys are brandFoundation, brandMessaging, customerIntelligence, marketingStrategy, and contentStrategy.',
      });
      return;
    }
    const { data, error } = validateUpsertModuleBody(req.body);
    if (error || !data) {
      res.status(400).json({ error: error ?? 'Invalid strategy module payload.' });
      return;
    }
    try {
      const module = await resolveStorage(req).upsertBrandModule(brandId, moduleKey, data);
      res.json({ module });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to save strategy module.',
        'PUT /api/brands/:id/strategy-modules/:moduleKey',
      );
    }
  });

  app.delete('/api/brands/:id/strategy-modules/:moduleKey', async (req, res) => {
    const brandId = req.params.id.trim();
    const moduleKey = req.params.moduleKey.trim();
    if (!isValidBrandId(brandId)) {
      res.status(400).json({ error: 'Invalid brand ID.' });
      return;
    }
    if (!isValidStrategyModuleKey(moduleKey)) {
      res.status(400).json({
        error:
          'Unsupported strategy module key. Supported keys are brandFoundation, brandMessaging, customerIntelligence, marketingStrategy, and contentStrategy.',
      });
      return;
    }
    try {
      const deleted = await resolveStorage(req).deleteBrandModule(brandId, moduleKey);
      if (!deleted) {
        res.status(404).json({ error: 'Strategy module not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to delete strategy module.',
        'DELETE /api/brands/:id/strategy-modules/:moduleKey',
      );
    }
  });

  app.post('/api/ai/generate', async (req, res) => {
    const { data, error } = validateAiGenerateBody(req.body);
    if (error || !data) {
      res.status(400).json({ error: error ?? 'Invalid AI generation request.' });
      return;
    }

    try {
      const result = await generateAi(data);
      res.json(result);
    } catch (err) {
      if (err instanceof GeminiConfigError) {
        sendGatewaySafeError(res, err.statusCode, err.message);
        return;
      }
      if (err instanceof GeminiTimeoutError || err instanceof GeminiProviderError) {
        sendGatewaySafeError(res, err.statusCode, err.message, {
          errorCategory: err.errorCategory,
          retryAfterSeconds: err instanceof GeminiProviderError ? err.retryAfterSeconds : undefined,
        });
        return;
      }
      logSanitizedApiError('POST /api/ai/generate', err);
      sendGatewaySafeError(
        res,
        502,
        'AI generation failed due to an upstream provider error.',
      );
    }
  });

  app.post('/api/brands/:id/prompts/execute', async (req, res) => {
    const brandId = req.params.id.trim();
    if (!isValidBrandId(brandId)) {
      res.status(400).json({ error: 'Invalid brand ID.' });
      return;
    }

    const body = req.body;
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }

    const raw = body as Record<string, unknown>;
    const promptId = typeof raw.promptId === 'string' ? raw.promptId.trim() : '';
    if (!promptId) {
      res.status(400).json({ error: 'promptId is required and must be a string.' });
      return;
    }

    let version: string | undefined;
    if (raw.version !== undefined && raw.version !== null) {
      if (typeof raw.version !== 'string' || !raw.version.trim()) {
        res.status(400).json({ error: 'version must be a non-empty string when provided.' });
        return;
      }
      version = raw.version.trim();
    }

    let variables: Record<string, unknown> | undefined;
    if (raw.variables !== undefined && raw.variables !== null) {
      if (
        typeof raw.variables !== 'object' ||
        Array.isArray(raw.variables)
      ) {
        res.status(400).json({ error: 'variables must be a JSON object.' });
        return;
      }
      variables = raw.variables as Record<string, unknown>;
    }

    const includeApprovedModules = raw.includeApprovedModules === true;

    const requestId = crypto.randomUUID();
    const startedAt = Date.now();
    let clientDisconnected = false;
    const onResClose = () => {
      if (!res.writableFinished) {
        clientDisconnected = true;
      }
    };
    res.on('close', onResClose);

    try {
      const authReq = req as AuthenticatedRequest;
      const storage = resolveStorage(req);
      const brand = await storage.getBrand(brandId, false);
      if (!brand) {
        res.status(404).json({ error: 'Brand not found.', requestId });
        return;
      }

      const strategyModules = includeApprovedModules
        ? await storage.listBrandModules(brandId)
        : [];

      const runAi = (
        aiRequest: Parameters<typeof validateAiGenerateBody>[0],
        stage: string,
        timeoutMs?: number,
      ) => {
        const { data, error } = validateAiGenerateBody(aiRequest);
        if (error || !data) {
          throw new PromptCompilationError(error ?? 'Compiled prompt failed server validation.');
        }
        return generateAi(data, {
          requestId,
          brandId,
          promptId,
          stage,
          ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        });
      };

      const result = await executePrompt({
        promptId,
        version,
        brandId,
        brand,
        expectedOwnerUserId: authReq.authenticatedUser?.id,
        strategyModules,
        variables,
        executeAi: (aiRequest) => runAi(aiRequest, 'execute_prompt'),
      });

      const elapsedMs = Math.max(0, Date.now() - startedAt);

      if (result.status === 'missing_information') {
        res.status(422).json({
          ...result,
          errorCategory: 'missing_prerequisites',
          requestId,
        });
        return;
      }

      if (result.status === 'validation_error') {
        const isJsonParse = /malformed json|could not be parsed/i.test(result.error);
        const errorCategory: AiErrorCategory = isJsonParse
          ? 'json_parse_failure'
          : 'invalid_ai_response';
        // Log only sanitized schema validation metadata — never prompt contents, raw AI text, PII, or secrets.
        console.error(
          `[PromptExecute] requestId=${requestId} brandId=${brandId} promptId=${result.promptId} stage=validate_output elapsedMs=${elapsedMs} status=validation_error errorCategory=${errorCategory} model=${result.model} errorCount=${result.errors.length}`,
        );
        res.status(422).json({
          ...result,
          errorCategory,
          requestId,
        });
        return;
      }

      if (promptId === 'content_studio_generate_asset' && result.status === 'success') {
        const studioOpts = parseStudioLengthOptionsFromVariables(variables);
        const rawAsset = isPlainRecord(result.output.asset)
          ? (result.output.asset as Record<string, unknown>)
          : {};
        const initialEval = evaluateContentLengthCompliance(rawAsset, studioOpts);

        const remainingBudgetMs = DEFAULT_AI_TIMEOUT_MS - elapsedMs;
        const primaryCooldownMs = getModelRateLimitCooldownRemainingMs(DEFAULT_GEMINI_MODEL);
        const canRunBoundedExpansion =
          initialEval.needsExpansion &&
          !clientDisconnected &&
          remainingBudgetMs >= 18_000 &&
          primaryCooldownMs === 0;

        if (canRunBoundedExpansion) {
          const targetSpec = resolveContentLengthTarget(studioOpts);
          const expansionTimeoutMs = Math.min(
            DEFAULT_AI_TIMEOUT_MS,
            Math.max(16_000, remainingBudgetMs - 1_500),
          );
          const perSectionTarget =
            targetSpec.contentLength === 'short'
              ? '130–170'
              : targetSpec.contentLength === 'long'
                ? '240–300'
                : '180–230';
          const expansionInstruction =
            targetSpec.formatCategory === 'long_form_article'
              ? `The initial ${targetSpec.targetLabel} long-form article measured ${initialEval.wordCount} words across ${initialEval.sectionCount ?? 0} sections, below the ${targetSpec.targetRangeHint} target. Expand every existing articleSections item into multiple well-developed paragraphs (~${perSectionTarget} words per section) and add new distinct sections up to ${targetSpec.maxSections ?? 5} sections while preserving the title and thesis. Keep structured articleSections populated (never flatten into mainCopy) and use only verified brand specifics — never fluff, repetition, or invented facts.`
              : `The initial ${targetSpec.targetLabel} draft measured ${initialEval.wordCount} words, below the ${targetSpec.targetRangeHint} target. Substantially deepen and expand the draft to satisfy ${targetSpec.structuralRule} using concrete sub-points, verified brand specifics, and practical reasoning — never fluff, repetition, or invented facts.`;

          try {
            const expansionResult = await executePrompt({
              promptId: 'content_studio_refine_asset',
              brandId,
              brand,
              expectedOwnerUserId: authReq.authenticatedUser?.id,
              strategyModules,
              variables: {
                ...(variables ?? {}),
                refinementAction: 'expand',
                targetPlatform: targetSpec.platform,
                targetTone: studioOpts.toneOfVoice || 'Clear and audience-focused',
                refinementInstructions: expansionInstruction,
                selectedSectionText: 'Not provided',
                existingDraft: rawAsset,
              },
              executeAi: (aiRequest) =>
                runAi(aiRequest, 'expand_short_studio_draft', expansionTimeoutMs),
            });

            if (expansionResult.status === 'success' && isPlainRecord(expansionResult.output.asset)) {
              const expandedAsset = mergeExpandedStudioAsset(
                rawAsset,
                expansionResult.output.asset as Record<string, unknown>,
                studioOpts.formatCategory,
              );
              const expandedEval = evaluateContentLengthCompliance(expandedAsset, studioOpts);
              const grewMeaningfully =
                expandedEval.wordCount > initialEval.wordCount ||
                ((expandedEval.sectionCount ?? 0) > (initialEval.sectionCount ?? 0) &&
                  expandedEval.wordCount >= initialEval.wordCount) ||
                ((expandedEval.slideCount ?? 0) > (initialEval.slideCount ?? 0) &&
                  expandedEval.wordCount >= initialEval.wordCount) ||
                ((expandedEval.sceneCount ?? 0) > (initialEval.sceneCount ?? 0) &&
                  expandedEval.wordCount >= initialEval.wordCount);
              const rawExpandedFacts = expansionResult.output.suppliedFactsUsed;
              const hasFacts =
                Array.isArray(rawExpandedFacts) && rawExpandedFacts.length > 0;

              if (grewMeaningfully && hasFacts) {
                const initialFacts = Array.isArray(result.output.suppliedFactsUsed)
                  ? result.output.suppliedFactsUsed.filter((x): x is string => typeof x === 'string')
                  : [];
                const expandedFacts = rawExpandedFacts.filter(
                  (x): x is string => typeof x === 'string',
                );
                const mergedFacts = Array.from(new Set([...initialFacts, ...expandedFacts]));
                const mergedMissing = Array.isArray(expansionResult.output.missingContextNotes)
                  ? expansionResult.output.missingContextNotes
                  : result.output.missingContextNotes;
                const baseSuggestions = isPlainRecord(result.output.aiSuggestions)
                  ? result.output.aiSuggestions
                  : {};

                result.output = {
                  ...result.output,
                  suppliedFactsUsed: mergedFacts,
                  missingContextNotes: mergedMissing,
                  researchCaveat:
                    typeof expansionResult.output.researchCaveat === 'string' &&
                    expansionResult.output.researchCaveat.trim()
                      ? expansionResult.output.researchCaveat
                      : result.output.researchCaveat,
                  aiSuggestions: {
                    ...baseSuggestions,
                    creativeRationale:
                      typeof baseSuggestions.creativeRationale === 'string'
                        ? baseSuggestions.creativeRationale
                        : 'Expanded depth to align with selected content length target.',
                    platformBestPracticesApplied: Array.isArray(
                      baseSuggestions.platformBestPracticesApplied,
                    )
                      ? baseSuggestions.platformBestPracticesApplied
                      : [],
                  },
                  asset: expandedAsset,
                };
                result.model = expansionResult.model;
                result.generatedAt = expansionResult.generatedAt;
                result.metadata = {
                  ...result.metadata,
                  model: expansionResult.model,
                  generatedAt: expansionResult.generatedAt,
                };
                result.lengthValidation = {
                  ...expandedEval,
                  expansionAttempted: true,
                  expansionApplied: true,
                  initialWordCount: initialEval.wordCount,
                };
              } else {
                result.lengthValidation = {
                  ...initialEval,
                  expansionAttempted: true,
                  expansionApplied: false,
                  initialWordCount: initialEval.wordCount,
                };
              }
            } else {
              result.lengthValidation = {
                ...initialEval,
                expansionAttempted: true,
                expansionApplied: false,
                initialWordCount: initialEval.wordCount,
              };
            }
          } catch {
            // Non-blocking: return valid initial draft with clear lengthValidation notice
            result.lengthValidation = {
              ...initialEval,
              expansionAttempted: true,
              expansionApplied: false,
              initialWordCount: initialEval.wordCount,
            };
          }
        } else {
          result.lengthValidation = {
            ...initialEval,
            expansionAttempted: false,
            expansionApplied: false,
          };
        }
      }

      res.json(result);
    } catch (err) {
      const elapsedMs = Math.max(0, Date.now() - startedAt);
      if (err instanceof PromptNotFoundError) {
        res.status(err.statusCode).json({
          error: err.message,
          errorCategory: 'invalid_ai_response',
          requestId,
        });
        return;
      }
      if (
        err instanceof PromptStatusError ||
        err instanceof BrandContextIsolationError ||
        err instanceof PromptCompilationError
      ) {
        const errorCategory: AiErrorCategory = /exceeds.*limit|12000|24000/i.test(err.message)
          ? 'prompt_budget_exceeded'
          : /missing required/i.test(err.message)
            ? 'missing_prerequisites'
            : 'invalid_ai_response';
        console.error(
          `[PromptExecute] requestId=${requestId} brandId=${brandId} promptId=${promptId} stage=compile_prompt elapsedMs=${elapsedMs} status=client_error errorName=${err.name} errorCategory=${errorCategory} statusCode=${err.statusCode}`,
        );
        res.status(err.statusCode).json({
          error: err.message,
          errorCategory,
          requestId,
        });
        return;
      }
      if (
        err instanceof GeminiConfigError ||
        err instanceof GeminiTimeoutError ||
        err instanceof GeminiProviderError
      ) {
        console.error(
          `[PromptExecute] requestId=${requestId} brandId=${brandId} promptId=${promptId} stage=gemini_call elapsedMs=${elapsedMs} status=provider_error errorName=${err.name} errorCategory=${err.errorCategory} statusCode=${err.statusCode}`,
        );
        sendGatewaySafeError(res, err.statusCode, err.message, {
          errorCategory: err.errorCategory,
          requestId,
          retryAfterSeconds: err instanceof GeminiProviderError ? err.retryAfterSeconds : undefined,
        });
        return;
      }
      const unexpectedName = err instanceof Error ? err.name : 'UnknownError';
      console.error(
        `[PromptExecute] requestId=${requestId} brandId=${brandId} promptId=${promptId} stage=unexpected elapsedMs=${elapsedMs} status=unexpected_error errorName=${unexpectedName}`,
      );
      sendGatewaySafeError(
        res,
        502,
        'Prompt execution failed due to an unexpected error.',
        { errorCategory: 'provider_unavailable', requestId },
      );
    } finally {
      res.off('close', onResClose);
    }
  });

  // ============================================================================
  // PHASE 2B: 30-DAY CONTENT CALENDAR ROUTES (BRAND-SCOPED & OWNER-AUTHENTICATED)
  // ============================================================================

  app.get('/api/brands/:id/calendars', async (req, res) => {
    const brandId = req.params.id;
    if (!isValidBrandId(brandId)) {
      res.status(400).json({ error: 'Invalid brand ID format.' });
      return;
    }
    try {
      const calendars = await resolveStorage(req).listContentCalendars(brandId);
      res.json({ calendars });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to load content calendars.',
        'GET /api/brands/:id/calendars',
      );
    }
  });

  app.post('/api/brands/:id/calendars', async (req, res) => {
    const brandId = req.params.id;
    if (!isValidBrandId(brandId)) {
      res.status(400).json({ error: 'Invalid brand ID format.' });
      return;
    }
    if (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }
    try {
      const calendar = await resolveStorage(req).createContentCalendar(
        brandId,
        req.body as CreateContentCalendarInput,
      );
      res.status(201).json({ calendar });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to create content calendar.',
        'POST /api/brands/:id/calendars',
      );
    }
  });

  app.get('/api/brands/:id/calendars/:calendarId', async (req, res) => {
    const brandId = req.params.id;
    const calendarId = req.params.calendarId;
    if (!isValidBrandId(brandId) || !isValidBrandId(calendarId)) {
      res.status(400).json({ error: 'Invalid brand or calendar ID format.' });
      return;
    }
    try {
      const calendar = await resolveStorage(req).getContentCalendar(brandId, calendarId);
      if (!calendar) {
        res.status(404).json({ error: 'Content calendar not found.' });
        return;
      }
      res.json({ calendar });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to load content calendar.',
        'GET /api/brands/:id/calendars/:calendarId',
      );
    }
  });

  app.patch('/api/brands/:id/calendars/:calendarId', async (req, res) => {
    const brandId = req.params.id;
    const calendarId = req.params.calendarId;
    if (!isValidBrandId(brandId) || !isValidBrandId(calendarId)) {
      res.status(400).json({ error: 'Invalid brand or calendar ID format.' });
      return;
    }
    if (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }
    try {
      const calendar = await resolveStorage(req).updateContentCalendar(
        brandId,
        calendarId,
        req.body as UpdateContentCalendarInput,
      );
      if (!calendar) {
        res.status(404).json({ error: 'Content calendar not found.' });
        return;
      }
      res.json({ calendar });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to update content calendar.',
        'PATCH /api/brands/:id/calendars/:calendarId',
      );
    }
  });

  app.delete('/api/brands/:id/calendars/:calendarId', async (req, res) => {
    const brandId = req.params.id;
    const calendarId = req.params.calendarId;
    if (!isValidBrandId(brandId) || !isValidBrandId(calendarId)) {
      res.status(400).json({ error: 'Invalid brand or calendar ID format.' });
      return;
    }
    try {
      const deleted = await resolveStorage(req).deleteContentCalendar(brandId, calendarId);
      if (!deleted) {
        res.status(404).json({ error: 'Content calendar not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to delete content calendar.',
        'DELETE /api/brands/:id/calendars/:calendarId',
      );
    }
  });

  app.post('/api/brands/:id/calendars/:calendarId/items/batch', async (req, res) => {
    const brandId = req.params.id;
    const calendarId = req.params.calendarId;
    if (!isValidBrandId(brandId) || !isValidBrandId(calendarId)) {
      res.status(400).json({ error: 'Invalid brand or calendar ID format.' });
      return;
    }
    const body = req.body as {
      items?: unknown;
      replaceBatchIndex?: unknown;
      operationId?: unknown;
    };
    if (!body || !Array.isArray(body.items) || body.items.length === 0) {
      res.status(400).json({ error: 'items must be a non-empty array of calendar entries.' });
      return;
    }
    if (body.items.length > 35) {
      res.status(400).json({ error: 'Batch cannot exceed 35 calendar entries at once.' });
      return;
    }
    let replaceBatchIndex: number | null = null;
    if (body.replaceBatchIndex !== undefined && body.replaceBatchIndex !== null) {
      if (
        typeof body.replaceBatchIndex !== 'number' ||
        !Number.isInteger(body.replaceBatchIndex) ||
        body.replaceBatchIndex < 0
      ) {
        res.status(400).json({ error: 'replaceBatchIndex must be a non-negative integer.' });
        return;
      }
      replaceBatchIndex = body.replaceBatchIndex;
    }
    const rawOperationId =
      body.operationId !== undefined ? body.operationId : req.header('idempotency-key');
    let operationId: string | null = null;
    if (rawOperationId !== undefined && rawOperationId !== null) {
      if (typeof rawOperationId !== 'string') {
        res.status(400).json({ error: 'operationId must be a string.' });
        return;
      }
      const trimmedOp = rawOperationId.trim();
      if (!trimmedOp) {
        res.status(400).json({ error: 'operationId must not be empty when provided.' });
        return;
      }
      if (trimmedOp.length > 128) {
        res.status(400).json({ error: 'operationId must be 128 characters or fewer.' });
        return;
      }
      operationId = trimmedOp;
    }
    try {
      const items = await resolveStorage(req).createContentCalendarItems(
        brandId,
        calendarId,
        body.items as CreateContentCalendarItemInput[],
        replaceBatchIndex,
        operationId,
      );
      res.status(201).json({ items });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to save calendar batch items.',
        'POST /api/brands/:id/calendars/:calendarId/items/batch',
      );
    }
  });

  app.post('/api/brands/:id/calendars/:calendarId/items', async (req, res) => {
    const brandId = req.params.id;
    const calendarId = req.params.calendarId;
    if (!isValidBrandId(brandId) || !isValidBrandId(calendarId)) {
      res.status(400).json({ error: 'Invalid brand or calendar ID format.' });
      return;
    }
    if (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }
    try {
      const item = await resolveStorage(req).createContentCalendarItem(
        brandId,
        calendarId,
        req.body as CreateContentCalendarItemInput,
      );
      res.status(201).json({ item });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to add calendar entry.',
        'POST /api/brands/:id/calendars/:calendarId/items',
      );
    }
  });

  app.patch('/api/brands/:id/calendars/:calendarId/items/:itemId', async (req, res) => {
    const brandId = req.params.id;
    const calendarId = req.params.calendarId;
    const itemId = req.params.itemId;
    if (!isValidBrandId(brandId) || !isValidBrandId(calendarId) || !isValidBrandId(itemId)) {
      res.status(400).json({ error: 'Invalid brand, calendar, or item ID format.' });
      return;
    }
    if (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }
    const calendarIdPatch = (req.body as { calendarId?: unknown }).calendarId;
    if (calendarIdPatch !== undefined) {
      if (typeof calendarIdPatch !== 'string' || !isValidBrandId(calendarIdPatch)) {
        res.status(400).json({ error: 'Invalid target calendar ID format.' });
        return;
      }
    }
    try {
      const item = await resolveStorage(req).updateContentCalendarItem(
        brandId,
        calendarId,
        itemId,
        req.body as UpdateContentCalendarItemInput,
      );
      if (!item) {
        res.status(404).json({ error: 'Calendar entry not found.' });
        return;
      }
      res.json({ item });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to update calendar entry.',
        'PATCH /api/brands/:id/calendars/:calendarId/items/:itemId',
      );
    }
  });

  app.delete('/api/brands/:id/calendars/:calendarId/items/:itemId', async (req, res) => {
    const brandId = req.params.id;
    const calendarId = req.params.calendarId;
    const itemId = req.params.itemId;
    if (!isValidBrandId(brandId) || !isValidBrandId(calendarId) || !isValidBrandId(itemId)) {
      res.status(400).json({ error: 'Invalid brand, calendar, or item ID format.' });
      return;
    }
    try {
      const deleted = await resolveStorage(req).deleteContentCalendarItem(
        brandId,
        calendarId,
        itemId,
      );
      if (!deleted) {
        res.status(404).json({ error: 'Calendar entry not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to delete calendar entry.',
        'DELETE /api/brands/:id/calendars/:calendarId/items/:itemId',
      );
    }
  });

  // ============================================================================
  // PHASE 2B: CONTENT STUDIO ROUTES (BRAND-SCOPED & OWNER-AUTHENTICATED)
  // ============================================================================

  app.get('/api/brands/:id/content-assets', async (req, res) => {
    const brandId = req.params.id;
    if (!isValidBrandId(brandId)) {
      res.status(400).json({ error: 'Invalid brand ID format.' });
      return;
    }
    try {
      const assets = await resolveStorage(req).listContentAssets(brandId);
      res.json({ assets });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to load content assets.',
        'GET /api/brands/:id/content-assets',
      );
    }
  });

  app.post('/api/brands/:id/content-assets', async (req, res) => {
    const brandId = req.params.id;
    if (!isValidBrandId(brandId)) {
      res.status(400).json({ error: 'Invalid brand ID format.' });
      return;
    }
    if (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }
    const raw = req.body as Record<string, unknown>;
    if (
      typeof raw.brandId === 'string' &&
      raw.brandId.trim() &&
      raw.brandId.trim() !== brandId.trim()
    ) {
      res.status(400).json({ error: 'Request brandId does not match route brand scope.' });
      return;
    }
    try {
      const asset = await resolveStorage(req).createContentAsset(
        brandId,
        req.body as CreateContentAssetInput,
      );
      res.status(201).json({ asset });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to create content asset.',
        'POST /api/brands/:id/content-assets',
      );
    }
  });

  app.get('/api/brands/:id/content-assets/:assetId', async (req, res) => {
    const brandId = req.params.id;
    const assetId = req.params.assetId;
    if (!isValidBrandId(brandId) || !isValidBrandId(assetId)) {
      res.status(400).json({ error: 'Invalid brand or asset ID format.' });
      return;
    }
    try {
      const asset = await resolveStorage(req).getContentAsset(brandId, assetId);
      if (!asset) {
        res.status(404).json({ error: 'Content asset not found.' });
        return;
      }
      res.json({ asset });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to load content asset.',
        'GET /api/brands/:id/content-assets/:assetId',
      );
    }
  });

  app.patch('/api/brands/:id/content-assets/:assetId', async (req, res) => {
    const brandId = req.params.id;
    const assetId = req.params.assetId;
    if (!isValidBrandId(brandId) || !isValidBrandId(assetId)) {
      res.status(400).json({ error: 'Invalid brand or asset ID format.' });
      return;
    }
    if (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }
    try {
      const asset = await resolveStorage(req).updateContentAsset(
        brandId,
        assetId,
        req.body as UpdateContentAssetInput,
      );
      if (!asset) {
        res.status(404).json({ error: 'Content asset not found.' });
        return;
      }
      res.json({ asset });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to update content asset.',
        'PATCH /api/brands/:id/content-assets/:assetId',
      );
    }
  });

  app.post('/api/brands/:id/content-assets/:assetId/versions', async (req, res) => {
    const brandId = req.params.id;
    const assetId = req.params.assetId;
    if (!isValidBrandId(brandId) || !isValidBrandId(assetId)) {
      res.status(400).json({ error: 'Invalid brand or asset ID format.' });
      return;
    }
    if (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }
    try {
      const asset = await resolveStorage(req).createContentAssetVersion(
        brandId,
        assetId,
        req.body as CreateContentAssetVersionInput,
      );
      if (!asset) {
        res.status(404).json({ error: 'Content asset not found.' });
        return;
      }
      res.status(201).json({ asset });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to create content asset version.',
        'POST /api/brands/:id/content-assets/:assetId/versions',
      );
    }
  });

  app.delete('/api/brands/:id/content-assets/:assetId', async (req, res) => {
    const brandId = req.params.id;
    const assetId = req.params.assetId;
    if (!isValidBrandId(brandId) || !isValidBrandId(assetId)) {
      res.status(400).json({ error: 'Invalid brand or asset ID format.' });
      return;
    }
    try {
      const deleted = await resolveStorage(req).deleteContentAsset(brandId, assetId);
      if (!deleted) {
        res.status(404).json({ error: 'Content asset not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (err) {
      handleModuleError(
        res,
        err,
        'Failed to delete content asset.',
        'DELETE /api/brands/:id/content-assets/:assetId',
      );
    }
  });

  const handleVoiceTranscribe = async (req: Request, res: Response, routeBrandId?: string) => {
    const requestId = crypto.randomUUID();

    let verifiedBrandName: string | undefined;
    let verifiedBrandIndustry: string | undefined;
    let verifiedBrandId: string | undefined;

    if (routeBrandId !== undefined) {
      const normalizedBrandId = routeBrandId.trim();
      if (!isValidBrandId(normalizedBrandId)) {
        res.status(400).json({ error: 'Invalid brand ID.', requestId });
        return;
      }

      if (
        typeof req.body === 'object' &&
        req.body !== null &&
        !Array.isArray(req.body) &&
        typeof (req.body as { brandId?: unknown }).brandId === 'string' &&
        (req.body as { brandId: string }).brandId.trim() &&
        (req.body as { brandId: string }).brandId.trim() !== normalizedBrandId
      ) {
        res.status(400).json({
          error: 'Request brandId does not match route brand scope.',
          requestId,
        });
        return;
      }

      try {
        const brand = await resolveStorage(req).getBrand(normalizedBrandId, false);
        if (!brand) {
          res.status(404).json({ error: 'Brand not found.', requestId });
          return;
        }
        verifiedBrandId = brand.id;
        verifiedBrandName = brand.brandName;
        verifiedBrandIndustry = brand.industry;
      } catch (err) {
        handleModuleError(
          res,
          err,
          'Failed to verify brand access for voice transcription.',
          'POST /api/brands/:id/voice/transcribe',
        );
        return;
      }
    }

    const validation = validateVoiceTranscribeBody(req.body);
    if (validation.error || !validation.data) {
      res.status(validation.statusCode ?? 400).json({
        error: validation.error ?? 'Invalid voice transcription request.',
        requestId,
      });
      return;
    }

    // Enforce verified server-side brand metadata when scoped to a brand (never trust spoofed brand context)
    const enrichedInput = verifiedBrandId
      ? {
          ...validation.data,
          fieldContext: {
            ...validation.data.fieldContext,
            brandName: verifiedBrandName,
            brandIndustry: verifiedBrandIndustry,
          },
        }
      : validation.data;

    try {
      const result = await transcribeVoice(enrichedInput, {
        requestId,
        brandId: verifiedBrandId,
        stage: 'voice-transcribe',
      });
      res.json(result);
    } catch (err) {
      if (err instanceof GeminiVoiceValidationError) {
        res.status(err.statusCode).json({
          error: err.message,
          errorCategory: err.errorCategory,
          requestId,
        });
        return;
      }
      if (err instanceof GeminiConfigError) {
        sendGatewaySafeError(res, err.statusCode, err.message, {
          errorCategory: err.errorCategory,
          requestId,
        });
        return;
      }
      if (err instanceof GeminiTimeoutError) {
        sendGatewaySafeError(res, err.statusCode, err.message, {
          errorCategory: err.errorCategory,
          requestId,
        });
        return;
      }
      if (err instanceof GeminiProviderError) {
        sendGatewaySafeError(res, err.statusCode, err.message, {
          errorCategory: err.errorCategory,
          requestId,
          retryAfterSeconds: err.retryAfterSeconds,
        });
        return;
      }
      logSanitizedApiError(
        routeBrandId ? 'POST /api/brands/:id/voice/transcribe' : 'POST /api/voice/transcribe',
        err,
        requestId,
      );
      sendGatewaySafeError(res, 502, 'Voice transcription failed. Please try again.', {
        errorCategory: 'provider_unavailable',
        requestId,
      });
    }
  };

  app.post('/api/voice/transcribe', async (req, res) => {
    await handleVoiceTranscribe(req, res);
  });

  app.post('/api/brands/:id/voice/transcribe', async (req, res) => {
    await handleVoiceTranscribe(req, res, req.params.id);
  });

  app.put('/api/profile', async (req, res) => {
    if (
      req.body !== undefined &&
      (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body))
    ) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }
    try {
      const patch = (req.body ?? {}) as Partial<UserProfile>;
      const profile = await resolveStorage(req).updateProfile(patch);
      res.json({ profile });
    } catch (err) {
      handleInternalApiError(res, err, 'PUT /api/profile', 'Failed to update profile.');
    }
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const typedErr = err as { type?: string; status?: number };
    if (typedErr?.type === 'entity.too.large' || typedErr?.status === 413) {
      res.status(413).json({ error: 'Request payload exceeds the allowed size limit.' });
      return;
    }
    if (typedErr?.type === 'entity.parse.failed' || typedErr?.status === 400) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    logSanitizedApiError('express_error_middleware', err);
    res.status(500).json({ error: 'Unexpected server error.' });
  });

  return app;
}
