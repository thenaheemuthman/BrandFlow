import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  BrandAccessError,
  CalendarValidationError,
  ContentAssetValidationError,
  LocalJsonStorageRepository,
  SupabasePersistenceError,
  SupabaseStorageRepository,
  validateServerBrandInput,
} from './storage.ts';
import type { BrandFormInput, StrategyModuleKey } from '../src/types/brand.ts';

function makeBrandInput(overrides: Partial<BrandFormInput> = {}): BrandFormInput {
  return {
    brandName: 'Solstice Health',
    businessDescription: 'Preventive diagnostics and personalized wellness membership.',
    industry: 'Health & Wellness',
    productsOrServices: 'Annual biomarker panels and clinician care plans',
    targetMarket: 'Health-conscious professionals ages 28-55',
    primaryLocation: 'Austin, TX',
    websiteUrl: 'https://solstice.example.com',
    ...overrides,
  };
}

test('LocalJsonStorageRepository persists brands and activities across instances', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'brandflow-test-'));
  try {
    const repo1 = new LocalJsonStorageRepository('user-owner', 'owner@example.com', tempDir);
    const initialBrands = await repo1.listBrands();
    assert.equal(initialBrands.length, 0);

    const created = await repo1.createBrand(makeBrandInput());

    assert.equal(created.brandName, 'Solstice Health');
    assert.equal(created.userId, 'user-owner');
    assert.ok(created.id);

    // Re-instantiate repository pointing to same disk directory to verify persistence
    const repo2 = new LocalJsonStorageRepository('user-owner', 'owner@example.com', tempDir);
    const persistedBrands = await repo2.listBrands();
    assert.equal(persistedBrands.length, 1);
    assert.equal(persistedBrands[0].id, created.id);

    const updated = await repo2.updateBrand(created.id, {
      brandName: 'Solstice Health Clinic',
      businessDescription: 'Preventive diagnostics and personalized longevity care.',
      industry: 'Health & Wellness',
      productsOrServices: 'Biomarker panels and longevity memberships',
      targetMarket: 'Executives and proactive adults',
      primaryLocation: 'Austin, TX',
    });
    assert.equal(updated?.brandName, 'Solstice Health Clinic');

    const activities = await repo2.listActivities(created.id);
    assert.equal(activities.length, 2);
    assert.equal(activities[0].type, 'brand_updated');
    assert.equal(activities[1].type, 'brand_created');

    const deleted = await repo2.deleteBrand(created.id);
    assert.equal(deleted, true);
    assert.equal((await repo2.listBrands()).length, 0);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('LocalJsonStorageRepository creates, retrieves, updates, lists, and syncs strategy modules', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'brandflow-modules-'));
  try {
    const repo = new LocalJsonStorageRepository('user-owner', 'owner@example.com', tempDir);
    const brand = await repo.createBrand(makeBrandInput());
    const initialUpdatedAt = brand.updatedAt;

    assert.equal(await repo.getBrandModule(brand.id, 'brandFoundation'), null);
    assert.deepEqual(await repo.listBrandModules(brand.id), []);

    // Wait 2ms so updatedAt advances deterministically
    await new Promise((resolve) => setTimeout(resolve, 2));

    // Create strategy module
    const createdModule = await repo.upsertBrandModule(brand.id, 'brandFoundation', {
      status: 'in_progress',
      content: {
        mission: 'Deliver proactive longevity care.',
        vision: 'Make preventive diagnostics accessible.',
        values: ['Clarity', 'Rigor', 'Empathy'],
      },
      promptId: 'brand_foundation_core',
      promptVersion: '1.0.0',
      model: 'gemini-4-hydrogen',
      generatedAt: '2026-11-14T12:00:00.000Z',
    });

    assert.ok(createdModule.id);
    assert.equal(createdModule.brandId, brand.id);
    assert.equal(createdModule.userId, 'user-owner');
    assert.equal(createdModule.moduleKey, 'brandFoundation');
    assert.equal(createdModule.status, 'in_progress');
    assert.equal(createdModule.promptId, 'brand_foundation_core');
    assert.equal(createdModule.promptVersion, '1.0.0');
    assert.equal(createdModule.model, 'gemini-4-hydrogen');
    assert.deepEqual(createdModule.content, {
      mission: 'Deliver proactive longevity care.',
      vision: 'Make preventive diagnostics accessible.',
      values: ['Clarity', 'Rigor', 'Empathy'],
    });

    // Retrieve strategy module
    const fetched = await repo.getBrandModule(brand.id, 'brandFoundation');
    assert.deepEqual(fetched, createdModule);

    // Brand status & updatedAt synchronized, unrelated module statuses preserved
    const afterCreateBrand = await repo.getBrand(brand.id, false);
    assert.ok(afterCreateBrand);
    assert.equal(afterCreateBrand.moduleStatuses.brandFoundation, 'in_progress');
    assert.equal(afterCreateBrand.moduleStatuses.brandMessaging, 'not_started');
    assert.equal(afterCreateBrand.moduleStatuses.customerIntelligence, 'not_started');
    assert.equal(afterCreateBrand.moduleStatuses.contentStudio, 'not_started');
    assert.notEqual(afterCreateBrand.updatedAt, initialUpdatedAt);

    // Update existing module to completed (partial update must preserve content & provenance)
    const completedModule = await repo.upsertBrandModule(brand.id, 'brandFoundation', {
      status: 'completed',
    });

    assert.equal(completedModule.id, createdModule.id);
    assert.equal(completedModule.status, 'completed');
    assert.deepEqual(completedModule.content, createdModule.content);
    assert.equal(completedModule.promptId, 'brand_foundation_core');
    assert.equal(completedModule.promptVersion, '1.0.0');

    // Add second Phase 2A module and verify listing + unrelated preservation
    await repo.upsertBrandModule(brand.id, 'brandMessaging', {
      status: 'in_progress',
      content: { coreMessage: 'Evidence-led preventive medicine.' },
    });

    const modules = await repo.listBrandModules(brand.id);
    assert.equal(modules.length, 2);
    assert.deepEqual(
      modules.map((m) => m.moduleKey),
      ['brandFoundation', 'brandMessaging'],
    );

    const afterSecondUpdateBrand = await repo.getBrand(brand.id, false);
    assert.ok(afterSecondUpdateBrand);
    assert.equal(afterSecondUpdateBrand.moduleStatuses.brandFoundation, 'completed');
    assert.equal(afterSecondUpdateBrand.moduleStatuses.brandMessaging, 'in_progress');
    assert.equal(afterSecondUpdateBrand.moduleStatuses.marketingStrategy, 'not_started');
    assert.equal(afterSecondUpdateBrand.moduleStatuses.contentCalendar, 'not_started');

    // Verify activity tracking events recorded
    const activities = await repo.listActivities(brand.id);
    assert.equal(activities[0].type, 'module_updated');
    assert.match(activities[0].description, /Brand Messaging/);
    assert.equal(activities[1].type, 'module_completed');
    assert.match(activities[1].description, /Brand Foundation/);
    assert.equal(activities[2].type, 'module_updated');
    assert.match(activities[2].description, /Brand Foundation/);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('LocalJsonStorageRepository enforces brand isolation, ownership, validation, and cascade delete', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'brandflow-isolation-'));
  try {
    const ownerRepo = new LocalJsonStorageRepository('user-owner', 'owner@example.com', tempDir);
    const otherUserRepo = new LocalJsonStorageRepository('user-other', 'other@example.com', tempDir);

    const brandA = await ownerRepo.createBrand(makeBrandInput({ brandName: 'Brand Alpha' }));
    const brandB = await ownerRepo.createBrand(makeBrandInput({ brandName: 'Brand Beta' }));

    await ownerRepo.upsertBrandModule(brandA.id, 'brandFoundation', {
      status: 'completed',
      content: { mission: 'Alpha only mission' },
    });
    await ownerRepo.upsertBrandModule(brandB.id, 'brandMessaging', {
      status: 'in_progress',
      content: { positioning: 'Beta only positioning' },
    });

    // Cross-brand isolation within same owner
    const brandAModules = await ownerRepo.listBrandModules(brandA.id);
    const brandBModules = await ownerRepo.listBrandModules(brandB.id);
    assert.equal(brandAModules.length, 1);
    assert.equal(brandAModules[0].moduleKey, 'brandFoundation');
    assert.equal(await ownerRepo.getBrandModule(brandA.id, 'brandMessaging'), null);
    assert.equal(brandBModules.length, 1);
    assert.equal(brandBModules[0].moduleKey, 'brandMessaging');
    assert.equal(await ownerRepo.getBrandModule(brandB.id, 'brandFoundation'), null);

    // Cross-user ownership enforcement before read or write
    await assert.rejects(
      () => otherUserRepo.listBrandModules(brandA.id),
      /Brand not found or access denied/,
    );
    await assert.rejects(
      () => otherUserRepo.getBrandModule(brandA.id, 'brandFoundation'),
      /Brand not found or access denied/,
    );
    await assert.rejects(
      () =>
        otherUserRepo.upsertBrandModule(brandA.id, 'brandFoundation', {
          status: 'completed',
          content: { mission: 'Tampered' },
        }),
      /Brand not found or access denied/,
    );

    // Marketing Strategy module persists cleanly and updates brand module status
    const msMod = await ownerRepo.upsertBrandModule(brandA.id, 'marketingStrategy', {
      status: 'in_progress',
      content: { goals: [{ id: 'g1', title: 'Grow pipeline', approved: true }] },
      promptId: 'marketing_strategy_goals_objectives',
      promptVersion: '1.0.0',
    });
    assert.equal(msMod.moduleKey, 'marketingStrategy');
    assert.equal(msMod.status, 'in_progress');

    // Content Strategy module persists cleanly and updates brand module status
    const csMod = await ownerRepo.upsertBrandModule(brandA.id, 'contentStrategy', {
      status: 'in_progress',
      content: { objectives: [{ id: 'cobj-1', title: 'Build Authority', approved: true }] },
      promptId: 'content_strategy_objectives',
      promptVersion: '1.0.0',
    });
    assert.equal(csMod.moduleKey, 'contentStrategy');
    assert.equal(csMod.status, 'in_progress');

    // Invalid module keys & invalid content rejected
    await assert.rejects(
      () =>
        ownerRepo.upsertBrandModule(
          brandA.id,
          'contentCalendar' as StrategyModuleKey,
          { status: 'in_progress', content: {} },
        ),
      /Unsupported strategy module key/,
    );
    await assert.rejects(
      () =>
        ownerRepo.upsertBrandModule(brandA.id, 'brandFoundation', {
          content: ['invalid'] as unknown as Record<string, unknown>,
        }),
      /JSON object/,
    );

    // Deleting brandA cascades its strategy modules without touching brandB
    assert.equal(await ownerRepo.deleteBrand(brandA.id), true);
    await assert.rejects(
      () => ownerRepo.listBrandModules(brandA.id),
      /Brand not found or access denied/,
    );
    const remainingBrandBModules = await ownerRepo.listBrandModules(brandB.id);
    assert.equal(remainingBrandBModules.length, 1);
    assert.equal(remainingBrandBModules[0].brandId, brandB.id);

    // Confirm persisted JSON file has zero orphaned modules for brandA
    const rawDb = JSON.parse(
      await fs.readFile(path.join(tempDir, 'brandflow-db.json'), 'utf-8'),
    ) as { brandModules: Array<{ brandId: string }> };
    assert.equal(
      rawDb.brandModules.some((m) => m.brandId === brandA.id),
      false,
    );
    assert.equal(rawDb.brandModules.length, 1);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('SupabaseStorageRepository sends owner JWT, checks ownership, syncs statuses, and prevents cross-user access', async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];

  const ownerId = '11111111-1111-4111-8111-111111111111';
  const brandId = '22222222-2222-4222-8222-222222222222';
  const foreignBrandId = '33333333-3333-4333-8333-333333333333';

  let storedModule: Record<string, unknown> | null = null;
  let brandModuleStatuses = {
    brandFoundation: 'not_started',
    brandMessaging: 'not_started',
    customerIntelligence: 'completed',
    marketingStrategy: 'not_started',
    contentStrategy: 'not_started',
    contentCalendar: 'not_started',
    contentStudio: 'not_started',
  };

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({ url, method, headers, body });

    if (url.includes(`brands?id=eq.${encodeURIComponent(brandId)}`) && method === 'GET') {
      return new Response(
        JSON.stringify([
          {
            id: brandId,
            user_id: ownerId,
            brand_name: 'Solstice Health',
            business_description: 'Preventive diagnostics.',
            industry: 'Health & Wellness',
            products_or_services: 'Biomarker panels',
            target_market: 'Adults',
            primary_location: 'Austin, TX',
            website_url: '',
            social_links: '',
            existing_mission: '',
            existing_vision: '',
            marketing_challenges: '',
            business_goals: '',
            competitors: '',
            additional_notes: '',
            module_statuses: brandModuleStatuses,
            content_pieces_count: 0,
            pending_approvals_count: 0,
            created_at: '2026-11-14T10:00:00.000Z',
            updated_at: '2026-11-14T10:00:00.000Z',
            last_accessed_at: '2026-11-14T10:00:00.000Z',
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes(`brands?id=eq.${encodeURIComponent(foreignBrandId)}`) && method === 'GET') {
      return new Response(JSON.stringify([]), { status: 200 });
    }

    if (url.includes('/rest/v1/brand_strategy_modules') && method === 'GET') {
      return new Response(JSON.stringify(storedModule ? [storedModule] : []), { status: 200 });
    }

    if (url.includes('/rest/v1/brand_strategy_modules') && method === 'POST') {
      const payload = JSON.parse(body ?? '{}') as Record<string, unknown>;
      storedModule = {
        id: '44444444-4444-4444-8444-444444444444',
        created_at: '2026-11-14T12:00:00.000Z',
        ...payload,
      };
      return new Response(JSON.stringify([storedModule]), { status: 201 });
    }

    if (url.includes('/rest/v1/brand_strategy_modules') && method === 'PATCH') {
      const payload = JSON.parse(body ?? '{}') as Record<string, unknown>;
      storedModule = { ...(storedModule ?? {}), ...payload };
      return new Response(JSON.stringify([storedModule]), { status: 200 });
    }

    if (url.includes('/rest/v1/brands?') && method === 'PATCH') {
      const payload = JSON.parse(body ?? '{}') as { module_statuses?: typeof brandModuleStatuses };
      if (payload.module_statuses) {
        brandModuleStatuses = payload.module_statuses;
      }
      return new Response(null, { status: 204 });
    }

    if (url.includes('/rest/v1/brand_activities') && method === 'POST') {
      const payload = JSON.parse(body ?? '{}') as { type?: string };
      const allowed = new Set([
        'brand_created',
        'brand_updated',
        'workspace_accessed',
        'brand_deleted',
        'module_updated',
        'module_completed',
      ]);
      if (!payload.type || !allowed.has(payload.type)) {
        return new Response(
          JSON.stringify({
            message:
              'new row for relation "brand_activities" violates check constraint "brand_activities_type_check"',
          }),
          { status: 400 },
        );
      }
      return new Response(null, { status: 201 });
    }

    return new Response('Unexpected request', { status: 500 });
  }) as typeof fetch;

  try {
    const repo = new SupabaseStorageRepository(
      'https://example.supabase.co',
      'anon-key',
      'owner-jwt-token',
      ownerId,
      'owner@example.com',
    );

    // Cross-user / non-owned brand denied before module query executes
    await assert.rejects(
      () => repo.listBrandModules(foreignBrandId),
      /Brand not found or access denied/,
    );
    await assert.rejects(
      () => repo.getBrandModule(foreignBrandId, 'brandFoundation'),
      /Brand not found or access denied/,
    );

    // Create in_progress module -> emits module_updated and passes brand_activities_type_check
    const inProgress = await repo.upsertBrandModule(brandId, 'brandFoundation', {
      status: 'in_progress',
      content: { mission: 'Initial positioning draft.' },
      promptId: 'brand_foundation_core',
      promptVersion: '1.0.0',
      model: 'gemini-4-hydrogen',
    });
    assert.equal(inProgress.status, 'in_progress');
    assert.equal(brandModuleStatuses.brandFoundation, 'in_progress');

    // Update module -> completed -> emits module_completed, preserves unrelated statuses
    const saved = await repo.upsertBrandModule(brandId, 'brandFoundation', {
      status: 'completed',
      content: { values: ['Integrity'] },
      promptId: 'brand_foundation_core',
      promptVersion: '1.0.0',
      model: 'gemini-4-hydrogen',
    });

    assert.equal(saved.status, 'completed');
    assert.equal(brandModuleStatuses.brandFoundation, 'completed');
    assert.equal(brandModuleStatuses.customerIntelligence, 'completed');
    assert.equal(brandModuleStatuses.brandMessaging, 'not_started');

    const listed = await repo.listBrandModules(brandId);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, saved.id);

    // Deleting an existing module removes only that module and resets its status on brand
    let deleteCallMade = false;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (url.includes('/rest/v1/brand_strategy_modules') && method === 'DELETE') {
        deleteCallMade = true;
        calls.push({ url, method, headers });
        if (!storedModule) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        const deleted = storedModule;
        storedModule = null;
        return new Response(JSON.stringify([deleted]), { status: 200 });
      }
      return prevFetch(input, init);
    }) as typeof fetch;

    const deletedExisting = await repo.deleteBrandModule(brandId, 'brandFoundation');
    assert.equal(deletedExisting, true);
    assert.equal(deleteCallMade, true);
    assert.equal(brandModuleStatuses.brandFoundation, 'not_started');
    assert.equal(brandModuleStatuses.customerIntelligence, 'completed');
    assert.equal(brandModuleStatuses.brandMessaging, 'not_started');

    const deletedMissing = await repo.deleteBrandModule(brandId, 'brandFoundation');
    assert.equal(deletedMissing, false);

    // Every Supabase request used anonKey + authenticated user Bearer JWT
    assert.ok(calls.length > 0);
    for (const call of calls) {
      assert.equal(call.headers.apikey, 'anon-key');
      assert.equal(call.headers.Authorization, 'Bearer owner-jwt-token');
    }

    const activityCalls = calls.filter((c) => c.url.includes('/rest/v1/brand_activities'));
    assert.equal(activityCalls.length, 3);
    assert.match(activityCalls[0].body ?? '', /module_updated/);
    assert.match(activityCalls[1].body ?? '', /module_completed/);
    assert.match(activityCalls[2].body ?? '', /module_updated/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('brand_activities_type_check SQL constraint and schema match all Phase 1 and Phase 2A activity types', async () => {
  const migrationSql = await fs.readFile(
    path.resolve(process.cwd(), 'supabase/migrations/20261115_phase2a_brand_activities_module_updated.sql'),
    'utf-8',
  );
  const schemaSql = await fs.readFile(
    path.resolve(process.cwd(), 'supabase/schema.sql'),
    'utf-8',
  );

  const expectedTypes = [
    'brand_created',
    'brand_updated',
    'workspace_accessed',
    'brand_deleted',
    'module_updated',
    'module_completed',
  ];

  for (const sql of [migrationSql, schemaSql]) {
    assert.match(sql, /brand_activities_type_check/);
    for (const activityType of expectedTypes) {
      assert.match(sql, new RegExp(`'${activityType}'`));
    }
  }

  // Verify Phase 1 repository flows still emit all 4 existing Phase 1 activity types
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'brandflow-phase1-activities-'));
  try {
    const repo = new LocalJsonStorageRepository('user-owner', 'owner@example.com', tempDir);
    const brand = await repo.createBrand(makeBrandInput());
    await repo.getBrand(brand.id, true);
    await repo.updateBrand(brand.id, makeBrandInput({ brandName: 'Solstice Clinic' }));
    await repo.deleteBrand(brand.id);

    const activities = await repo.listActivities();
    assert.deepEqual(
      activities.map((a) => a.type),
      ['brand_deleted', 'brand_updated', 'workspace_accessed', 'brand_created'],
    );
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('LocalJsonStorageRepository deleteBrandModule removes only requested module, resets status, and enforces ownership', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'brandflow-delete-module-'));
  try {
    const ownerRepo = new LocalJsonStorageRepository('user-owner', 'owner@example.com', tempDir);
    const otherUserRepo = new LocalJsonStorageRepository('user-other', 'other@example.com', tempDir);

    const brand = await ownerRepo.createBrand(makeBrandInput({ brandName: 'Delta Labs' }));
    await ownerRepo.upsertBrandModule(brand.id, 'brandFoundation', {
      status: 'completed',
      content: { mission: 'Build durable systems.' },
    });
    await ownerRepo.upsertBrandModule(brand.id, 'brandMessaging', {
      status: 'in_progress',
      content: { tagline: 'Built to endure.' },
    });

    const beforeDelete = await ownerRepo.getBrand(brand.id, false);
    assert.ok(beforeDelete);
    const updatedBeforeDelete = beforeDelete.updatedAt;

    await new Promise((resolve) => setTimeout(resolve, 2));

    // Cross-user delete must fail
    await assert.rejects(
      () => otherUserRepo.deleteBrandModule(brand.id, 'brandFoundation'),
      /Brand not found or access denied/,
    );

    // Unsupported key rejected
    await assert.rejects(
      () => ownerRepo.deleteBrandModule(brand.id, 'contentCalendar' as StrategyModuleKey),
      /Unsupported strategy module key/,
    );

    // Delete brandFoundation only
    const removed = await ownerRepo.deleteBrandModule(brand.id, 'brandFoundation');
    assert.equal(removed, true);

    assert.equal(await ownerRepo.getBrandModule(brand.id, 'brandFoundation'), null);
    const remainingMessaging = await ownerRepo.getBrandModule(brand.id, 'brandMessaging');
    assert.ok(remainingMessaging);
    assert.equal(remainingMessaging.status, 'in_progress');
    assert.deepEqual(remainingMessaging.content, { tagline: 'Built to endure.' });

    const afterDeleteBrand = await ownerRepo.getBrand(brand.id, false);
    assert.ok(afterDeleteBrand);
    assert.equal(afterDeleteBrand.moduleStatuses.brandFoundation, 'not_started');
    assert.equal(afterDeleteBrand.moduleStatuses.brandMessaging, 'in_progress');
    assert.notEqual(afterDeleteBrand.updatedAt, updatedBeforeDelete);

    const activities = await ownerRepo.listActivities(brand.id);
    assert.equal(activities[0].type, 'module_updated');
    assert.match(activities[0].description, /Removed Brand Foundation/);

    // Deleting a non-existent module returns false without error
    assert.equal(await ownerRepo.deleteBrandModule(brand.id, 'brandFoundation'), false);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('validateServerBrandInput rejects invalid payloads', () => {
  assert.ok(
    validateServerBrandInput({
      brandName: 'A',
      businessDescription: 'Too short',
      industry: 'Retail',
      productsOrServices: 'Goods',
      targetMarket: 'Everyone',
      primaryLocation: 'NYC',
    }),
  );

  assert.equal(
    validateServerBrandInput({
      brandName: 'Acme Studio',
      businessDescription: 'Independent architectural lighting design and manufacturing.',
      industry: 'Real Estate & Architecture',
      productsOrServices: 'Custom architectural luminaires',
      targetMarket: 'Commercial interior architects',
      primaryLocation: 'Chicago, IL',
      websiteUrl: 'https://acme.example.com',
    }),
    null,
  );
});

test('Phase 2B Content Strategy SQL migration and schema.sql include contentStrategy in chk_brand_strategy_modules_module_key', async () => {
  const migrationSql = await fs.readFile(
    path.resolve(
      process.cwd(),
      'supabase/migrations/20261120_phase2b_content_strategy_module_key.sql',
    ),
    'utf-8',
  );
  const schemaSql = await fs.readFile(
    path.resolve(process.cwd(), 'supabase/schema.sql'),
    'utf-8',
  );

  for (const sql of [migrationSql, schemaSql]) {
    assert.match(sql, /chk_brand_strategy_modules_module_key/);
    assert.match(sql, /'brandFoundation'/);
    assert.match(sql, /'brandMessaging'/);
    assert.match(sql, /'customerIntelligence'/);
    assert.match(sql, /'marketingStrategy'/);
    assert.match(sql, /'contentStrategy'/);
  }
});

test('LocalJsonStorageRepository supports multi-calendar CRUD, batch upsert replaceBatchIndex, moduleStatuses sync, isolation, and cascade delete', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'brandflow-calendar-storage-'));
  try {
    const ownerRepo = new LocalJsonStorageRepository('user-owner', 'owner@example.com', tempDir);
    const otherRepo = new LocalJsonStorageRepository('user-other', 'other@example.com', tempDir);

    const brandA = await ownerRepo.createBrand(makeBrandInput({ brandName: 'Brand Alpha' }));
    const brandB = await ownerRepo.createBrand(makeBrandInput({ brandName: 'Brand Beta' }));

    const cal1 = await ownerRepo.createContentCalendar(brandA.id, {
      name: 'Dec 2026 30-Day Calendar',
      startDate: '2026-12-01',
      endDate: '2026-12-30',
      durationDays: 30,
      status: 'generating',
      settings: {
        startDate: '2026-12-01',
        durationDays: 30,
        selectedPlatforms: ['LinkedIn', 'Email Newsletter'],
        postsPerWeek: 4,
        postingFrequencyLabel: '4 posts/week',
        preferredPostingDays: ['Monday', 'Tuesday', 'Thursday', 'Friday'],
        preferredPostingTime: '09:00 AM',
        campaignObjectiveFocus: '',
        contentMixPreference: '',
        teamCapacityNote: '',
        specialDatesOrConstraints: '',
      },
      generationState: {
        totalBatches: 4,
        completedBatches: 0,
        batches: [],
        suppliedFactsUsed: [],
        missingContextNotes: [],
        researchCaveat: '',
      },
    });
    const cal2 = await ownerRepo.createContentCalendar(brandA.id, {
      name: 'Jan 2027 Launch Calendar',
      startDate: '2027-01-01',
      endDate: '2027-01-30',
      durationDays: 30,
      status: 'draft',
      settings: {
        startDate: '2027-01-01',
        durationDays: 30,
        selectedPlatforms: ['LinkedIn'],
        postsPerWeek: 3,
        postingFrequencyLabel: '3 posts/week',
        preferredPostingDays: ['Tuesday', 'Thursday', 'Saturday'],
        preferredPostingTime: '09:00 AM',
        campaignObjectiveFocus: '',
        contentMixPreference: '',
        teamCapacityNote: '',
        specialDatesOrConstraints: '',
      },
    });

    // Multiple calendars per brand supported and strictly brand-isolated
    assert.equal((await ownerRepo.listContentCalendars(brandA.id)).length, 2);
    assert.equal((await ownerRepo.listContentCalendars(brandB.id)).length, 0);
    assert.equal(await ownerRepo.getContentCalendar(brandB.id, cal1.id), null);

    // Non-owner blocked
    await assert.rejects(
      () => otherRepo.listContentCalendars(brandA.id),
      /Brand not found or access denied/,
    );

    // Batch upsert items + safe replaceBatchIndex retry preserves other batches
    const week1Initial = await ownerRepo.createContentCalendarItems(
      brandA.id,
      cal1.id,
      [
        {
          scheduledDate: '2026-12-02',
          platform: 'LinkedIn',
          title: 'Week 1 Initial Post',
          contentPillar: 'Positioning',
          contentFormat: 'Carousel',
          targetAudience: 'B2B Founders',
          contentObjective: 'Build authority',
          coreMessage: 'Initial brief',
          batchIndex: 0,
        },
      ],
      0,
    );
    assert.equal(week1Initial.length, 1);

    await ownerRepo.createContentCalendarItems(
      brandA.id,
      cal1.id,
      [
        {
          scheduledDate: '2026-12-09',
          platform: 'Email Newsletter',
          title: 'Week 2 Preserved Post',
          contentPillar: 'Systems',
          contentFormat: 'Essay',
          targetAudience: 'B2B Founders',
          contentObjective: 'Build authority',
          coreMessage: 'Week 2 brief',
          batchIndex: 1,
        },
      ],
      1,
    );

    // Retry Week 1 (replaceBatchIndex: 0) replaces only batch 0 and preserves batch 1
    await ownerRepo.createContentCalendarItems(
      brandA.id,
      cal1.id,
      [
        {
          scheduledDate: '2026-12-03',
          platform: 'LinkedIn',
          title: 'Week 1 Retried Post',
          contentPillar: 'Positioning',
          contentFormat: 'Carousel',
          targetAudience: 'B2B Founders',
          contentObjective: 'Build authority',
          coreMessage: 'Retried brief',
          batchIndex: 0,
        },
      ],
      0,
    );

    const fullCal = await ownerRepo.getContentCalendar(brandA.id, cal1.id);
    assert.ok(fullCal);
    assert.equal(fullCal.items.length, 2);
    assert.equal(fullCal.items.some((i) => i.title === 'Week 1 Initial Post'), false);
    assert.equal(fullCal.items.some((i) => i.title === 'Week 1 Retried Post'), true);
    assert.equal(fullCal.items.some((i) => i.title === 'Week 2 Preserved Post'), true);

    // Manual item create, update (reschedule + workflow status), and delete
    const manualItem = await ownerRepo.createContentCalendarItem(brandA.id, cal1.id, {
      scheduledDate: '2026-12-15',
      platform: 'LinkedIn',
      title: 'Manual Founder Note',
      contentPillar: 'Authority',
      contentFormat: 'Text Post',
      targetAudience: 'B2B Founders',
      contentObjective: 'Share practical lessons',
      coreMessage: 'Share real lesson learned.',
      source: 'manual',
    });
    const updatedItem = await ownerRepo.updateContentCalendarItem(brandA.id, cal1.id, manualItem.id, {
      scheduledDate: '2026-12-16',
      workflowStatus: 'approved',
    });
    assert.equal(updatedItem?.scheduledDate, '2026-12-16');
    assert.equal(updatedItem?.workflowStatus, 'approved');

    // Cross-brand item update rejected cleanly
    assert.equal(
      await ownerRepo.updateContentCalendarItem(brandB.id, cal1.id, manualItem.id, { title: 'Tamper' }),
      null,
    );

    assert.equal(await ownerRepo.deleteContentCalendarItem(brandA.id, cal1.id, manualItem.id), true);

    // Updating calendar to active syncs brand.moduleStatuses.contentCalendar -> completed
    await ownerRepo.updateContentCalendar(brandA.id, cal1.id, { status: 'active' });
    const brandAfterActive = await ownerRepo.getBrand(brandA.id, false);
    assert.equal(brandAfterActive?.moduleStatuses.contentCalendar, 'completed');

    // Deleting calendar 1 leaves calendar 2 (draft -> in_progress)
    assert.equal(await ownerRepo.deleteContentCalendar(brandA.id, cal1.id), true);
    const brandAfterDel1 = await ownerRepo.getBrand(brandA.id, false);
    assert.equal(brandAfterDel1?.moduleStatuses.contentCalendar, 'in_progress');

    // Deleting brandA cascades remaining calendars & items cleanly
    assert.equal(await ownerRepo.deleteBrand(brandA.id), true);
    const rawDb = JSON.parse(
      await fs.readFile(path.join(tempDir, 'brandflow-db.json'), 'utf-8'),
    ) as { contentCalendars: unknown[]; contentCalendarItems: unknown[] };
    assert.equal(rawDb.contentCalendars.length, 0);
    assert.equal(rawDb.contentCalendarItems.length, 0);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('Phase 2B Content Calendar SQL migration and schema.sql define tables, constraints, RLS, and authenticated-only grants', async () => {
  const migrationSql = await fs.readFile(
    path.resolve(process.cwd(), 'supabase/migrations/20261121_phase2b_content_calendars.sql'),
    'utf-8',
  );
  const schemaSql = await fs.readFile(
    path.resolve(process.cwd(), 'supabase/schema.sql'),
    'utf-8',
  );

  for (const sql of [migrationSql, schemaSql]) {
    assert.match(sql, /create table if not exists public\.content_calendars/);
    assert.match(sql, /create table if not exists public\.content_calendar_items/);
    assert.match(sql, /content_calendars_status_check/);
    assert.match(sql, /content_calendar_items_workflow_status_check/);
    assert.match(sql, /enable row level security/);
    assert.match(sql, /revoke all on public\.content_calendars from anon/);
    assert.match(sql, /revoke all on public\.content_calendar_items from anon/);
    assert.match(sql, /grant select, insert, update, delete on public\.content_calendars to authenticated/);
    assert.match(sql, /grant select, insert, update, delete on public\.content_calendar_items to authenticated/);
  }
});

test('LocalJsonStorageRepository supports Content Studio CRUD, immutable versions, approved-snapshot protection, metrics sync, cross-brand isolation, and cascade delete', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'brandflow-studio-storage-'));
  try {
    const ownerRepo = new LocalJsonStorageRepository('user-owner', 'owner@example.com', tempDir);
    const otherRepo = new LocalJsonStorageRepository('user-other', 'other@example.com', tempDir);

    const brandA = await ownerRepo.createBrand(makeBrandInput({ brandName: 'Studio Brand A' }));
    const brandB = await ownerRepo.createBrand(makeBrandInput({ brandName: 'Studio Brand B' }));

    // Create a calendar + item on Brand A for valid calendar handoff linking
    const calA = await ownerRepo.createContentCalendar(brandA.id, {
      name: 'Dec 2026 Calendar',
      startDate: '2026-12-01',
      endDate: '2026-12-30',
      durationDays: 30,
      status: 'active',
      settings: {
        startDate: '2026-12-01',
        durationDays: 30,
        selectedPlatforms: ['LinkedIn'],
        postsPerWeek: 3,
        postingFrequencyLabel: '3 posts/week',
        preferredPostingDays: ['Tuesday', 'Thursday', 'Saturday'],
        preferredPostingTime: '09:00 AM',
        campaignObjectiveFocus: '',
        contentMixPreference: '',
        teamCapacityNote: '',
        specialDatesOrConstraints: '',
      },
    });
    const itemA = await ownerRepo.createContentCalendarItem(brandA.id, calA.id, {
      scheduledDate: '2026-12-03',
      platform: 'LinkedIn',
      title: 'Positioning Diagnostic Post',
      contentPillar: 'Positioning',
      contentFormat: 'Carousel',
      targetAudience: 'B2B Founders',
      contentObjective: 'Authority',
      coreMessage: 'Clarify positioning first.',
    });

    // Cross-brand calendar/item linking must be rejected
    await assert.rejects(
      () =>
        ownerRepo.createContentAsset(brandB.id, {
          calendarId: calA.id,
          calendarItemId: itemA.id,
          title: 'Cross-Brand Attempt',
          platform: 'LinkedIn',
          formatCategory: 'carousel',
          body: {
            hook: 'Hook',
            alternativeHooks: [],
            mainCopy: 'Copy',
            cta: 'CTA',
            hashtags: [],
            visualDirection: '',
            carouselSlides: [],
            videoScript: null,
            articleSections: [],
            adaptationNotes: '',
            suppliedFactsUsed: [],
            missingContextNotes: [],
            researchCaveat: '',
          },
        }),
      /does not belong to this brand/i,
    );

    // 1. Create asset linked to Brand A's calendar item -> creates initial v1 snapshot
    const created = await ownerRepo.createContentAsset(brandA.id, {
      calendarId: calA.id,
      calendarItemId: itemA.id,
      title: 'Positioning Diagnostic Draft',
      platform: 'LinkedIn',
      formatCategory: 'carousel',
      formatLabel: 'LinkedIn Carousel',
      contentPillar: 'Positioning',
      targetAudience: 'B2B Founders',
      contentObjective: 'Authority',
      toneOfVoice: 'Sharp',
      contentLength: 'medium',
      scheduledDate: '2026-12-03',
      workflowStatus: 'draft',
      source: 'ai_generated',
      body: {
        hook: 'Original v1 hook',
        alternativeHooks: [],
        mainCopy: 'Original v1 body copy',
        cta: 'Comment AUDIT',
        hashtags: ['#B2B'],
        visualDirection: 'Clean slides',
        carouselSlides: [
          { slideNumber: 1, headline: 'Slide 1', body: 'First insight', visualCue: 'Bold cover' },
        ],
        videoScript: null,
        articleSections: [],
        adaptationNotes: '',
        suppliedFactsUsed: ['Brand Positioning'],
        missingContextNotes: [],
        researchCaveat: 'Review before publishing.',
      },
      changeSummary: 'Initial AI draft',
      actionType: 'ai_generate',
    });

    assert.equal(created.currentVersionNumber, 1);
    assert.equal(created.versions.length, 1);
    assert.equal(created.versions[0].versionNumber, 1);
    assert.equal(created.workflowStatus, 'draft');

    // Brand metrics synced (in_progress, 1 piece, 0 pending approvals yet)
    const brandAfterCreate = await ownerRepo.getBrand(brandA.id, false);
    assert.equal(brandAfterCreate?.moduleStatuses.contentStudio, 'in_progress');
    assert.equal(brandAfterCreate?.contentPiecesCount, 1);
    assert.equal(brandAfterCreate?.pendingApprovalsCount, 0);

    // Strict brand and user isolation
    assert.equal((await ownerRepo.listContentAssets(brandB.id)).length, 0);
    assert.equal(await ownerRepo.getContentAsset(brandB.id, created.id), null);
    await assert.rejects(
      () => otherRepo.listContentAssets(brandA.id),
      /Brand not found or access denied/,
    );

    // 2. Move to ready_for_review -> pendingApprovalsCount increments to 1
    const inReview = await ownerRepo.updateContentAsset(brandA.id, created.id, {
      workflowStatus: 'ready_for_review',
    });
    assert.equal(inReview?.workflowStatus, 'ready_for_review');
    assert.equal((await ownerRepo.getBrand(brandA.id, false))?.pendingApprovalsCount, 1);

    // 3. Explicit human approval -> sets approvedAt and syncs moduleStatuses.contentStudio -> completed
    const approved = await ownerRepo.updateContentAsset(brandA.id, created.id, {
      workflowStatus: 'approved',
    });
    assert.equal(approved?.workflowStatus, 'approved');
    assert.ok(approved?.approvedAt);
    const brandAfterApprove = await ownerRepo.getBrand(brandA.id, false);
    assert.equal(brandAfterApprove?.moduleStatuses.contentStudio, 'completed');
    assert.equal(brandAfterApprove?.pendingApprovalsCount, 0);

    // 4. Editing body of an approved asset NEVER overwrites approved snapshot: preserves approved version + creates new version and moves status to in_progress
    const editedAfterApprove = await ownerRepo.updateContentAsset(brandA.id, created.id, {
      title: 'Positioning Diagnostic Draft (v2)',
      body: {
        ...created.body,
        hook: 'Revised v2 hook after approval',
      },
      changeSummary: 'Manual post-approval edit',
      actionType: 'manual_edit',
    });
    assert.ok(editedAfterApprove);
    assert.equal(editedAfterApprove.workflowStatus, 'in_progress');
    assert.ok(editedAfterApprove.currentVersionNumber >= 2);
    assert.ok(
      editedAfterApprove.versions.some((v) => v.body.hook === 'Original v1 hook'),
      'Approved v1 snapshot must remain preserved in version history',
    );
    assert.equal(editedAfterApprove.body.hook, 'Revised v2 hook after approval');

    // 5. Explicit createContentAssetVersion (e.g. AI refinement) increments version immutably
    const afterRefinement = await ownerRepo.createContentAssetVersion(brandA.id, created.id, {
      title: 'Positioning Diagnostic Draft (Refined)',
      body: {
        ...editedAfterApprove.body,
        hook: 'Refined hook v3',
      },
      source: 'edited_ai',
      changeSummary: 'Improved clarity with AI',
      actionType: 'ai_refine',
    });
    assert.ok(afterRefinement);
    assert.equal(afterRefinement.currentVersionNumber, editedAfterApprove.currentVersionNumber + 1);
    assert.equal(afterRefinement.versions.length, editedAfterApprove.versions.length + 1);

    // 6. Cross-brand delete blocked; owner delete succeeds & brand cascade cleans remaining assets/versions
    assert.equal(await ownerRepo.deleteContentAsset(brandB.id, created.id), false);

    const secondAsset = await ownerRepo.createContentAsset(brandA.id, {
      title: 'Cascade Test Asset',
      platform: 'LinkedIn',
      formatCategory: 'social_post',
      body: created.body,
    });
    assert.ok(secondAsset.id);

    assert.equal(await ownerRepo.deleteContentAsset(brandA.id, created.id), true);
    assert.equal(await ownerRepo.getContentAsset(brandA.id, created.id), null);

    // Cascade delete brand removes secondAsset and all versions
    assert.equal(await ownerRepo.deleteBrand(brandA.id), true);
    const rawDb = JSON.parse(
      await fs.readFile(path.join(tempDir, 'brandflow-db.json'), 'utf-8'),
    ) as { contentAssets: unknown[]; contentAssetVersions: unknown[] };
    assert.equal(rawDb.contentAssets.length, 0);
    assert.equal(rawDb.contentAssetVersions.length, 0);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('Phase 2B Content Studio SQL migration and schema.sql define tables, constraints, RLS, and authenticated-only grants', async () => {
  const migrationSql = await fs.readFile(
    path.resolve(process.cwd(), 'supabase/migrations/20261121_phase2b_content_studio.sql'),
    'utf-8',
  );
  const schemaSql = await fs.readFile(
    path.resolve(process.cwd(), 'supabase/schema.sql'),
    'utf-8',
  );

  for (const sql of [migrationSql, schemaSql]) {
    assert.match(sql, /create table if not exists public\.content_assets/);
    assert.match(sql, /create table if not exists public\.content_asset_versions/);
    assert.match(sql, /workflow_status text not null default 'draft' check/);
    assert.match(sql, /format_category text not null default 'social_post' check/);
    assert.match(sql, /content_length text not null default 'medium' check/);
    assert.match(sql, /create or replace function public\.set_updated_at\(\)[\s\S]*?set search_path = ''/i);
    assert.match(sql, /create or replace function public\.validate_content_asset_calendar_link\(\)[\s\S]*?set search_path = ''/i);
    assert.match(sql, /ci\.calendar_id = new\.calendar_id/);
    assert.match(sql, /and \(calendar_id is null or ci\.calendar_id = calendar_id\)/);
    assert.match(sql, /enable row level security/);
    assert.match(sql, /revoke all on public\.content_assets from anon/);
    assert.match(sql, /revoke all on public\.content_asset_versions from anon/);
    assert.match(sql, /grant select, insert, update, delete on public\.content_assets to authenticated/);
    assert.match(sql, /revoke update, delete on public\.content_asset_versions from authenticated/);
    assert.match(sql, /grant select, insert on public\.content_asset_versions to authenticated/);
    assert.doesNotMatch(sql, /grant select, insert, update, delete on public\.content_asset_versions to authenticated/);
    assert.match(sql, /create policy "content_asset_versions_select_own"/);
    assert.match(sql, /create policy "content_asset_versions_insert_own"/);
    assert.doesNotMatch(sql, /create policy "content_asset_versions_update_own"/);
    assert.doesNotMatch(sql, /create policy "content_asset_versions_delete_own"/);
  }
});

test('DEF-03: schema.sql and Phase 2B migrations define public.set_updated_at() strictly before any updated_at trigger references it', async () => {
  const sqlFiles = [
    'supabase/schema.sql',
    'supabase/migrations/20261121_phase2b_content_calendars.sql',
    'supabase/migrations/20261121_phase2b_content_studio.sql',
  ];

  for (const relPath of sqlFiles) {
    const sql = await fs.readFile(path.resolve(process.cwd(), relPath), 'utf-8');
    const fnMatch = /create\s+or\s+replace\s+function\s+public\.set_updated_at\s*\(/i.exec(sql);
    assert.ok(fnMatch, `${relPath} must define public.set_updated_at()`);
    assert.match(
      sql,
      /create\s+or\s+replace\s+function\s+public\.set_updated_at\s*\([\s\S]*?set\s+search_path\s*=\s*''/i,
      `${relPath} must preserve SET search_path = '' on public.set_updated_at()`,
    );

    const triggerRegex = /execute\s+(?:function|procedure)\s+public\.set_updated_at\s*\(/gi;
    let trigMatch: RegExpExecArray | null;
    let triggerCount = 0;
    while ((trigMatch = triggerRegex.exec(sql)) !== null) {
      triggerCount += 1;
      assert.ok(
        fnMatch.index < trigMatch.index,
        `${relPath}: public.set_updated_at() (offset ${fnMatch.index}) must appear before trigger call (offset ${trigMatch.index})`,
      );
    }
    assert.ok(triggerCount > 0, `${relPath} should reference public.set_updated_at() in triggers`);
  }
});

test('DEF-13: schema.sql and Phase 3 migration enforce trigger integrity, calendar link validation, and legacy table hardening', async () => {
  const sqlFiles = [
    'supabase/schema.sql',
    'supabase/migrations/20261128_phase3_hardening.sql',
  ];

  for (const relPath of sqlFiles) {
    const sql = await fs.readFile(path.resolve(process.cwd(), relPath), 'utf-8');

    // 1. set_updated_at function must be defined with search_path = ''
    const fnMatch = /create\s+or\s+replace\s+function\s+public\.set_updated_at\s*\(/i.exec(sql);
    assert.ok(fnMatch, `${relPath} must define public.set_updated_at()`);
    assert.match(
      sql,
      /create\s+or\s+replace\s+function\s+public\.set_updated_at\s*\([\s\S]*?set\s+search_path\s*=\s*''/i,
      `${relPath} must set search_path = '' on public.set_updated_at()`,
    );

    // 2. Updated_at triggers must exist for workspace_profiles, brands, and brand_strategy_modules
    assert.match(sql, /trg_workspace_profiles_updated_at/i, `${relPath} must define trg_workspace_profiles_updated_at`);
    assert.match(sql, /trg_brands_updated_at/i, `${relPath} must define trg_brands_updated_at`);
    assert.match(sql, /trg_brand_strategy_modules_updated_at/i, `${relPath} must define trg_brand_strategy_modules_updated_at`);

    // 3. Explicit revocation from anon
    assert.match(sql, /revoke\s+all\s+on\s+(?:table\s+)?public\.workspace_profiles\s+from\s+anon/i, `${relPath} must revoke workspace_profiles from anon`);
    assert.match(sql, /revoke\s+all\s+on\s+(?:table\s+)?public\.brands\s+from\s+anon/i, `${relPath} must revoke brands from anon`);
    assert.match(sql, /revoke\s+all\s+on\s+(?:table\s+)?public\.brand_strategy_modules\s+from\s+anon/i, `${relPath} must revoke brand_strategy_modules from anon`);

    // 4. validate_content_asset_calendar_link checks:
    // a) calendar_item_id without calendar_id
    assert.match(
      sql,
      /new\.calendar_item_id\s+is\s+not\s+null\s+and\s+new\.calendar_id\s+is\s+null/i,
      `${relPath} must reject calendar_item_id without calendar_id`,
    );
    // b) calendar_id existence when calendar_item_id is null
    assert.match(
      sql,
      /new\.calendar_id\s+is\s+not\s+null\s+and\s+new\.calendar_item_id\s+is\s+null/i,
      `${relPath} must validate calendar_id existence when calendar_item_id is null`,
    );
    // c) calendar_id and calendar_item_id match in content_calendar_items
    assert.match(
      sql,
      /new\.calendar_id\s+is\s+not\s+null\s+and\s+new\.calendar_item_id\s+is\s+not\s+null/i,
      `${relPath} must validate calendar_item_id and calendar_id match`,
    );
  }
});

test('DEF-15: LocalJsonStorageRepository strictly enforces brand and activity isolation across distinct users', async () => {
  const tmpDir = path.resolve(process.cwd(), '.data', `test-isolation-${Date.now()}`);
  await fs.mkdir(tmpDir, { recursive: true });

  try {
    const user1Repo = new LocalJsonStorageRepository('user-isolation-1', 'user1@example.com', tmpDir);
    const user2Repo = new LocalJsonStorageRepository('user-isolation-2', 'user2@example.com', tmpDir);

    // User 1 creates Brand Alpha
    const brand1 = await user1Repo.createBrand({
      brandName: 'Brand Alpha',
      businessDescription: 'Alpha description',
      industry: 'Technology',
      productsOrServices: 'Software',
      targetMarket: 'B2B',
      primaryLocation: 'Global',
    });

    // User 2 creates Brand Beta
    const brand2 = await user2Repo.createBrand({
      brandName: 'Brand Beta',
      businessDescription: 'Beta description',
      industry: 'Healthcare',
      productsOrServices: 'Medical equipment',
      targetMarket: 'Clinics',
      primaryLocation: 'Europe',
    });

    // 1. listBrands is strictly isolated per userId
    const user1Brands = await user1Repo.listBrands();
    assert.equal(user1Brands.length, 1);
    assert.equal(user1Brands[0].id, brand1.id);
    assert.equal(user1Brands[0].brandName, 'Brand Alpha');

    const user2Brands = await user2Repo.listBrands();
    assert.equal(user2Brands.length, 1);
    assert.equal(user2Brands[0].id, brand2.id);
    assert.equal(user2Brands[0].brandName, 'Brand Beta');

    // 2. getBrand does not leak cross-user brands
    const crossFetch1 = await user1Repo.getBrand(brand2.id);
    assert.equal(crossFetch1, null, 'User 1 must not be able to get User 2 brand');

    const crossFetch2 = await user2Repo.getBrand(brand1.id);
    assert.equal(crossFetch2, null, 'User 2 must not be able to get User 1 brand');

    // 3. updateBrand rejects cross-user modification
    const crossUpdate = await user2Repo.updateBrand(brand1.id, {
      brandName: 'HACKED BRAND ALPHA',
      businessDescription: 'Hacked',
      industry: 'None',
      productsOrServices: 'None',
      targetMarket: 'None',
      primaryLocation: 'None',
    });
    assert.equal(crossUpdate, null, 'User 2 must not be able to update User 1 brand');

    const brand1After = await user1Repo.getBrand(brand1.id);
    assert.equal(brand1After?.brandName, 'Brand Alpha', 'Brand 1 must remain untouched');

    // 4. deleteBrand rejects cross-user deletion
    const crossDelete = await user2Repo.deleteBrand(brand1.id);
    assert.equal(crossDelete, false, 'User 2 must not be able to delete User 1 brand');

    const brand1StillExists = await user1Repo.getBrand(brand1.id);
    assert.ok(brand1StillExists, 'Brand 1 must still exist');

    // 5. listActivities is strictly isolated per userId
    const user1Activities = await user1Repo.listActivities();
    assert.ok(user1Activities.length > 0);
    assert.ok(user1Activities.every((a) => a.userId === 'user-isolation-1'));

    const user2Activities = await user2Repo.listActivities();
    assert.ok(user2Activities.length > 0);
    assert.ok(user2Activities.every((a) => a.userId === 'user-isolation-2'));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('Phase 4B SQL migration and schema.sql enforce SECURITY INVOKER, search_path, auth.uid(), least-privilege grants, triggers, and RPCs', async () => {
  const migrationSql = await fs.readFile(
    path.resolve(process.cwd(), 'supabase/migrations/20261129_phase4b_transactional_integrity.sql'),
    'utf-8',
  );
  const schemaSql = await fs.readFile(
    path.resolve(process.cwd(), 'supabase/schema.sql'),
    'utf-8',
  );

  const requiredFunctions = [
    'validate_content_calendar_item_date_window',
    'validate_content_calendar_date_range_change',
    'replace_content_calendar_batch',
    'create_content_asset_tx',
    'update_content_asset_tx',
    'create_content_asset_version_tx',
    'delete_content_asset_tx',
  ];

  const requiredRpcSignatures = [
    'public.replace_content_calendar_batch(uuid, uuid, jsonb, integer, text)',
    'public.create_content_asset_tx(uuid, jsonb)',
    'public.update_content_asset_tx(uuid, uuid, jsonb)',
    'public.create_content_asset_version_tx(uuid, uuid, jsonb)',
    'public.delete_content_asset_tx(uuid, uuid)',
  ];

  for (const sql of [migrationSql, schemaSql]) {
    assert.doesNotMatch(sql, /\bsecurity\s+definer\b/i, 'Phase 4B functions must never use SECURITY DEFINER');

    for (const fnName of requiredFunctions) {
      const fnRegex = new RegExp(
        `create\\s+or\\s+replace\\s+function\\s+public\\.${fnName}\\s*\\([\\s\\S]*?security\\s+invoker[\\s\\S]*?set\\s+search_path\\s*=\\s*''`,
        'i',
      );
      assert.match(sql, fnRegex, `${fnName} must use SECURITY INVOKER and SET search_path = ''`);
    }

    assert.match(sql, /trg_content_calendar_items_validate_date_window/i);
    assert.match(sql, /trg_content_calendars_validate_date_range/i);
    assert.match(sql, /v_uid\s+uuid\s*:=\s*auth\.uid\(\)/i);
    assert.match(sql, /idx_content_calendar_items_operation_id/i);

    for (const sig of requiredRpcSignatures) {
      const escapedSig = sig.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      assert.match(
        sql,
        new RegExp(`revoke\\s+all\\s+on\\s+function\\s+${escapedSig}\\s+from\\s+public,\\s*anon`, 'i'),
        `Must revoke ${sig} from public and anon`,
      );
      assert.match(
        sql,
        new RegExp(`grant\\s+execute\\s+on\\s+function\\s+${escapedSig}\\s+to\\s+authenticated`, 'i'),
        `Must grant execute on ${sig} to authenticated`,
      );
    }
  }

  // Confirm content_asset_versions remains strictly append-only in schema.sql
  assert.match(schemaSql, /grant select, insert on public\.content_asset_versions to authenticated/i);
  assert.doesNotMatch(schemaSql, /grant select, insert, update, delete on public\.content_asset_versions to authenticated/i);

  // Confirm no service_role references exist anywhere in application server/client code
  const serverStorage = await fs.readFile(path.resolve(process.cwd(), 'server/storage.ts'), 'utf-8');
  const serverApi = await fs.readFile(path.resolve(process.cwd(), 'server/apiApp.ts'), 'utf-8');
  assert.doesNotMatch(serverStorage, /service_role/i);
  assert.doesNotMatch(serverApi, /service_role/i);
});

test('Phase 4B SupabaseStorageRepository calendar batch replacement uses atomic replace_content_calendar_batch RPC with retry idempotency and zero standalone DELETE', async () => {
  const originalFetch = globalThis.fetch;
  const ownerId = '11111111-1111-4111-8111-111111111111';
  const brandId = '22222222-2222-4222-8222-222222222222';
  const foreignBrandId = '33333333-3333-4333-8333-333333333333';
  const calId = '44444444-4444-4444-8444-444444444444';

  const calls: Array<{ url: string; method: string; body?: string }> = [];
  let simulateRpcFailure: 'none' | 'pg_500' | 'pg_23514' = 'none';
  let calendarUpdatedAt = '2026-11-28T00:00:00.000Z';

  let itemSeq = 1;
  let storedItems: Array<Record<string, unknown>> = [
    {
      id: '55555555-5555-4555-8555-555555555500',
      user_id: ownerId,
      brand_id: brandId,
      calendar_id: calId,
      scheduled_date: '2026-12-01',
      suggested_time: '09:00 AM',
      platform: 'LinkedIn',
      title: 'Original Batch 0 Entry',
      content_pillar: 'Positioning',
      content_theme: '',
      content_format: 'Post',
      content_series: '',
      target_audience: 'Founders',
      audience_pain_point: '',
      content_objective: 'Authority',
      related_marketing_objective: '',
      core_message: 'Original message',
      suggested_angle: '',
      intended_cta: '',
      relevant_kpi: '',
      production_notes: '',
      workflow_status: 'planned',
      batch_index: 0,
      source: 'ai_generated',
      sort_order: 0,
      operation_id: null,
      created_at: '2026-11-28T00:00:00.000Z',
      updated_at: '2026-11-28T00:00:00.000Z',
    },
    {
      id: '55555555-5555-4555-8555-555555555501',
      user_id: ownerId,
      brand_id: brandId,
      calendar_id: calId,
      scheduled_date: '2026-12-10',
      suggested_time: '09:00 AM',
      platform: 'LinkedIn',
      title: 'Batch 1 Entry Preserved',
      content_pillar: 'Systems',
      content_theme: '',
      content_format: 'Essay',
      content_series: '',
      target_audience: 'Founders',
      audience_pain_point: '',
      content_objective: 'Trust',
      related_marketing_objective: '',
      core_message: 'Keep me intact',
      suggested_angle: '',
      intended_cta: '',
      relevant_kpi: '',
      production_notes: '',
      workflow_status: 'planned',
      batch_index: 1,
      source: 'ai_generated',
      sort_order: 0,
      operation_id: null,
      created_at: '2026-11-28T00:00:00.000Z',
      updated_at: '2026-11-28T00:00:00.000Z',
    },
  ];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({ url, method, body });

    if (url.includes(`brands?id=eq.${encodeURIComponent(brandId)}`) && method === 'GET') {
      return new Response(
        JSON.stringify([
          {
            id: brandId,
            user_id: ownerId,
            brand_name: 'Solstice Health',
            business_description: 'Preventive care.',
            industry: 'Health',
            products_or_services: 'Care',
            target_market: 'Adults',
            primary_location: 'Austin',
            module_statuses: {},
            content_pieces_count: 0,
            pending_approvals_count: 0,
            created_at: '2026-11-28T00:00:00.000Z',
            updated_at: '2026-11-28T00:00:00.000Z',
            last_accessed_at: '2026-11-28T00:00:00.000Z',
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes(`brands?id=eq.${encodeURIComponent(foreignBrandId)}`) && method === 'GET') {
      return new Response(JSON.stringify([]), { status: 200 });
    }

    if (url.includes('/rest/v1/content_calendars?') && method === 'GET') {
      return new Response(
        JSON.stringify([
          {
            id: calId,
            user_id: ownerId,
            brand_id: brandId,
            name: 'Dec 2026 Calendar',
            start_date: '2026-12-01',
            end_date: '2026-12-30',
            duration_days: 30,
            status: 'generating',
            settings: {},
            updated_at: calendarUpdatedAt,
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/rpc/replace_content_calendar_batch') && method === 'POST') {
      if (simulateRpcFailure === 'pg_500') {
        return new Response(
          JSON.stringify({ code: 'XX000', message: 'relation "content_calendar_items" pg_catalog failure' }),
          { status: 500 },
        );
      }
      if (simulateRpcFailure === 'pg_23514') {
        return new Response(
          JSON.stringify({
            code: '23514',
            message: 'Scheduled date (2026-12-31) must fall within calendar window (2026-12-01 to 2026-12-30)',
          }),
          { status: 400 },
        );
      }
      const args = JSON.parse(body ?? '{}') as {
        p_brand_id: string;
        p_calendar_id: string;
        p_items: Array<Record<string, unknown>>;
        p_replace_batch_index: number | null;
        p_operation_id: string | null;
      };
      if (args.p_operation_id) {
        const existingOpRows = storedItems.filter((r) => r.operation_id === args.p_operation_id);
        if (existingOpRows.length > 0) {
          return new Response(JSON.stringify(existingOpRows), { status: 200 });
        }
      }
      if (args.p_replace_batch_index !== null) {
        storedItems = storedItems.filter((r) => r.batch_index !== args.p_replace_batch_index);
      }
      const now = '2026-11-29T12:00:00.000Z';
      calendarUpdatedAt = now;
      const inserted = args.p_items.map((item, idx) => ({
        id: `55555555-5555-4555-8555-55555555560${itemSeq++}`,
        user_id: ownerId,
        brand_id: args.p_brand_id,
        calendar_id: args.p_calendar_id,
        scheduled_date: item.scheduled_date,
        suggested_time: item.suggested_time ?? '',
        platform: item.platform,
        title: item.title,
        content_pillar: item.content_pillar ?? '',
        content_theme: item.content_theme ?? '',
        content_format: item.content_format ?? '',
        content_series: item.content_series ?? '',
        target_audience: item.target_audience ?? '',
        audience_pain_point: item.audience_pain_point ?? '',
        content_objective: item.content_objective ?? '',
        related_marketing_objective: item.related_marketing_objective ?? '',
        core_message: item.core_message ?? '',
        suggested_angle: item.suggested_angle ?? '',
        intended_cta: item.intended_cta ?? '',
        relevant_kpi: item.relevant_kpi ?? '',
        production_notes: item.production_notes ?? '',
        workflow_status: item.workflow_status ?? 'planned',
        batch_index: args.p_replace_batch_index ?? item.batch_index ?? null,
        source: item.source ?? 'ai_generated',
        sort_order: item.sort_order ?? idx,
        operation_id: args.p_operation_id,
        created_at: now,
        updated_at: now,
      }));
      storedItems.push(...inserted);
      return new Response(JSON.stringify(inserted), { status: 200 });
    }

    return new Response('Unexpected REST call', { status: 500 });
  }) as typeof fetch;

  try {
    const repo = new SupabaseStorageRepository(
      'https://example.supabase.co',
      'anon-key',
      'owner-jwt',
      ownerId,
      'owner@example.com',
    );

    // 1. Pre-RPC validation rejects empty items, invalid dates, out-of-window dates, invalid replaceBatchIndex, mismatched batchIndex, foreign brand
    await assert.rejects(
      () => repo.createContentCalendarItems(brandId, calId, [], 0),
      CalendarValidationError,
    );
    await assert.rejects(
      () =>
        repo.createContentCalendarItems(brandId, calId, [
          {
            scheduledDate: '2026-11-30',
            platform: 'LinkedIn',
            title: 'One day early',
            contentPillar: 'P',
            contentFormat: 'F',
            targetAudience: 'A',
            contentObjective: 'O',
            coreMessage: 'M',
          },
        ]),
      /calendar window/i,
    );
    await assert.rejects(
      () =>
        repo.createContentCalendarItems(brandId, calId, [
          {
            scheduledDate: '2026-12-02',
            platform: 'LinkedIn',
            title: 'Negative batch',
            contentPillar: 'P',
            contentFormat: 'F',
            targetAudience: 'A',
            contentObjective: 'O',
            coreMessage: 'M',
          },
        ], -1),
      /non-negative integer/i,
    );
    await assert.rejects(
      () =>
        repo.createContentCalendarItems(
          brandId,
          calId,
          [
            {
              scheduledDate: '2026-12-02',
              platform: 'LinkedIn',
              title: 'Mismatched batch index',
              contentPillar: 'P',
              contentFormat: 'F',
              targetAudience: 'A',
              contentObjective: 'O',
              coreMessage: 'M',
              batchIndex: 2,
            },
          ],
          0,
        ),
      /must match replaceBatchIndex/i,
    );
    await assert.rejects(
      () =>
        repo.createContentCalendarItems(foreignBrandId, calId, [
          {
            scheduledDate: '2026-12-02',
            platform: 'LinkedIn',
            title: 'Foreign brand',
            contentPillar: 'P',
            contentFormat: 'F',
            targetAudience: 'A',
            contentObjective: 'O',
            coreMessage: 'M',
          },
        ]),
      BrandAccessError,
    );

    // 2. Simulated RPC failure preserves original Batch 0 and Batch 1 items cleanly
    simulateRpcFailure = 'pg_500';
    await assert.rejects(
      () =>
        repo.createContentCalendarItems(
          brandId,
          calId,
          [
            {
              scheduledDate: '2026-12-02',
              platform: 'LinkedIn',
              title: 'Should roll back',
              contentPillar: 'P',
              contentFormat: 'F',
              targetAudience: 'A',
              contentObjective: 'O',
              coreMessage: 'M',
              batchIndex: 0,
            },
          ],
          0,
        ),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.doesNotMatch(err.message, /pg_catalog|relation/i);
        return true;
      },
    );
    assert.equal(storedItems.length, 2);
    assert.equal(storedItems[0].title, 'Original Batch 0 Entry');

    simulateRpcFailure = 'pg_23514';
    await assert.rejects(
      () =>
        repo.createContentCalendarItems(
          brandId,
          calId,
          [
            {
              scheduledDate: '2026-12-02',
              platform: 'LinkedIn',
              title: 'Server trigger error mapping',
              contentPillar: 'P',
              contentFormat: 'F',
              targetAudience: 'A',
              contentObjective: 'O',
              coreMessage: 'M',
              batchIndex: 0,
            },
          ],
          0,
        ),
      CalendarValidationError,
    );

    // 3. Valid atomic batch replacement + operationId idempotency retry
    simulateRpcFailure = 'none';
    const firstResult = await repo.createContentCalendarItems(
      brandId,
      calId,
      [
        {
          scheduledDate: '2026-12-01',
          platform: 'LinkedIn',
          title: 'Replaced Batch 0 Entry',
          contentPillar: 'Positioning',
          contentFormat: 'Carousel',
          targetAudience: 'Founders',
          contentObjective: 'Authority',
          coreMessage: 'New message',
          batchIndex: 0,
        },
      ],
      0,
      'batch-op-001',
    );
    assert.equal(firstResult.length, 1);
    assert.equal(firstResult[0].title, 'Replaced Batch 0 Entry');
    assert.equal(storedItems.length, 2);
    assert.equal(storedItems.some((r) => r.title === 'Batch 1 Entry Preserved'), true);
    assert.equal(storedItems.some((r) => r.title === 'Original Batch 0 Entry'), false);

    // Retry with identical operationId returns existing rows without duplicating
    const retryResult = await repo.createContentCalendarItems(
      brandId,
      calId,
      [
        {
          scheduledDate: '2026-12-01',
          platform: 'LinkedIn',
          title: 'Replaced Batch 0 Entry',
          contentPillar: 'Positioning',
          contentFormat: 'Carousel',
          targetAudience: 'Founders',
          contentObjective: 'Authority',
          coreMessage: 'New message',
          batchIndex: 0,
        },
      ],
      0,
      'batch-op-001',
    );
    assert.equal(retryResult.length, 1);
    assert.equal(retryResult[0].id, firstResult[0].id);
    assert.equal(storedItems.length, 2);

    // 4. Verify ZERO standalone DELETE or direct POST on /rest/v1/content_calendar_items ever occurred
    assert.equal(
      calls.some((c) => c.url.includes('/rest/v1/content_calendar_items') && c.method === 'DELETE'),
      false,
    );
    assert.equal(
      calls.some((c) => c.url.includes('/rest/v1/content_calendar_items') && c.method === 'POST'),
      false,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Phase 4B SupabaseStorageRepository Content Studio mutations use transactional RPCs with failure atomicity and no split REST mutations', async () => {
  const originalFetch = globalThis.fetch;
  const ownerId = '11111111-1111-4111-8111-111111111111';
  const brandId = '22222222-2222-4222-8222-222222222222';
  const foreignBrandId = '33333333-3333-4333-8333-333333333333';
  const assetId = '66666666-6666-4666-8666-666666666666';

  const calls: Array<{ url: string; method: string; body?: string }> = [];
  let forceRpcError: 'none' | 'not_owner' | 'validation' | 'server' = 'none';
  let assetRow: Record<string, unknown> | null = null;
  let versionRows: Array<Record<string, unknown>> = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({ url, method, body });

    if (forceRpcError === 'not_owner') {
      return new Response(JSON.stringify({ code: 'P0002', message: 'Brand not found or access denied.' }), {
        status: 404,
      });
    }
    if (forceRpcError === 'validation') {
      return new Response(
        JSON.stringify({ code: '23514', message: 'Linked content calendar does not belong to this brand.' }),
        { status: 400 },
      );
    }
    if (forceRpcError === 'server') {
      return new Response(
        JSON.stringify({ code: 'XX000', message: 'relation "content_asset_versions" constraint failed' }),
        { status: 500 },
      );
    }

    if (url.endsWith('/rest/v1/rpc/create_content_asset_tx') && method === 'POST') {
      const args = JSON.parse(body ?? '{}') as { p_brand_id: string; p_payload: Record<string, unknown> };
      if (args.p_brand_id !== brandId) {
        return new Response(JSON.stringify({ code: 'P0002', message: 'Brand not found or access denied.' }), { status: 404 });
      }
      const now = '2026-11-29T12:00:00.000Z';
      assetRow = {
        id: assetId,
        user_id: ownerId,
        brand_id: brandId,
        calendar_id: args.p_payload.calendar_id ?? null,
        calendar_item_id: args.p_payload.calendar_item_id ?? null,
        title: args.p_payload.title,
        platform: args.p_payload.platform,
        format_category: args.p_payload.format_category,
        format_label: args.p_payload.format_label ?? '',
        content_pillar: args.p_payload.content_pillar ?? '',
        content_theme: args.p_payload.content_theme ?? '',
        target_audience: args.p_payload.target_audience ?? '',
        content_objective: args.p_payload.content_objective ?? '',
        tone_of_voice: args.p_payload.tone_of_voice ?? '',
        content_length: args.p_payload.content_length ?? 'medium',
        scheduled_date: args.p_payload.scheduled_date ?? null,
        workflow_status: args.p_payload.workflow_status ?? 'draft',
        source: args.p_payload.source ?? 'ai_generated',
        current_version_number: 1,
        approved_version_number: null,
        approved_at: null,
        published_at: null,
        body: args.p_payload.body,
        generation_options: args.p_payload.generation_options,
        handoff_snapshot: args.p_payload.handoff_snapshot ?? null,
        prompt_id: args.p_payload.prompt_id ?? null,
        prompt_version: args.p_payload.prompt_version ?? null,
        model: args.p_payload.model ?? null,
        generated_at: args.p_payload.generated_at ?? null,
        created_at: now,
        updated_at: now,
      };
      const ver = {
        id: '77777777-7777-4777-8777-777777777701',
        user_id: ownerId,
        brand_id: brandId,
        asset_id: assetId,
        version_number: 1,
        title: assetRow.title,
        body: assetRow.body,
        change_summary: args.p_payload.change_summary ?? 'Initial draft created',
        action_type: args.p_payload.action_type ?? 'initial',
        source: assetRow.source,
        prompt_id: assetRow.prompt_id,
        prompt_version: assetRow.prompt_version,
        model: assetRow.model,
        created_at: now,
      };
      versionRows = [ver];
      return new Response(JSON.stringify({ asset: assetRow, versions: versionRows }), { status: 200 });
    }

    if (url.endsWith('/rest/v1/rpc/update_content_asset_tx') && method === 'POST') {
      const args = JSON.parse(body ?? '{}') as { p_asset_id: string; p_patch: Record<string, unknown> };
      if (!assetRow || args.p_asset_id !== assetId) {
        return new Response(JSON.stringify(null), { status: 200 });
      }
      const now = '2026-11-29T12:05:00.000Z';
      const nextStatus = (args.p_patch.workflow_status as string | undefined) ?? String(assetRow.workflow_status);
      const nextVer = args.p_patch.body ? Number(assetRow.current_version_number) + 1 : Number(assetRow.current_version_number);
      if (args.p_patch.body) {
        versionRows.unshift({
          id: `77777777-7777-4777-8777-77777777770${nextVer}`,
          user_id: ownerId,
          brand_id: brandId,
          asset_id: assetId,
          version_number: nextVer,
          title: (args.p_patch.title as string | undefined) ?? assetRow.title,
          body: args.p_patch.body,
          change_summary: (args.p_patch.change_summary as string | undefined) ?? 'Updated',
          action_type: (args.p_patch.action_type as string | undefined) ?? 'manual_edit',
          source: 'edited_ai',
          created_at: now,
        });
      }
      assetRow = {
        ...assetRow,
        ...args.p_patch,
        workflow_status: nextStatus,
        current_version_number: nextVer,
        approved_at: nextStatus === 'approved' ? now : assetRow.approved_at,
        approved_version_number: nextStatus === 'approved' ? nextVer : assetRow.approved_version_number,
        updated_at: now,
      };
      return new Response(JSON.stringify({ asset: assetRow, versions: versionRows }), { status: 200 });
    }

    if (url.endsWith('/rest/v1/rpc/create_content_asset_version_tx') && method === 'POST') {
      const args = JSON.parse(body ?? '{}') as { p_asset_id: string; p_input: Record<string, unknown> };
      if (!assetRow || args.p_asset_id !== assetId) {
        return new Response(JSON.stringify(null), { status: 200 });
      }
      const nextVer = Number(assetRow.current_version_number) + 1;
      const now = '2026-11-29T12:10:00.000Z';
      versionRows.unshift({
        id: `77777777-7777-4777-8777-77777777770${nextVer}`,
        user_id: ownerId,
        brand_id: brandId,
        asset_id: assetId,
        version_number: nextVer,
        title: (args.p_input.title as string | undefined) ?? assetRow.title,
        body: args.p_input.body,
        change_summary: (args.p_input.change_summary as string | undefined) ?? `Version ${nextVer} saved`,
        action_type: (args.p_input.action_type as string | undefined) ?? 'refinement',
        source: (args.p_input.source as string | undefined) ?? 'edited_ai',
        created_at: now,
      });
      assetRow = {
        ...assetRow,
        current_version_number: nextVer,
        body: args.p_input.body,
        workflow_status: 'in_progress',
        updated_at: now,
      };
      return new Response(JSON.stringify({ asset: assetRow, versions: versionRows }), { status: 200 });
    }

    if (url.endsWith('/rest/v1/rpc/delete_content_asset_tx') && method === 'POST') {
      const args = JSON.parse(body ?? '{}') as { p_asset_id: string };
      if (!assetRow || args.p_asset_id !== assetId) {
        return new Response(JSON.stringify(false), { status: 200 });
      }
      assetRow = null;
      versionRows = [];
      return new Response(JSON.stringify(true), { status: 200 });
    }

    return new Response('Unexpected direct table call', { status: 500 });
  }) as typeof fetch;

  try {
    const repo = new SupabaseStorageRepository(
      'https://example.supabase.co',
      'anon-key',
      'owner-jwt',
      ownerId,
      'owner@example.com',
    );
    const validBody = {
      hook: 'Hook line',
      alternativeHooks: [],
      mainCopy: 'Main body copy',
      cta: 'Reply YES',
      hashtags: ['#B2B'],
      visualDirection: '',
      carouselSlides: [],
      videoScript: null,
      articleSections: [],
      adaptationNotes: '',
      suppliedFactsUsed: [],
      missingContextNotes: [],
      researchCaveat: '',
    };

    // 1. Simulated RPC failure leaves zero orphaned records and sanitizes SQL/relation internals
    forceRpcError = 'server';
    await assert.rejects(
      () =>
        repo.createContentAsset(brandId, {
          title: 'Should Roll Back',
          platform: 'LinkedIn',
          formatCategory: 'social_post',
          body: validBody,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.doesNotMatch(err.message, /relation|constraint|content_asset_versions/i);
        return true;
      },
    );
    assert.equal(assetRow, null);
    assert.equal(versionRows.length, 0);

    forceRpcError = 'validation';
    await assert.rejects(
      () =>
        repo.createContentAsset(brandId, {
          title: 'Bad Calendar Link',
          platform: 'LinkedIn',
          formatCategory: 'social_post',
          body: validBody,
        }),
      ContentAssetValidationError,
    );

    forceRpcError = 'not_owner';
    await assert.rejects(
      () =>
        repo.createContentAsset(foreignBrandId, {
          title: 'Foreign Brand',
          platform: 'LinkedIn',
          formatCategory: 'social_post',
          body: validBody,
        }),
      BrandAccessError,
    );

    // 2. Full create -> approve -> update -> createVersion -> delete via RPCs only
    forceRpcError = 'none';
    const created = await repo.createContentAsset(brandId, {
      title: 'Executive Briefing',
      platform: 'LinkedIn',
      formatCategory: 'social_post',
      body: validBody,
    });
    assert.equal(created.currentVersionNumber, 1);
    assert.equal(created.versions.length, 1);

    const approved = await repo.updateContentAsset(brandId, assetId, { workflowStatus: 'approved' });
    assert.equal(approved?.workflowStatus, 'approved');
    assert.ok(approved?.approvedAt);

    const refined = await repo.createContentAssetVersion(brandId, assetId, {
      body: { ...validBody, hook: 'Refined hook v2' },
      changeSummary: 'Clarity pass',
    });
    assert.equal(refined?.currentVersionNumber, 2);
    assert.equal(refined?.workflowStatus, 'in_progress');
    assert.equal(refined?.versions.length, 2);

    assert.equal(await repo.deleteContentAsset(brandId, assetId), true);
    assert.equal(await repo.deleteContentAsset(brandId, assetId), false);

    // 3. Verify NO split writes to content_assets, content_asset_versions, brands, or brand_activities happened
    assert.equal(
      calls.some((c) => !c.url.includes('/rest/v1/rpc/')),
      false,
      'All Content Studio mutations must execute strictly via transactional RPCs',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Phase 4B DEF-09 & DEF-07: partial calendar date-update validation and calendar item date-window validation across Supabase and LocalJson repositories', async () => {
  // Part A: LocalJsonStorageRepository
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'brandflow-phase4b-local-'));
  try {
    const repo = new LocalJsonStorageRepository('user-owner', 'owner@example.com', tempDir);
    const otherRepo = new LocalJsonStorageRepository('user-other', 'other@example.com', tempDir);
    const brand = await repo.createBrand(makeBrandInput());
    const cal1 = await repo.createContentCalendar(brand.id, {
      name: 'February Leap Calendar',
      startDate: '2024-02-01',
      endDate: '2024-02-29',
      durationDays: 29,
      status: 'draft',
      settings: {
        startDate: '2024-02-01',
        durationDays: 29,
        selectedPlatforms: ['LinkedIn'],
        postsPerWeek: 3,
        postingFrequencyLabel: '3 posts/week',
        preferredPostingDays: ['Monday', 'Wednesday', 'Friday'],
        preferredPostingTime: '09:00 AM',
        campaignObjectiveFocus: '',
        contentMixPreference: '',
        teamCapacityNote: '',
        specialDatesOrConstraints: '',
      },
    });
    const cal2 = await repo.createContentCalendar(brand.id, {
      name: 'March Calendar',
      startDate: '2024-03-01',
      endDate: '2024-03-30',
      durationDays: 30,
      status: 'draft',
      settings: {
        startDate: '2024-03-01',
        durationDays: 30,
        selectedPlatforms: ['LinkedIn'],
        postsPerWeek: 3,
        postingFrequencyLabel: '3 posts/week',
        preferredPostingDays: ['Monday', 'Wednesday', 'Friday'],
        preferredPostingTime: '09:00 AM',
        campaignObjectiveFocus: '',
        contentMixPreference: '',
        teamCapacityNote: '',
        specialDatesOrConstraints: '',
      },
    });

    // Partial startDate-only & endDate-only inversions rejected
    await assert.rejects(
      () => repo.updateContentCalendar(brand.id, cal1.id, { startDate: '2024-03-01' }),
      /cannot be earlier/i,
    );
    await assert.rejects(
      () => repo.updateContentCalendar(brand.id, cal1.id, { endDate: '2024-01-31' }),
      /cannot be earlier/i,
    );

    // Valid partial date updates succeed (including equal boundary)
    const narrowedStart = await repo.updateContentCalendar(brand.id, cal1.id, { startDate: '2024-02-05' });
    assert.equal(narrowedStart?.startDate, '2024-02-05');
    const restoredStart = await repo.updateContentCalendar(brand.id, cal1.id, { startDate: '2024-02-01' });
    assert.equal(restoredStart?.startDate, '2024-02-01');

    // Boundary dates (startDate & leap-day endDate 2024-02-29) accepted; +/- 1 day rejected
    const startBoundary = await repo.createContentCalendarItem(brand.id, cal1.id, {
      scheduledDate: '2024-02-01',
      platform: 'LinkedIn',
      title: 'Start Boundary',
      contentPillar: 'P',
      contentFormat: 'F',
      targetAudience: 'A',
      contentObjective: 'O',
      coreMessage: 'M',
    });
    const endBoundary = await repo.createContentCalendarItem(brand.id, cal1.id, {
      scheduledDate: '2024-02-29',
      platform: 'LinkedIn',
      title: 'Leap End Boundary',
      contentPillar: 'P',
      contentFormat: 'F',
      targetAudience: 'A',
      contentObjective: 'O',
      coreMessage: 'M',
    });
    assert.equal(startBoundary.scheduledDate, '2024-02-01');
    assert.equal(endBoundary.scheduledDate, '2024-02-29');

    await assert.rejects(
      () =>
        repo.createContentCalendarItem(brand.id, cal1.id, {
          scheduledDate: '2024-01-31',
          platform: 'LinkedIn',
          title: 'Day Before',
          contentPillar: 'P',
          contentFormat: 'F',
          targetAudience: 'A',
          contentObjective: 'O',
          coreMessage: 'M',
        }),
      /calendar window/i,
    );
    await assert.rejects(
      () =>
        repo.createContentCalendarItem(brand.id, cal1.id, {
          scheduledDate: '2024-03-01',
          platform: 'LinkedIn',
          title: 'Day After',
          contentPillar: 'P',
          contentFormat: 'F',
          targetAudience: 'A',
          contentObjective: 'O',
          coreMessage: 'M',
        }),
      /calendar window/i,
    );
    await assert.rejects(
      () =>
        repo.createContentCalendarItem(brand.id, cal1.id, {
          scheduledDate: '2025-02-29',
          platform: 'LinkedIn',
          title: 'Non-leap year invalid',
          contentPillar: 'P',
          contentFormat: 'F',
          targetAudience: 'A',
          contentObjective: 'O',
          coreMessage: 'M',
        }),
      /valid YYYY-MM-DD/i,
    );

    // Shrinking calendar window past existing items (2024-02-29) is rejected
    await assert.rejects(
      () => repo.updateContentCalendar(brand.id, cal1.id, { endDate: '2024-02-28' }),
      /existing calendar items fall outside/i,
    );

    // PATCH changing scheduledDate out of window rejected; cross-calendar move validates against target calendar window
    await assert.rejects(
      () => repo.updateContentCalendarItem(brand.id, cal1.id, endBoundary.id, { scheduledDate: '2024-03-02' }),
      /calendar window/i,
    );
    await assert.rejects(
      () => repo.updateContentCalendarItem(brand.id, cal1.id, endBoundary.id, { calendarId: cal2.id }),
      /calendar window/i,
    );
    const moved = await repo.updateContentCalendarItem(brand.id, cal1.id, endBoundary.id, {
      calendarId: cal2.id,
      scheduledDate: '2024-03-05',
    });
    assert.equal(moved?.calendarId, cal2.id);
    assert.equal(moved?.scheduledDate, '2024-03-05');

    // Cross-user rejected
    await assert.rejects(
      () => otherRepo.updateContentCalendar(brand.id, cal1.id, { name: 'Hijack' }),
      BrandAccessError,
    );
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }

  // Part B: SupabaseStorageRepository partial update + item PATCH window validation
  const originalFetch = globalThis.fetch;
  const ownerId = '11111111-1111-4111-8111-111111111111';
  const brandId = '22222222-2222-4222-8222-222222222222';
  const cal1Id = '44444444-4444-4444-8444-444444444441';
  const cal2Id = '44444444-4444-4444-8444-444444444442';
  const missingCalId = '44444444-4444-4444-8444-444444444499';
  const itemId = '55555555-5555-4555-8555-555555555555';

  let calPatchCount = 0;
  let itemPatchCount = 0;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : undefined;

    if (url.includes(`brands?id=eq.${encodeURIComponent(brandId)}`) && method === 'GET') {
      return new Response(
        JSON.stringify([
          {
            id: brandId,
            user_id: ownerId,
            brand_name: 'Solstice Health',
            business_description: 'Care',
            industry: 'Health',
            products_or_services: 'Panels',
            target_market: 'Adults',
            primary_location: 'Austin',
            module_statuses: {},
            created_at: '2026-11-28T00:00:00.000Z',
            updated_at: '2026-11-28T00:00:00.000Z',
            last_accessed_at: '2026-11-28T00:00:00.000Z',
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/content_calendars?') && method === 'GET') {
      if (url.includes(`id=eq.${encodeURIComponent(missingCalId)}`)) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes(`id=eq.${encodeURIComponent(cal2Id)}`)) {
        return new Response(
          JSON.stringify([
            {
              id: cal2Id,
              user_id: ownerId,
              brand_id: brandId,
              name: 'Cal 2',
              start_date: '2026-12-15',
              end_date: '2027-01-13',
              duration_days: 30,
              status: 'draft',
              settings: {},
              created_at: '2026-11-28T00:00:00.000Z',
              updated_at: '2026-11-28T00:00:00.000Z',
            },
          ]),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify([
          {
            id: cal1Id,
            user_id: ownerId,
            brand_id: brandId,
            name: 'Cal 1',
            start_date: '2026-12-01',
            end_date: '2026-12-30',
            duration_days: 30,
            status: 'draft',
            settings: {},
            created_at: '2026-11-28T00:00:00.000Z',
            updated_at: '2026-11-28T00:00:00.000Z',
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/content_calendar_items?') && method === 'GET') {
      return new Response(
        JSON.stringify([
          {
            id: itemId,
            user_id: ownerId,
            brand_id: brandId,
            calendar_id: cal1Id,
            scheduled_date: '2026-12-10',
            platform: 'LinkedIn',
            title: 'Existing Item',
            workflow_status: 'planned',
            source: 'manual',
            sort_order: 0,
            created_at: '2026-11-28T00:00:00.000Z',
            updated_at: '2026-11-28T00:00:00.000Z',
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/content_calendars?') && method === 'PATCH') {
      calPatchCount += 1;
      const patch = JSON.parse(body ?? '{}') as Record<string, unknown>;
      return new Response(
        JSON.stringify([
          {
            id: cal1Id,
            user_id: ownerId,
            brand_id: brandId,
            name: 'Cal 1',
            start_date: patch.start_date ?? '2026-12-01',
            end_date: patch.end_date ?? '2026-12-30',
            duration_days: 30,
            status: 'draft',
            settings: {},
            created_at: '2026-11-28T00:00:00.000Z',
            updated_at: '2026-11-29T12:00:00.000Z',
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('/rest/v1/brands?') && method === 'PATCH') {
      return new Response(null, { status: 204 });
    }

    if (url.includes('/rest/v1/content_calendar_items?') && method === 'PATCH') {
      itemPatchCount += 1;
      const patch = JSON.parse(body ?? '{}') as Record<string, unknown>;
      return new Response(
        JSON.stringify([
          {
            id: itemId,
            user_id: ownerId,
            brand_id: brandId,
            calendar_id: patch.calendar_id ?? cal1Id,
            scheduled_date: patch.scheduled_date ?? '2026-12-10',
            platform: 'LinkedIn',
            title: 'Existing Item',
            workflow_status: 'planned',
            source: 'manual',
            sort_order: 0,
            created_at: '2026-11-28T00:00:00.000Z',
            updated_at: '2026-11-29T12:00:00.000Z',
          },
        ]),
        { status: 200 },
      );
    }

    return new Response('Unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const repo = new SupabaseStorageRepository(
      'https://example.supabase.co',
      'anon-key',
      'owner-jwt',
      ownerId,
      'owner@example.com',
    );

    // Partial date inversions blocked BEFORE sending PATCH
    await assert.rejects(
      () => repo.updateContentCalendar(brandId, cal1Id, { startDate: '2026-12-31' }),
      /cannot be earlier/i,
    );
    await assert.rejects(
      () => repo.updateContentCalendar(brandId, cal1Id, { endDate: '2026-11-30' }),
      /cannot be earlier/i,
    );
    await assert.rejects(
      () => repo.updateContentCalendar(brandId, cal1Id, { startDate: '2026-12-15', endDate: '2026-12-14' }),
      /cannot be earlier/i,
    );
    // Shrinking window past item on 2026-12-10 blocked BEFORE PATCH
    await assert.rejects(
      () => repo.updateContentCalendar(brandId, cal1Id, { startDate: '2026-12-11' }),
      /existing calendar items fall outside/i,
    );
    assert.equal(calPatchCount, 0);

    // Missing calendar returns null cleanly
    assert.equal(
      await repo.updateContentCalendar(brandId, missingCalId, { startDate: '2026-12-02' }),
      null,
    );

    // Valid partial endDate update succeeds
    const validPartial = await repo.updateContentCalendar(brandId, cal1Id, { endDate: '2026-12-28' });
    assert.equal(validPartial?.endDate, '2026-12-28');
    assert.equal(calPatchCount, 1);

    // Item PATCH outside current calendar window blocked BEFORE PATCH
    await assert.rejects(
      () => repo.updateContentCalendarItem(brandId, cal1Id, itemId, { scheduledDate: '2026-12-31' }),
      /calendar window/i,
    );
    // Item PATCH moving to cal2 (2026-12-15..2027-01-13) while keeping scheduledDate 2026-12-10 blocked BEFORE PATCH
    await assert.rejects(
      () => repo.updateContentCalendarItem(brandId, cal1Id, itemId, { calendarId: cal2Id }),
      /calendar window/i,
    );
    assert.equal(itemPatchCount, 0);

    // Valid move to cal2 with in-range date succeeds
    const movedSupabase = await repo.updateContentCalendarItem(brandId, cal1Id, itemId, {
      calendarId: cal2Id,
      scheduledDate: '2026-12-20',
    });
    assert.equal(movedSupabase?.calendarId, cal2Id);
    assert.equal(movedSupabase?.scheduledDate, '2026-12-20');
    assert.equal(itemPatchCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('createContentAssetVersion validates RPC payload keys, tolerates nullable fields, and classifies DB/PostgREST errors safely', async () => {
  const ownerId = '11111111-1111-4111-8111-111111111111';
  const brandId = '22222222-2222-4222-8222-222222222222';
  const assetId = '66666666-6666-4666-8666-666666666666';

  const originalFetch = globalThis.fetch;
  let lastRpcBody: Record<string, unknown> | undefined;
  const readLastRpcBody = (): Record<string, unknown> => {
    assert.ok(lastRpcBody, 'Expected RPC request body to be recorded');
    return lastRpcBody;
  };
  let mockResponse: { status: number; body: unknown } = { status: 200, body: null };

  const validBody = {
    hook: 'Hook',
    alternativeHooks: [],
    mainCopy: 'Expanded article intro.',
    cta: 'Read more',
    hashtags: ['#B2B'],
    visualDirection: '',
    carouselSlides: [],
    videoScript: null,
    articleSections: [{ heading: 'Section 1', body: 'Deepened content.' }],
    adaptationNotes: '',
    suppliedFactsUsed: ['Brand fact'],
    missingContextNotes: [],
    researchCaveat: '',
  };

  globalThis.fetch = (async (_input, init) => {
    lastRpcBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    return new Response(JSON.stringify(mockResponse.body), { status: mockResponse.status });
  }) as typeof fetch;

  try {
    const repo = new SupabaseStorageRepository(
      'https://example.supabase.co',
      'anon-key',
      'owner-jwt',
      ownerId,
      'owner@example.com',
    );

    // 1. Successful RPC call verifies exact parameter names & response mapping
    mockResponse = {
      status: 200,
      body: {
        asset: {
          id: assetId,
          user_id: ownerId,
          brand_id: brandId,
          title: 'Expanded Guide',
          platform: 'Blog / Website',
          format_category: 'long_form_article',
          format_label: 'Long-Form Article / Blog',
          content_pillar: 'Authority',
          content_theme: 'Clarity',
          target_audience: 'Founders',
          content_objective: 'Educate',
          tone_of_voice: 'Direct',
          content_length: 'long',
          scheduled_date: null,
          workflow_status: 'draft',
          source: 'edited_ai',
          current_version_number: 2,
          approved_version_number: null,
          approved_at: null,
          published_at: null,
          body: validBody,
          generation_options: {},
          handoff_snapshot: null,
          prompt_id: 'content_studio_refine_asset',
          prompt_version: 'v1',
          model: 'gemini-4-hydrogen',
          generated_at: '2026-12-01T01:00:00.000Z',
          created_at: '2026-11-30T00:00:00.000Z',
          updated_at: '2026-12-01T01:00:00.000Z',
        },
        versions: [
          {
            id: '77777777-7777-4777-8777-777777777702',
            user_id: ownerId,
            brand_id: brandId,
            asset_id: assetId,
            version_number: 2,
            title: 'Expanded Guide',
            body: validBody,
            change_summary: 'Expanded draft with deeper detail',
            action_type: 'ai_expand',
            source: 'edited_ai',
            prompt_id: 'content_studio_refine_asset',
            prompt_version: 'v1',
            model: 'gemini-4-hydrogen',
            created_at: '2026-12-01T01:00:00.000Z',
          },
        ],
      },
    };

    const created = await repo.createContentAssetVersion(brandId, assetId, {
      title: 'Expanded Guide',
      body: validBody,
      changeSummary: 'Expanded draft with deeper detail',
      actionType: 'ai_expand',
      source: 'edited_ai',
      promptId: 'content_studio_refine_asset',
      promptVersion: 'v1',
      model: 'gemini-4-hydrogen',
      generatedAt: '2026-12-01T01:00:00.000Z',
    });
    assert.equal(created?.currentVersionNumber, 2);
    assert.equal(created?.versions.length, 1);
    assert.equal(created?.versions[0].actionType, 'ai_expand');
    const firstRpcBody = readLastRpcBody();
    assert.equal(firstRpcBody.p_brand_id, brandId);
    assert.equal(firstRpcBody.p_asset_id, assetId);
    const rpcInput = firstRpcBody.p_input as Record<string, unknown>;
    assert.equal(rpcInput.title, 'Expanded Guide');
    assert.equal(rpcInput.change_summary, 'Expanded draft with deeper detail');
    assert.equal(rpcInput.action_type, 'ai_expand');
    assert.equal(rpcInput.prompt_id, 'content_studio_refine_asset');
    assert.equal(rpcInput.generated_at, '2026-12-01T01:00:00.000Z');

    // 2. Null optional string fields do NOT throw TypeError on .trim()
    await repo.createContentAssetVersion(brandId, assetId, {
      title: null as unknown as string,
      changeSummary: null as unknown as string,
      actionType: null as unknown as string,
      promptId: null,
      generatedAt: null,
      body: validBody,
    });
    const nullableInput = readLastRpcBody().p_input as Record<string, unknown>;
    assert.equal('title' in nullableInput, false);
    assert.equal('change_summary' in nullableInput, false);
    assert.equal('action_type' in nullableInput, false);
    assert.equal(nullableInput.prompt_id, null);
    assert.equal(nullableInput.generated_at, null);

    // 3. Invalid generatedAt rejected cleanly before RPC call
    await assert.rejects(
      () =>
        repo.createContentAssetVersion(brandId, assetId, {
          body: validBody,
          generatedAt: 'not-a-timestamp',
        }),
      ContentAssetValidationError,
    );

    // 4. PGRST202 missing RPC/stale schema cache produces SupabasePersistenceError with pgCode & status
    mockResponse = {
      status: 404,
      body: {
        code: 'PGRST202',
        message: 'Could not find the function public.create_content_asset_version_tx in the schema cache',
      },
    };
    await assert.rejects(
      () => repo.createContentAssetVersion(brandId, assetId, { body: validBody }),
      (err: unknown) => {
        assert.ok(err instanceof SupabasePersistenceError);
        assert.equal(err.message, 'Failed to create content asset version.');
        assert.equal(err.pgCode, 'PGRST202');
        assert.equal(err.status, 404);
        assert.doesNotMatch(err.message, /PGRST202|schema cache|function/i);
        return true;
      },
    );

    // 5. Postgres check constraint 23514 maps to ContentAssetValidationError with sanitized fallback
    mockResponse = {
      status: 400,
      body: {
        code: '23514',
        message: 'new row for relation "content_asset_versions" violates check constraint "chk_action"',
      },
    };
    await assert.rejects(
      () => repo.createContentAssetVersion(brandId, assetId, { body: validBody }),
      (err: unknown) => {
        assert.ok(err instanceof ContentAssetValidationError);
        assert.equal(err.message, 'Failed to create content asset version.');
        return true;
      },
    );

    // 6. Ownership / RLS error maps to BrandAccessError
    mockResponse = {
      status: 403,
      body: { code: '42501', message: 'permission denied' },
    };
    await assert.rejects(
      () => repo.createContentAssetVersion(brandId, assetId, { body: validBody }),
      BrandAccessError,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});




