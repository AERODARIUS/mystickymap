"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.LogWriteBudget = exports.CRITICAL_RETENTION_DAYS = exports.NORMAL_RETENTION_DAYS = exports.MAX_METADATA_ARRAY = exports.MAX_METADATA_KEYS = exports.MAX_METADATA_DEPTH = exports.MAX_METADATA_BYTES = exports.MAX_APP_VERSION_LENGTH = exports.MAX_BROWSER_LENGTH = exports.MAX_SOURCE_LENGTH = exports.MAX_ROUTE_LENGTH = exports.MAX_STACK_LENGTH = exports.MAX_MESSAGE_LENGTH = exports.MAX_TOTAL_PAYLOAD_BYTES = void 0;
exports.resetErrorLoggingStateForTests = resetErrorLoggingStateForTests;
exports.validateAndSanitizeErrorPayload = validateAndSanitizeErrorPayload;
exports.shouldPersistLogToFirestore = shouldPersistLogToFirestore;
exports.computeErrorLogExpiresAt = computeErrorLogExpiresAt;
exports.handleLogErrorRequest = handleLogErrorRequest;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const logger = __importStar(require("firebase-functions/logger"));
exports.MAX_TOTAL_PAYLOAD_BYTES = 32768;
exports.MAX_MESSAGE_LENGTH = 1000;
exports.MAX_STACK_LENGTH = 4000;
exports.MAX_ROUTE_LENGTH = 300;
exports.MAX_SOURCE_LENGTH = 64;
exports.MAX_BROWSER_LENGTH = 512;
exports.MAX_APP_VERSION_LENGTH = 64;
exports.MAX_METADATA_BYTES = 8192;
exports.MAX_METADATA_DEPTH = 5;
exports.MAX_METADATA_KEYS = 30;
exports.MAX_METADATA_ARRAY = 25;
exports.NORMAL_RETENTION_DAYS = 30;
exports.CRITICAL_RETENTION_DAYS = 90;
const DAY_MS = 86400000;
const VALID_SEVERITIES = new Set(['info', 'warning', 'error', 'critical']);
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
const RATE_WINDOW_MS = 60000;
const MAX_CALLS_PER_MINUTE_AUTH = 12;
const MAX_CALLS_PER_MINUTE_ANON = 6;
const DEDUP_WINDOW_MS = 60000;
const MAX_DEDUP_ENTRIES = 500;
const MAX_CALLER_ENTRIES = 1000;
const RESERVATION_SIZE = 5;
const DEFAULT_GLOBAL_WRITES_PER_MINUTE = 40;
const DEFAULT_CRITICAL_GLOBAL_WRITES_PER_MINUTE = 120;
const callerWindows = new Map();
const recentFingerprints = new Map();
function resetErrorLoggingStateForTests() {
    callerWindows.clear();
    recentFingerprints.clear();
    budget = new LogWriteBudget();
    retryAt = 0;
    failures = 0;
    probing = false;
}
function scrubInlineSecrets(text) {
    return text
        .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
        .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]');
}
function truncateString(value, maxLen) {
    if (typeof value !== 'string')
        return undefined;
    const trimmed = value.trim();
    if (!trimmed)
        return undefined;
    const scrubbed = scrubInlineSecrets(trimmed);
    return scrubbed.length > maxLen ? `${scrubbed.slice(0, maxLen - 1)}…` : scrubbed;
}
function isSensitiveKey(key) {
    const lower = key.toLowerCase();
    return SENSITIVE_KEY_PARTS.some((part) => lower.includes(part));
}
function sanitizeValue(value, depth, seen) {
    if (value === null || typeof value === 'boolean' || typeof value === 'number') {
        if (typeof value === 'number' && !Number.isFinite(value))
            return null;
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
    if (depth >= exports.MAX_METADATA_DEPTH) {
        return '[TRUNCATED_DEPTH]';
    }
    seen.add(value);
    if (Array.isArray(value)) {
        const out = [];
        const limit = Math.min(value.length, exports.MAX_METADATA_ARRAY);
        for (let i = 0; i < limit; i++) {
            const sanitizedItem = sanitizeValue(value[i], depth + 1, seen);
            if (sanitizedItem !== undefined)
                out.push(sanitizedItem);
        }
        if (value.length > exports.MAX_METADATA_ARRAY) {
            out.push(`[+${value.length - exports.MAX_METADATA_ARRAY} items]`);
        }
        return out;
    }
    const out = {};
    const entries = Object.entries(value);
    let count = 0;
    for (const [k, v] of entries) {
        if (count >= exports.MAX_METADATA_KEYS) {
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
function validateAndSanitizeErrorPayload(rawPayload) {
    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        throw new https_1.HttpsError('invalid-argument', 'Message and severity are required.');
    }
    let serializedBytes;
    try {
        serializedBytes = Buffer.byteLength(JSON.stringify(rawPayload) || '', 'utf8');
    }
    catch {
        throw new https_1.HttpsError('invalid-argument', 'Invalid error payload structure.');
    }
    if (serializedBytes > exports.MAX_TOTAL_PAYLOAD_BYTES) {
        throw new https_1.HttpsError('invalid-argument', 'Error payload exceeds maximum allowed size.');
    }
    const candidate = rawPayload;
    const rawMessage = candidate.message;
    const rawSeverity = candidate.severity;
    if (typeof rawMessage !== 'string' ||
        !rawMessage.trim() ||
        typeof rawSeverity !== 'string' ||
        !VALID_SEVERITIES.has(rawSeverity)) {
        throw new https_1.HttpsError('invalid-argument', 'Message and severity are required.');
    }
    const severity = rawSeverity;
    const message = truncateString(rawMessage, exports.MAX_MESSAGE_LENGTH);
    const stack = truncateString(candidate.stack, exports.MAX_STACK_LENGTH);
    const source = truncateString(candidate.source, exports.MAX_SOURCE_LENGTH);
    const route = truncateString(candidate.route, exports.MAX_ROUTE_LENGTH);
    const browser = truncateString(candidate.browser, exports.MAX_BROWSER_LENGTH);
    const userAgent = truncateString(candidate.userAgent, exports.MAX_BROWSER_LENGTH);
    const appVersion = truncateString(candidate.appVersion, exports.MAX_APP_VERSION_LENGTH);
    let metadata;
    if (candidate.metadata !== undefined && candidate.metadata !== null) {
        if (typeof candidate.metadata !== 'object' || Array.isArray(candidate.metadata)) {
            throw new https_1.HttpsError('invalid-argument', 'Metadata must be an object.');
        }
        const sanitizedMeta = sanitizeValue(candidate.metadata, 0, new WeakSet());
        const metaBytes = Buffer.byteLength(JSON.stringify(sanitizedMeta), 'utf8');
        metadata =
            metaBytes > exports.MAX_METADATA_BYTES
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
function hashCallerIp(ip) {
    return (0, node_crypto_1.createHash)('sha256').update(ip || 'unknown').digest('hex').slice(0, 16);
}
function parseRate(raw, fallback) {
    if (!raw)
        return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed))
        return fallback;
    return Math.max(0, Math.min(1, parsed));
}
function parsePositiveInt(raw, fallback) {
    if (!raw)
        return fallback;
    const parsed = Math.floor(Number(raw));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
function isCallerRateLimited(callerKey, isAuthenticated, nowMs) {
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
            if (oldest)
                callerWindows.delete(oldest);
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
function isDuplicateFingerprint(fingerprint, nowMs) {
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
            if (oldest)
                recentFingerprints.delete(oldest);
        }
    }
    recentFingerprints.set(fingerprint, nowMs);
    return false;
}
function shouldPersistLogToFirestore(severity, randomValue = Math.random()) {
    if (severity === 'critical')
        return true;
    if (severity === 'error') {
        const rate = parseRate(process.env.ERROR_FIRESTORE_SAMPLE_RATE, 1);
        return rate >= 1 || (rate > 0 && randomValue < rate);
    }
    if (severity === 'warning') {
        return process.env.LOG_WARNINGS_TO_FIRESTORE === 'true';
    }
    return false;
}
function computeErrorLogExpiresAt(severity, nowMs = Date.now()) {
    const normalDays = parsePositiveInt(process.env.ERROR_LOG_RETENTION_DAYS, exports.NORMAL_RETENTION_DAYS);
    const criticalDays = parsePositiveInt(process.env.ERROR_LOG_CRITICAL_RETENTION_DAYS, exports.CRITICAL_RETENTION_DAYS);
    const days = severity === 'critical' ? criticalDays : normalDays;
    return firestore_1.Timestamp.fromMillis(nowMs + days * DAY_MS);
}
// Capacity is charged at admission, never refunded or flushed. A cold start
// can waste up to four unused slots per tier but cannot double-spend them.
class LogWriteBudget {
    constructor() {
        this.minute = -1;
        this.remaining = [0, 0];
        this.exhausted = [false, false];
    }
    async acquire(db, critical, nowMs) {
        const minute = Math.floor(nowMs / RATE_WINDOW_MS);
        const tier = critical ? 1 : 0;
        while (true) {
            if (minute < this.minute)
                return false;
            if (this.reserving) {
                await this.reserving;
                continue;
            }
            if (minute > this.minute) {
                this.minute = minute;
                this.remaining = [0, 0];
                this.exhausted = [false, false];
            }
            // No await between checking and decrementing local capacity.
            if (this.remaining[tier] > 0) {
                this.remaining[tier]--;
                return true;
            }
            if (this.exhausted[tier])
                return false;
            const limit = critical
                ? parsePositiveInt(process.env.ERROR_LOG_CRITICAL_GLOBAL_WRITES_PER_MINUTE, DEFAULT_CRITICAL_GLOBAL_WRITES_PER_MINUTE)
                : parsePositiveInt(process.env.ERROR_LOG_GLOBAL_WRITES_PER_MINUTE, DEFAULT_GLOBAL_WRITES_PER_MINUTE);
            const ref = db.collection('errorLogRateLimits').doc('global');
            this.reserving = db.runTransaction(async (tx) => {
                const data = (await tx.get(ref)).data();
                // A delayed request must never roll the shared window backwards.
                if (data && data.windowMinute > minute)
                    return 0;
                const used = data?.windowMinute === minute ? data.count : 0;
                if (!Number.isSafeInteger(used) || used < 0 || used >= limit)
                    return 0;
                const granted = Math.min(RESERVATION_SIZE, limit - used);
                tx.set(ref, { windowMinute: minute, count: used + granted, updatedAt: firestore_1.FieldValue.serverTimestamp() });
                return granted;
            }, { maxAttempts: 2 }).then(granted => {
                this.remaining[tier] = granted;
                this.exhausted[tier] = granted < RESERVATION_SIZE;
            }).finally(() => { this.reserving = undefined; });
            await this.reserving;
        }
    }
}
exports.LogWriteBudget = LogWriteBudget;
let budget = new LogWriteBudget();
let retryAt = 0;
let failures = 0;
let probing = false;
async function handleLogErrorRequest({ db, rawPayload, uid, clientIp = 'unknown', nowMs = Date.now(), randomValue = Math.random(), cloudLogger = logger, }) {
    const sanitized = validateAndSanitizeErrorPayload(rawPayload);
    const userId = uid || 'anonymous';
    const callerKey = uid ? `uid:${uid}` : `ip:${hashCallerIp(clientIp)}`;
    if (isCallerRateLimited(callerKey, Boolean(uid), nowMs)) {
        throw new https_1.HttpsError('resource-exhausted', 'Too many log requests. Please slow down.');
    }
    const fingerprint = `${callerKey}:${sanitized.severity}:${sanitized.route || '/'}:${sanitized.message.slice(0, 120)}`;
    if (isDuplicateFingerprint(fingerprint, nowMs)) {
        return { success: true, persistence: 'skipped' };
    }
    const infoSampleRate = parseRate(process.env.INFO_LOG_SAMPLE_RATE, 0.25);
    const shouldWriteCloudLog = sanitized.severity !== 'info' || infoSampleRate >= 1 || randomValue < infoSampleRate;
    if (shouldWriteCloudLog) {
        cloudLogger.write({
            severity: sanitized.severity.toUpperCase(),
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
    if (!shouldPersistLogToFirestore(sanitized.severity, randomValue)) {
        return { success: true, persistence: 'skipped' };
    }
    if (probing || nowMs < retryAt)
        return { success: true, persistence: 'unavailable' };
    const probe = retryAt !== 0;
    if (probe)
        probing = true;
    try {
        const allowed = await budget.acquire(db, sanitized.severity === 'critical', nowMs);
        if (!probe && retryAt)
            return { success: true, persistence: 'unavailable' };
        if (!allowed)
            return { success: true, persistence: 'skipped' };
        await db.collection('errorLogs').add({
            ...sanitized,
            userId,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            expiresAt: computeErrorLogExpiresAt(sanitized.severity, nowMs),
        });
        if (probe) {
            failures = 0;
            retryAt = 0;
        }
        return { success: true, persistence: 'stored' };
    }
    catch (error) {
        // Fail closed on any storage error, including unknown SDK/network errors.
        // Coalesce concurrent failures. Only the next live event probes recovery.
        if (nowMs >= retryAt) {
            const code = error;
            const quota = /^(8|429|resource[-_]exhausted)$/i.test(String(code?.code ?? code?.status));
            retryAt = nowMs + Math.min(300000, (quota ? 300000 : 30000) * 2 ** Math.min(failures++, 4));
            budget = new LogWriteBudget();
            cloudLogger.error('Log persistence suspended', { quota, retryAt });
        }
        return { success: true, persistence: 'unavailable' };
    }
    finally {
        if (probe)
            probing = false;
    }
}
//# sourceMappingURL=errorLogging.js.map