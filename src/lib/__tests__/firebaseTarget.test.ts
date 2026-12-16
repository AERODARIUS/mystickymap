import { expect, it } from 'vitest';
import { shouldUseFirebaseEmulators } from '../firebaseTarget';

it('isolates dev and local previews unless explicitly opted into production', () => {
  expect(shouldUseFirebaseEmulators(true, 'preview.example', undefined)).toBe(true);
  expect(shouldUseFirebaseEmulators(false, 'localhost', 'false')).toBe(true);
  expect(shouldUseFirebaseEmulators(false, '127.0.0.1', undefined)).toBe(true);
  expect(shouldUseFirebaseEmulators(true, 'localhost', 'true')).toBe(false);
  expect(shouldUseFirebaseEmulators(false, 'spotheon.app', undefined)).toBe(false);
});
