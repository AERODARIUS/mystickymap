export type FirestoreFailureCategory =
  | 'quota'
  | 'auth'
  | 'permission-denied'
  | 'unavailable';

export const DEFAULT_QUOTA_COOLDOWN_MS = 5 * 60_000;
export const MAX_QUOTA_COOLDOWN_MS = 30 * 60_000;
const QUOTA_JITTER_RATIO = 0.15;

let baseQuotaCooldownMs = DEFAULT_QUOTA_COOLDOWN_MS;
let maxQuotaCooldownMs = MAX_QUOTA_COOLDOWN_MS;
let quotaTripCount = 0;
let quotaBlockedUntilMs = 0;
const quotaListeners = new Set<() => void>();

function extractErrorCode(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code.toLowerCase() : '';
}

function extractHttpStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const candidate = error as { status?: unknown; httpStatus?: unknown };
  const status =
    typeof candidate.status === 'number'
      ? candidate.status
      : typeof candidate.httpStatus === 'number'
        ? candidate.httpStatus
        : null;
  return status;
}

function extractErrorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message || '';
  if (error && typeof error === 'object') {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === 'string') return msg;
  }
  return '';
}

export function isQuotaExhaustedError(error: unknown): boolean {
  const code = extractErrorCode(error);
  if (code === 'resource-exhausted' || code === 'functions/resource-exhausted') {
    return true;
  }
  const status = extractHttpStatus(error);
  if (status === 429) {
    return true;
  }
  const message = extractErrorMessage(error);
  return /quota(\s+limit)?\s+exceeded|resource[-_\s]exhausted|too many requests|\b429\b/i.test(
    message
  );
}

export function isAuthError(error: unknown): boolean {
  const code = extractErrorCode(error);
  if (
    code === 'unauthenticated' ||
    code === 'functions/unauthenticated' ||
    code.startsWith('auth/')
  ) {
    return true;
  }
  const status = extractHttpStatus(error);
  if (status === 401) {
    return true;
  }
  const message = extractErrorMessage(error);
  return /\bunauthenticated\b|authentication required|invalid auth|token expired/i.test(message);
}

export function isPermissionDeniedError(error: unknown): boolean {
  if (isQuotaExhaustedError(error) || isAuthError(error)) {
    return false;
  }
  const code = extractErrorCode(error);
  if (code === 'permission-denied' || code === 'functions/permission-denied') {
    return true;
  }
  const status = extractHttpStatus(error);
  if (status === 403) {
    return true;
  }
  const message = extractErrorMessage(error);
  return /permission[-_\s]denied|missing or insufficient permissions/i.test(message);
}

export function isTransientAvailabilityError(error: unknown): boolean {
  if (isQuotaExhaustedError(error)) return true;
  const code = extractErrorCode(error);
  if (
    code === 'unavailable' ||
    code === 'functions/unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'functions/deadline-exceeded' ||
    code === 'aborted' ||
    code === 'internal' ||
    code === 'functions/internal' ||
    code === 'failed-precondition' ||
    code === 'appcheck/fetch-status-error' ||
    code === 'appcheck/recaptcha-error'
  ) {
    return true;
  }
  const status = extractHttpStatus(error);
  if (status === 429 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const message = extractErrorMessage(error);
  return /unavailable|deadline[-_\s]exceeded|timeout|timed out|network error|failed to fetch|offline|could not reach|transport errored|connection reset|econnreset|etimedout/i.test(
    message
  );
}

export function classifyFirestoreError(error: unknown): FirestoreFailureCategory {
  if (isQuotaExhaustedError(error)) return 'quota';
  if (isAuthError(error)) return 'auth';
  if (isPermissionDeniedError(error)) return 'permission-denied';
  return 'unavailable';
}

export function computeJitteredBackoffMs(
  attempt: number,
  baseMs: number,
  maxMs: number,
  jitterRatio: number = QUOTA_JITTER_RATIO,
  randomValue: number = Math.random()
): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const raw = Math.min(maxMs, baseMs * Math.pow(2, safeAttempt - 1));
  if (jitterRatio <= 0) return Math.round(raw);
  const spread = (randomValue * 2 - 1) * jitterRatio;
  return Math.min(maxMs, Math.max(1, Math.round(raw * (1 + spread))));
}

let timer: ReturnType<typeof setTimeout> | undefined;
let checkServer: (() => Promise<unknown>) | undefined;
let inFlight: Promise<boolean> | undefined;
let generation = 0;
let recovery = 0;
export const recoveryVersion = () => recovery;

