// @vitest-environment node
import { expect, it } from 'vitest';
import { buildMetadata } from '../../../scripts/buildMetadata.mjs';

it('emits only allowlisted fields and prefers the actual checkout', () => {
  const sha = 'c'.repeat(40);
  const info = buildMetadata('production', { GITHUB_SHA: 'b'.repeat(40), SECRET: 'private' }, () => sha);
  expect(info).toEqual({ sha, version: expect.any(String), builtAt: expect.any(String), environment: 'production' });
  expect(Date.parse(info.builtAt)).toBeGreaterThan(0);
});

it('supports local development and requires a valid SHA in production archives', () => {
  const missing = () => { throw new Error('no git'); };
  expect(buildMetadata('development', {}, missing).sha).toBe('local');
  expect(buildMetadata('production', { COMMIT_SHA: 'f'.repeat(40) }, missing).sha).toBe('f'.repeat(40));
  expect(() => buildMetadata('production', { COMMIT_SHA: 'invalid' }, missing)).toThrow();
});
