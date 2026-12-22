import { describe, expect, it } from 'vitest';
import { resolveMapId } from '../mapConfig';

describe('resolveMapId', () => {
  it('returns the configured Cloud Map ID when provided', () => {
    expect(resolveMapId('8e0a97af9386fef')).toBe('8e0a97af9386fef');
    expect(resolveMapId('  a1b2c3d4e5f6  ')).toBe('a1b2c3d4e5f6');
  });

  it.each([
    undefined, null, '', '   ', 'DEMO_MAP_ID', 'YOUR_MAP_ID', 'YOUR_ACTUAL_MAP_ID', 'undefined', 'null',
  ])('uses the Spotheon Map ID for %j', (value) => {
    expect(resolveMapId(value)).toBe('1092b7915cf3c1dd5420ebf2');
  });
});
