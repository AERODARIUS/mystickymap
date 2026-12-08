import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../firebase', () => ({
  logAnalyticsEvent: vi.fn(),
}));

import {
  APP_BUILD_NUMBER,
  BUNDLED_RELEASE_ANNOUNCEMENT,
  getAnnouncementChanges,
  parseReleaseAnnouncement,
} from '../../release';
import {
  LEGACY_GUEST_RELEASE_KEY,
  LEGACY_GUEST_TOUR_KEY,
  detectReturningGuestAtBoot,
  getSeenReleaseVersionForIdentity,
  isTourDismissedForIdentity,
  resetIdentityUiMemoryStorageForTest,
  setSeenReleaseVersionForIdentity,
  setTourDismissedForIdentity,
} from '../identityUiState';
import { CONSENT_STORAGE_KEY } from '../consent';

describe('parseReleaseAnnouncement & localization fallback', () => {
  it('parses a valid Remote Config announcement and falls back to English for missing or empty translations', () => {
    const raw = JSON.stringify({
      enabled: true,
      version: 2,
      minBuild: 1,
      changes: {
        en: ['You can now replay the walkthrough from Help.'],
        es: ['   ', ''],
        fr: ['Nouvelle visite guidée disponible.'],
      },
    });

    const resolved = parseReleaseAnnouncement(raw, 'remote', APP_BUILD_NUMBER);
    expect(resolved.status).toBe('active');
    if (resolved.status !== 'active') throw new Error('Expected active announcement');

    expect(resolved.source).toBe('remote');
    expect(resolved.announcement.version).toBe(2);
    expect(getAnnouncementChanges(resolved.announcement, 'fr-CA')).toEqual([
      'Nouvelle visite guidée disponible.',
    ]);
    // Spanish had only whitespace, so it falls back to English
    expect(getAnnouncementChanges(resolved.announcement, 'es-UY')).toEqual([
      'You can now replay the walkthrough from Help.',
    ]);
    // Unsupported language falls back to English
    expect(getAnnouncementChanges(resolved.announcement, 'de')).toEqual([
      'You can now replay the walkthrough from Help.',
    ]);
  });

  it('withdraws announcements when enabled is false', () => {
    const resolved = parseReleaseAnnouncement(
      JSON.stringify({ enabled: false, version: 2, minBuild: 1, changes: { en: ['Hidden'] } }),
      'remote',
      1
    );
    expect(resolved).toEqual({ status: 'disabled', source: 'remote' });
  });

  it('marks announcements requiring a newer build as incompatible', () => {
    const resolved = parseReleaseAnnouncement(
      JSON.stringify({
        enabled: true,
        version: 3,
        minBuild: 2,
        changes: { en: ['Requires build 2'] },
      }),
      'remote',
      1
    );
    expect(resolved).toEqual({
      status: 'incompatible',
      minBuild: 2,
      version: 3,
      source: 'remote',
    });
  });

  it('falls back to bundled version 1 when payload is invalid or missing usable English bullets', () => {
    for (const badPayload of [
      '',
      '{not-json',
      JSON.stringify({ enabled: 'yes', version: 2, changes: { en: ['Hi'] } }),
      JSON.stringify({ enabled: true, version: 0, changes: { en: ['Hi'] } }),
      JSON.stringify({ enabled: true, version: 2, minBuild: 0, changes: { en: ['Hi'] } }),
      JSON.stringify({ enabled: true, version: 2, minBuild: 1, changes: { en: [] } }),
    ]) {
      const resolved = parseReleaseAnnouncement(badPayload, 'remote', 1);
      expect(resolved).toEqual({
        status: 'active',
        announcement: BUNDLED_RELEASE_ANNOUNCEMENT,
        source: 'bundled',
      });
    }
  });
});

describe('UID-scoped and guest-scoped identity UI state', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetIdentityUiMemoryStorageForTest();
    vi.restoreAllMocks();
  });

  it('does not copy legacy browser-wide guest keys into signed-in accounts', () => {
    window.localStorage.setItem(LEGACY_GUEST_RELEASE_KEY, '2');
    window.localStorage.setItem(LEGACY_GUEST_TOUR_KEY, 'true');

    // Guest preserves legacy keys
    expect(getSeenReleaseVersionForIdentity(null)).toBe(2);
    expect(isTourDismissedForIdentity(null)).toBe(true);

    // Signed-in accounts start with clean UID-scoped history
    expect(getSeenReleaseVersionForIdentity('uid-a')).toBe(0);
    expect(isTourDismissedForIdentity('uid-a')).toBe(false);
    expect(getSeenReleaseVersionForIdentity('uid-b')).toBe(0);
    expect(isTourDismissedForIdentity('uid-b')).toBe(false);
  });

  it('isolates seen release and tour dismissal independently between user A, user B, and guest', () => {
    setSeenReleaseVersionForIdentity('uid-a', 2);
    setTourDismissedForIdentity('uid-a');

    expect(getSeenReleaseVersionForIdentity('uid-a')).toBe(2);
    expect(isTourDismissedForIdentity('uid-a')).toBe(true);

    expect(getSeenReleaseVersionForIdentity('uid-b')).toBe(0);
    expect(isTourDismissedForIdentity('uid-b')).toBe(false);

    expect(getSeenReleaseVersionForIdentity(null)).toBe(0);
    expect(isTourDismissedForIdentity(null)).toBe(false);
  });

  it('detects returning guests vs genuinely new guests at boot', () => {
    expect(detectReturningGuestAtBoot()).toBe(false);

    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ analytics: false, marketing: false }));
    expect(detectReturningGuestAtBoot()).toBe(true);
  });

  it('retains per-identity state in memory when persistent storage is unavailable', () => {
    const localGetSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage restricted', 'SecurityError');
    });
    const localSetSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage restricted', 'SecurityError');
    });

    try {
      setSeenReleaseVersionForIdentity('uid-a', 2);
      setTourDismissedForIdentity('uid-a');

      expect(getSeenReleaseVersionForIdentity('uid-a')).toBe(2);
      expect(isTourDismissedForIdentity('uid-a')).toBe(true);
      expect(getSeenReleaseVersionForIdentity('uid-b')).toBe(0);
      expect(isTourDismissedForIdentity('uid-b')).toBe(false);
    } finally {
      localGetSpy.mockRestore();
      localSetSpy.mockRestore();
    }
  });
});
