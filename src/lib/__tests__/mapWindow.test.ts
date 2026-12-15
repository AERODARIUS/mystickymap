import { expect, it } from 'vitest';
import { mapQueryWindow } from '../mapWindow';

it('rejects world views even if the initial zoom and bounds disagree', () => {
  const world = { north: 80, south: -80, west: -180, east: 180 };
  expect(mapQueryWindow(null, world, 2)).toBeNull();
  expect(mapQueryWindow(null, world, 15)).toBeNull();
});

it('reuses a padded window across small pans, including across the dateline', () => {
  const bounds = { north: 1, south: 0, west: 179.9, east: -179.9 };
  const initial = mapQueryWindow(null, bounds, 15);
  expect(initial).not.toBeNull();
  expect(mapQueryWindow(initial, { ...bounds, east: -179.89 }, 15)).toBe(initial);
  expect(mapQueryWindow(initial, bounds, 5)).toBeNull();
});
