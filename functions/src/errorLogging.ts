import { createHash } from 'node:crypto';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import * as logger from 'firebase-functions/logger';

export type ErrorSeverity = 'info' | 'warning' | 'error' | 'critical';

export interface ValidatedErrorLog {
  message: string;
  stack?: string;
  severity: ErrorSeverity;
  source?: string;
  route?: string;
  browser?: string;
  userAgent?: string;
  appVersion?: string;
  metadata?: Record<string, unknown>;
}

export const MAX_TOTAL_PAYLOAD_BYTES = 32_768;
export const MAX_MESSAGE_LENGTH = 1_000;
export const MAX_STACK_LENGTH = 4_000;
export const MAX_ROUTE_LENGTH = 300;
export const MAX_SOURCE_LENGTH = 64;
export const MAX_BROWSER_LENGTH = 512;
export const MAX_APP_VERSION_LENGTH = 64;
export const MAX_METADATA_BYTES = 8_192;
export const MAX_METADATA_DEPTH = 5;
export const MAX_METADATA_KEYS = 30;
export const MAX_METADATA_ARRAY = 25;

export const NORMAL_RETENTION_DAYS = 30;
export const CRITICAL_RETENTION_DAYS = 90;
const DAY_MS = 86_400_000;

const VALID_SEVERITIES = new Set<ErrorSeverity>(['info', 'warning', 'error', 'critical']);
const SENSITIVE_KEY_PARTS = [
  'auth',
  'token',
  'password',
  'passwd',
  'secret',
  'key',
  'lat',
  'lng',
  'content',
  'email',
  'cookie',
  'authorization',
  'credential',
  'session',
];

const RATE_WINDOW_MS = 60_000;
const MAX_CALLS_PER_MINUTE_AUTH = 12;
const MAX_CALLS_PER_MINUTE_ANON = 6;
const DEDUP_WINDOW_MS = 60_000;
const MAX_DEDUP_ENTRIES = 500;
const MAX_CALLER_ENTRIES = 1_000;
const GLOBAL_BUDGET_SYNC_MS = 30_000;
const DEFAULT_GLOBAL_WRITES_PER_MINUTE = 40;
const DEFAULT_CRITICAL_GLOBAL_WRITES_PER_MINUTE = 120;

interface CallerWindow {
  windowMinute: number;
  count: number;
}

interface GlobalBucketCache {
  windowMinute: number;
  count: number;
  syncedAtMs: number;
  pendingIncrement: number;
}

const callerWindows = new Map<string, CallerWindow>();
const recentFingerprints = new Map<string, number>();
let globalBucketCache: GlobalBucketCache = {
  windowMinute: -1,
  count: 0,
  syncedAtMs: 0,
  pendingIncrement: 0,
};

export function resetErrorLoggingStateForTests(): void {
  callerWindows.clear();
  recentFingerprints.clear();
  globalBucketCache = {
    windowMinute: -1,
    count: 0,
    syncedAtMs: 0,
    pendingIncrement: 0,
  };
}

function scrubInlineSecrets(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]');
}

function truncateString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const scrubbed = scrubInlineSecrets(trimmed);
  return scrubbed.length > maxLen ? `${scrubbed.slice(0, maxLen - 1)}…` : scrubbed;
}

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  return SENSITIVE_KEY_PARTS.some((part) => lower.includes(part));
}

