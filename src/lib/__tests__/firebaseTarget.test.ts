import { expect, it } from 'vitest';
import { useFirebaseEmulators } from '../firebaseTarget';

it('isolates dev and local previews unless explicitly opted into production', () => {
  expect(useFirebaseEmulators(true, 'preview.example', undefined)).toBe(true);
  expect(useFirebaseEmulators(false, 'localhost', 'false')).toBe(true);
  expect(useFirebaseEmulators(false, '127.0.0.1', undefined)).toBe(true);
  expect(useFirebaseEmulators(true, 'localhost', 'true')).toBe(false);
  expect(useFirebaseEmulators(false, 'spotheon.app', undefined)).toBe(false);
});
