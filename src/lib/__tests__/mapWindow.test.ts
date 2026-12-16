import { expect, it } from 'vitest';
import { mapQueryWindow, radiusQueryWindow } from '../mapWindow';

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

it('uses a bounded listener across GPS jitter and releases it without a location', () => {
  const center = { lat: -34.9, lng: 179.999 };
  const bounds = radiusQueryWindow(null, center, 1000);
  expect(bounds?.west).toBeGreaterThan(179);
  expect(bounds?.east).toBeLessThan(-179);
  expect(radiusQueryWindow(bounds, { ...center, lat: -34.9001 }, 1000)).toBe(bounds);
  expect(radiusQueryWindow(bounds, center, 100)).not.toBe(bounds);
  expect(radiusQueryWindow(bounds, null, 1000)).toBeNull();
});