function sanitizeValue(
  value: unknown,
  depth: number,
  seen: WeakSet<object>
): unknown {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') {
    if (typeof value === 'number' && !Number.isFinite(value)) return null;
    return value;
  }
  if (typeof value === 'string') {
    const scrubbed = scrubInlineSecrets(value);
    return scrubbed.length > 500 ? `${scrubbed.slice(0, 499)}…` : scrubbed;
  }
  if (typeof value !== 'object') {
    return undefined;
  }
  if (seen.has(value)) {
    return '[CIRCULAR]';
  }
  if (depth >= MAX_METADATA_DEPTH) {
    return '[TRUNCATED_DEPTH]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    const out: unknown[] = [];
    const limit = Math.min(value.length, MAX_METADATA_ARRAY);
    for (let i = 0; i < limit; i++) {
      const sanitizedItem = sanitizeValue(value[i], depth + 1, seen);
      if (sanitizedItem !== undefined) out.push(sanitizedItem);
    }
    if (value.length > MAX_METADATA_ARRAY) {
      out.push(`[+${value.length - MAX_METADATA_ARRAY} items]`);
    }
    return out;
  }

  const out: Record<string, unknown> = {};
  const entries = Object.entries(value as Record<string, unknown>);
  let count = 0;
  for (const [k, v] of entries) {
    if (count >= MAX_METADATA_KEYS) {
      out.__truncatedKeys = entries.length - count;
      break;
    }
    if (isSensitiveKey(k)) {
      out[k] = '[REDACTED]';
      count += 1;
      continue;
    }
    const sanitizedChild = sanitizeValue(v, depth + 1, seen);
    if (sanitizedChild !== undefined) {
      out[k] = sanitizedChild;
      count += 1;
    }
  }
  return out;
}

export function validateAndSanitizeErrorPayload(rawPayload: unknown): ValidatedErrorLog {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    throw new HttpsError('invalid-argument', 'Message and severity are required.');
  }

  let serializedBytes: number;
  try {
    serializedBytes = Buffer.byteLength(JSON.stringify(rawPayload) || '', 'utf8');
  } catch {
    throw new HttpsError('invalid-argument', 'Invalid error payload structure.');
  }

  if (serializedBytes > MAX_TOTAL_PAYLOAD_BYTES) {
    throw new HttpsError('invalid-argument', 'Error payload exceeds maximum allowed size.');
  }

  const candidate = rawPayload as Record<string, unknown>;
  const rawMessage = candidate.message;
  const rawSeverity = candidate.severity;

  if (
    typeof rawMessage !== 'string' ||
    !rawMessage.trim() ||
    typeof rawSeverity !== 'string' ||
    !VALID_SEVERITIES.has(rawSeverity as ErrorSeverity)
  ) {
    throw new HttpsError('invalid-argument', 'Message and severity are required.');
  }

  const severity = rawSeverity as ErrorSeverity;
  const message = truncateString(rawMessage, MAX_MESSAGE_LENGTH)!;
  const stack = truncateString(candidate.stack, MAX_STACK_LENGTH);
  const source = truncateString(candidate.source, MAX_SOURCE_LENGTH);
  const route = truncateString(candidate.route, MAX_ROUTE_LENGTH);
  const browser = truncateString(candidate.browser, MAX_BROWSER_LENGTH);
  const userAgent = truncateString(candidate.userAgent, MAX_BROWSER_LENGTH);
  const appVersion = truncateString(candidate.appVersion, MAX_APP_VERSION_LENGTH);

  let metadata: Record<string, unknown> | undefined;
  if (candidate.metadata !== undefined && candidate.metadata !== null) {
    if (typeof candidate.metadata !== 'object' || Array.isArray(candidate.metadata)) {
      throw new HttpsError('invalid-argument', 'Metadata must be an object.');
    }
    const sanitizedMeta = sanitizeValue(candidate.metadata, 0, new WeakSet<object>()) as Record<
      string,
      unknown
    >;
    const metaBytes = Buffer.byteLength(JSON.stringify(sanitizedMeta), 'utf8');
    metadata =
      metaBytes > MAX_METADATA_BYTES
        ? { truncated: true, originalBytes: metaBytes }
        : sanitizedMeta;
  }

  return {
    message,
    severity,
    ...(stack ? { stack } : {}),
    ...(source ? { source } : {}),
    ...(route ? { route } : {}),
    ...(browser ? { browser } : {}),
    ...(userAgent ? { userAgent } : {}),
    ...(appVersion ? { appVersion } : {}),
    ...(metadata ? { metadata } : {}),
  };
}

function hashCallerIp(ip: string): string {
  return createHash('sha256').update(ip || 'unknown').digest('hex').slice(0, 16);
}

