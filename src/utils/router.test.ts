import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRoute, routeToPath } from './router';

test('Phase 6 route removal: /verify-phase2a falls back to dashboard and never resolves to a diagnostic view', () => {
  assert.deepEqual(parseRoute('/verify-phase2a'), { view: 'dashboard' });
  assert.deepEqual(parseRoute('/verify-phase2a/'), { view: 'dashboard' });
  assert.deepEqual(parseRoute('/unknown-diagnostic-route'), { view: 'dashboard' });
});

test('Legitimate application routes continue to parse and serialize accurately', () => {
  const cases: Array<{ path: string; expectedPath?: string }> = [
    { path: '/' },
    { path: '/dashboard', expectedPath: '/' },
    { path: '/brands' },
    { path: '/brands/new' },
    { path: '/brands/11111111-1111-4111-8111-111111111111' },
    { path: '/brands/11111111-1111-4111-8111-111111111111/edit' },
    { path: '/brands/11111111-1111-4111-8111-111111111111/brand-foundation' },
    { path: '/brands/11111111-1111-4111-8111-111111111111/content-calendar' },
    { path: '/brands/11111111-1111-4111-8111-111111111111/content-studio' },
    { path: '/content-studio' },
    { path: '/writing-styles' },
    { path: '/prompt-library' },
    { path: '/settings' },
  ];

  for (const c of cases) {
    const parsed = parseRoute(c.path);
    assert.equal(routeToPath(parsed), c.expectedPath ?? c.path);
  }
});