function scheduleProbe() {
  clearTimeout(timer);
  if (!quotaTripCount || !checkServer || typeof window === 'undefined' ||
      document.hidden || !navigator.onLine || inFlight) return;
  timer = setTimeout(() => { void probeQuotaRecovery(); }, getQuotaCooldownRemainingMs());
}

// Exactly one timer for the application. Offline and hidden tabs wake on events.
export function installQuotaProbe(check: () => Promise<unknown>) {
  checkServer = check;
  window.addEventListener('online', scheduleProbe);
  window.addEventListener('offline', scheduleProbe);
  document.addEventListener('visibilitychange', scheduleProbe);
  scheduleProbe();
  return () => {
    checkServer = undefined;
    clearTimeout(timer);
    window.removeEventListener('online', scheduleProbe);
    window.removeEventListener('offline', scheduleProbe);
    document.removeEventListener('visibilitychange', scheduleProbe);
  };
}

export function probeQuotaRecovery(manualCheck?: () => Promise<unknown>): Promise<boolean> {
  if (inFlight) return inFlight;
  const check = manualCheck ?? checkServer;
  if (!quotaTripCount || !check || (!manualCheck && (getQuotaCooldownRemainingMs() ||
      document.hidden || !navigator.onLine))) return Promise.resolve(false);
  const ticket = generation;
  clearTimeout(timer);
  inFlight = Promise.resolve().then(check).then(() => {
    if (ticket !== generation) return false;
    notifyFirestoreRecovered();
    return true;
  }).catch(() => {
    if (ticket === generation) {
      quotaBlockedUntilMs = 0;
      notifyFirestoreQuotaExhausted();
    }
    return false;
  }).finally(() => {
    inFlight = undefined;
    scheduleProbe();
  });
  return inFlight;
}

function emitQuotaStateChange(): void {
  for (const listener of quotaListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function notifyFirestoreQuotaExhausted(
  nowMs: number = Date.now(),
  randomValue: number = Math.random()
): { blockedUntilMs: number; cooldownMs: number; tripCount: number } {
  // Coalesce repeated notifications firing within an already-active cooldown window
  if (quotaBlockedUntilMs > nowMs) {
    return {
      blockedUntilMs: quotaBlockedUntilMs,
      cooldownMs: quotaBlockedUntilMs - nowMs,
      tripCount: quotaTripCount,
    };
  }
  generation++;
  quotaTripCount += 1;
  const cooldownMs = computeJitteredBackoffMs(
    quotaTripCount,
    baseQuotaCooldownMs,
    maxQuotaCooldownMs,
    QUOTA_JITTER_RATIO,
    randomValue
  );
  quotaBlockedUntilMs = nowMs + cooldownMs;
  scheduleProbe();
  emitQuotaStateChange();
  return {
    blockedUntilMs: quotaBlockedUntilMs,
    cooldownMs,
    tripCount: quotaTripCount,
  };
}

export function notifyFirestoreRecovered(): void {
  if (quotaTripCount === 0 && quotaBlockedUntilMs === 0) return;
  clearTimeout(timer);
  generation++;
  recovery++;
  quotaTripCount = 0;
  quotaBlockedUntilMs = 0;
  emitQuotaStateChange();
}

export function isFirestoreQuotaBlocked(nowMs: number = Date.now()): boolean {
  return quotaBlockedUntilMs > nowMs || (quotaTripCount > 0 && Boolean(checkServer || inFlight));
}

export function getQuotaCooldownRemainingMs(nowMs: number = Date.now()): number {
  return Math.max(0, quotaBlockedUntilMs - nowMs);
}

export function subscribeQuotaState(listener: () => void): () => void {
  quotaListeners.add(listener);
  return () => {
    quotaListeners.delete(listener);
  };
}

export function configureQuotaResilienceForTests(options: {
  baseCooldownMs?: number;
  maxCooldownMs?: number;
}): void {
  if (typeof options.baseCooldownMs === 'number' && options.baseCooldownMs > 0) {
    baseQuotaCooldownMs = options.baseCooldownMs;
  }
  if (typeof options.maxCooldownMs === 'number' && options.maxCooldownMs > 0) {
    maxQuotaCooldownMs = options.maxCooldownMs;
  }
}

export function resetQuotaResilienceForTests(): void {
  baseQuotaCooldownMs = DEFAULT_QUOTA_COOLDOWN_MS;
  maxQuotaCooldownMs = MAX_QUOTA_COOLDOWN_MS;
  quotaTripCount = 0;
  quotaBlockedUntilMs = 0;
  generation++;
  clearTimeout(timer);
  quotaListeners.clear();
}