function parseRate(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.min(1, parsed));
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Math.floor(Number(raw));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function isCallerRateLimited(callerKey: string, isAuthenticated: boolean, nowMs: number): boolean {
  const currentMinute = Math.floor(nowMs / RATE_WINDOW_MS);
  const limit = isAuthenticated ? MAX_CALLS_PER_MINUTE_AUTH : MAX_CALLS_PER_MINUTE_ANON;
  const existing = callerWindows.get(callerKey);

  if (callerWindows.size >= MAX_CALLER_ENTRIES && !existing) {
    for (const [key, entry] of callerWindows.entries()) {
      if (entry.windowMinute < currentMinute) {
        callerWindows.delete(key);
      }
    }
    if (callerWindows.size >= MAX_CALLER_ENTRIES) {
      const oldest = callerWindows.keys().next().value;
      if (oldest) callerWindows.delete(oldest);
    }
  }

  if (!existing || existing.windowMinute !== currentMinute) {
    callerWindows.set(callerKey, { windowMinute: currentMinute, count: 1 });
    return false;
  }

  if (existing.count >= limit) {
    return true;
  }

  existing.count += 1;
  return false;
}

function isDuplicateFingerprint(fingerprint: string, nowMs: number): boolean {
  const lastSeen = recentFingerprints.get(fingerprint);
  if (lastSeen !== undefined && nowMs - lastSeen < DEDUP_WINDOW_MS) {
    return true;
  }

  if (recentFingerprints.size >= MAX_DEDUP_ENTRIES) {
    for (const [key, ts] of recentFingerprints.entries()) {
      if (nowMs - ts >= DEDUP_WINDOW_MS) {
        recentFingerprints.delete(key);
      }
    }
    if (recentFingerprints.size >= MAX_DEDUP_ENTRIES) {
      const oldest = recentFingerprints.keys().next().value;
      if (oldest) recentFingerprints.delete(oldest);
    }
  }

  recentFingerprints.set(fingerprint, nowMs);
  return false;
}

export function shouldPersistLogToFirestore(
  severity: ErrorSeverity,
  randomValue: number = Math.random()
): boolean {
  if (severity === 'critical') return true;
  if (severity === 'error') {
    const rate = parseRate(process.env.ERROR_FIRESTORE_SAMPLE_RATE, 1);
    return rate >= 1 || (rate > 0 && randomValue < rate);
  }
  if (severity === 'warning') {
    return process.env.LOG_WARNINGS_TO_FIRESTORE === 'true';
  }
  return false;
}

export function computeErrorLogExpiresAt(
  severity: ErrorSeverity,
  nowMs: number = Date.now()
): Timestamp {
  const normalDays = parsePositiveInt(process.env.ERROR_LOG_RETENTION_DAYS, NORMAL_RETENTION_DAYS);
  const criticalDays = parsePositiveInt(
    process.env.ERROR_LOG_CRITICAL_RETENTION_DAYS,
    CRITICAL_RETENTION_DAYS
  );
  const days = severity === 'critical' ? criticalDays : normalDays;
  return Timestamp.fromMillis(nowMs + days * DAY_MS);
}

/**
 * Coarse multi-instance global Firestore write budget guard.
 * Reads at most once per 30s per instance and batches increments so normal
 * traffic incurs minimal overhead while stopping multi-instance abuse floods.
 */
