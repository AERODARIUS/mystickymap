import { getStoredConsent } from './consent';

export const LEGACY_GUEST_RELEASE_KEY = 'spotheon_seen_release';
export const LEGACY_GUEST_TOUR_KEY = 'spotheon_welcome_tour_dismissed';
const LOGIN_BANNER_HIDDEN_KEY = 'spotheon_login_banner_hidden';

const inMemoryStorage = new Map<string, string>();

function readStorageItem(key: string): string | null {
  if (typeof window !== 'undefined') {
    for (const storageName of ['localStorage', 'sessionStorage'] as const) {
      try {
        const value = window[storageName].getItem(key);
        if (value !== null) return value;
      } catch {
        // Storage may be restricted; try next fallback.
      }
    }
  }
  return inMemoryStorage.get(key) ?? null;
}

function writeStorageItem(key: string, value: string): void {
  if (typeof window !== 'undefined') {
    for (const storageName of ['localStorage', 'sessionStorage'] as const) {
      try {
        window[storageName].setItem(key, value);
        inMemoryStorage.delete(key);
        return;
      } catch {
        // Storage may be restricted or full; fall through to next tier.
      }
    }
  }
  inMemoryStorage.set(key, value);
}

export function getIdentityScopeKey(uid: string | null | undefined): string {
  return uid ? `user:${uid}` : 'guest';
}

function getReleaseStorageKey(uid: string | null | undefined): string {
  return uid ? `${LEGACY_GUEST_RELEASE_KEY}_uid_${encodeURIComponent(uid)}` : LEGACY_GUEST_RELEASE_KEY;
}

function getTourStorageKey(uid: string | null | undefined): string {
  return uid ? `${LEGACY_GUEST_TOUR_KEY}_uid_${encodeURIComponent(uid)}` : LEGACY_GUEST_TOUR_KEY;
}

export function getSeenReleaseVersionForIdentity(uid: string | null | undefined): number {
  const raw = readStorageItem(getReleaseStorageKey(uid));
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function setSeenReleaseVersionForIdentity(uid: string | null | undefined, version: number): void {
  if (!Number.isFinite(version) || version <= 0) return;
  writeStorageItem(getReleaseStorageKey(uid), String(version));
}

export function isTourDismissedForIdentity(uid: string | null | undefined): boolean {
  return readStorageItem(getTourStorageKey(uid)) === 'true';
}

export function setTourDismissedForIdentity(uid: string | null | undefined): void {
  writeStorageItem(getTourStorageKey(uid), 'true');
}

export interface IdentityUiState {
  scopeKey: string;
  tourDismissed: boolean;
  seenReleaseVersion: number;
}

export function readIdentityUiState(uid: string | null | undefined): IdentityUiState {
  return {
    scopeKey: getIdentityScopeKey(uid),
    tourDismissed: isTourDismissedForIdentity(uid),
    seenReleaseVersion: getSeenReleaseVersionForIdentity(uid),
  };
}

export function detectReturningGuestAtBoot(): boolean {
  const hasSwController = typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller);
  const hasConsent = getStoredConsent() !== null;
  const hasSeenRelease = getSeenReleaseVersionForIdentity(null) > 0;
  const hasDismissedTour = isTourDismissedForIdentity(null);
  const hasHiddenLoginBanner = readStorageItem(LOGIN_BANNER_HIDDEN_KEY) === 'true';

  return hasSwController || hasConsent || hasSeenRelease || hasDismissedTour || hasHiddenLoginBanner;
}

export function resetIdentityUiMemoryStorageForTest(): void {
  inMemoryStorage.clear();
}