async function tryAcquireGlobalFirestoreBudget(
  db: Firestore,
  severity: ErrorSeverity,
  nowMs: number
): Promise<boolean> {
  const currentMinute = Math.floor(nowMs / RATE_WINDOW_MS);
  const normalMax = parsePositiveInt(
    process.env.ERROR_LOG_GLOBAL_WRITES_PER_MINUTE,
    DEFAULT_GLOBAL_WRITES_PER_MINUTE
  );
  const criticalMax = parsePositiveInt(
    process.env.ERROR_LOG_CRITICAL_GLOBAL_WRITES_PER_MINUTE,
    DEFAULT_CRITICAL_GLOBAL_WRITES_PER_MINUTE
  );
  const maxForSeverity = severity === 'critical' ? criticalMax : normalMax;

  if (globalBucketCache.windowMinute !== currentMinute) {
    globalBucketCache = {
      windowMinute: currentMinute,
      count: 0,
      syncedAtMs: 0,
      pendingIncrement: 0,
    };
  }

  if (globalBucketCache.count >= maxForSeverity) {
    return false;
  }

  const bucketRef = db.collection('errorLogRateLimits').doc('global');
  const needsSync =
    globalBucketCache.syncedAtMs === 0 ||
    nowMs - globalBucketCache.syncedAtMs >= GLOBAL_BUDGET_SYNC_MS;

  if (needsSync) {
    try {
      const snap = await bucketRef.get();
      const data = snap.exists ? (snap.data() as { windowMinute?: number; count?: number }) : undefined;
      if (data && data.windowMinute === currentMinute && typeof data.count === 'number') {
        globalBucketCache.count = Math.max(globalBucketCache.count, data.count);
      }
      globalBucketCache.syncedAtMs = nowMs;
    } catch {
      // Never block or amplify if Firestore budget doc read fails
      return severity === 'critical';
    }
  }

  if (globalBucketCache.count >= maxForSeverity) {
    return false;
  }

  globalBucketCache.count += 1;
  globalBucketCache.pendingIncrement += 1;

  if (globalBucketCache.pendingIncrement >= 5) {
    const delta = globalBucketCache.pendingIncrement;
    globalBucketCache.pendingIncrement = 0;
    try {
      const snap = await bucketRef.get();
      const data = snap.exists ? (snap.data() as { windowMinute?: number; count?: number }) : undefined;
      if (data && data.windowMinute === currentMinute) {
        await bucketRef.set(
          {
            windowMinute: currentMinute,
            count: FieldValue.increment(delta),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      } else {
        await bucketRef.set({
          windowMinute: currentMinute,
          count: delta,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    } catch {
      // Swallow counter flush errors cleanly
    }
  }

  return true;
}

export interface HandleLogErrorDeps {
  db: Firestore;
  rawPayload: unknown;
  uid?: string;
  clientIp?: string;
  nowMs?: number;
  randomValue?: number;
  cloudLogger?: Pick<typeof logger, 'write' | 'error'>;
}

export async function handleLogErrorRequest({
  db,
  rawPayload,
  uid,
  clientIp = 'unknown',
  nowMs = Date.now(),
  randomValue = Math.random(),
  cloudLogger = logger,
}: HandleLogErrorDeps): Promise<{ success: true }> {
  const sanitized = validateAndSanitizeErrorPayload(rawPayload);
  const userId = uid || 'anonymous';
  const callerKey = uid ? `uid:${uid}` : `ip:${hashCallerIp(clientIp)}`;

  if (isCallerRateLimited(callerKey, Boolean(uid), nowMs)) {
    throw new HttpsError('resource-exhausted', 'Too many log requests. Please slow down.');
  }

  const fingerprint = `${callerKey}:${sanitized.severity}:${sanitized.route || '/'}:${sanitized.message.slice(0, 120)}`;
  if (isDuplicateFingerprint(fingerprint, nowMs)) {
    return { success: true };
  }

  const infoSampleRate = parseRate(process.env.INFO_LOG_SAMPLE_RATE, 0.25);
  const shouldWriteCloudLog =
    sanitized.severity !== 'info' || infoSampleRate >= 1 || randomValue < infoSampleRate;

  if (shouldWriteCloudLog) {
    cloudLogger.write({
      severity: sanitized.severity.toUpperCase() as
        | 'DEBUG'
        | 'INFO'
        | 'NOTICE'
        | 'WARNING'
        | 'ERROR'
        | 'CRITICAL'
        | 'ALERT'
        | 'EMERGENCY',
      message: sanitized.message,
      stack: sanitized.stack,
      userId,
      route: sanitized.route,
      source: sanitized.source,
      metadata: sanitized.metadata,
      httpRequest: {
        userAgent: sanitized.userAgent,
      },
    });
  }

  if (shouldPersistLogToFirestore(sanitized.severity, randomValue)) {
    const withinBudget = await tryAcquireGlobalFirestoreBudget(db, sanitized.severity, nowMs);
    if (withinBudget) {
      try {
        await db.collection('errorLogs').add({
          ...sanitized,
          userId,
          createdAt: FieldValue.serverTimestamp(),
          expiresAt: computeErrorLogExpiresAt(sanitized.severity, nowMs),
        });
      } catch (err) {
        cloudLogger.error('Failed to persist error to Firestore', err);
      }
    }
  }

  return { success: true };
}
