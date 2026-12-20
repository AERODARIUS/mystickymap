import { getApps } from 'firebase/app';
import { getFunctions, httpsCallable } from 'firebase/functions';
import * as firebaseModule from '../firebase';
import { buildInfo } from '../lib/buildInfo';
import { APP_BUILD_NUMBER } from '../release';
import { isExternalExtensionError } from '../lib/externalErrors';
import {
  computeJitteredBackoffMs,
  DEFAULT_QUOTA_COOLDOWN_MS,
  isAuthError,
  isPermissionDeniedError,
  isQuotaExhaustedError,
  isTransientAvailabilityError,
  MAX_QUOTA_COOLDOWN_MS,
} from '../lib/firestoreResilience';

export enum LogSeverity {
  INFO = 'info',
  WARNING = 'warning',
  ERROR = 'error',
  CRITICAL = 'critical',
}

export interface LogMetadata {
  [key: string]: unknown;
}

export interface Breadcrumb {
  category: string;
  message: string;
  timestamp: string;
  data?: Record<string, unknown>;
}

export type CircuitBreakerState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerConfig {
  failureThreshold: number;
  baseCooldownMs: number;
  maxCooldownMs: number;
  jitterRatio: number;
}

export interface CircuitBreakerStatus {
  state: CircuitBreakerState;
  consecutiveFailures: number;
  tripCount: number;
  nextRetryAtMs: number;
  inFlightHalfOpenProbe: boolean;
}

const MAX_BREADCRUMBS = 20;
const DEDUP_WINDOW_MS = 60_000;
const MAX_DEDUP_ENTRIES = 100;

const DEFAULT_CIRCUIT_CONFIG: CircuitBreakerConfig = {
  failureThreshold: 3,
  baseCooldownMs: DEFAULT_QUOTA_COOLDOWN_MS,
  maxCooldownMs: MAX_QUOTA_COOLDOWN_MS,
  jitterRatio: 0.2,
};

class Logger {
  private _functions: ReturnType<typeof getFunctions> | null = null;
  private _logErrorCallable: ReturnType<typeof httpsCallable> | null = null;
  private isLogging = false;
  private breadcrumbs: Breadcrumb[] = [];
  private recentErrorTimestamps = new Map<string, number>();

  private circuitConfig: CircuitBreakerConfig = { ...DEFAULT_CIRCUIT_CONFIG };
  private circuitState: CircuitBreakerState = 'closed';
  private consecutiveFailures = 0;
  private tripCount = 0;
  private nextRetryAtMs = 0;
  private inFlightHalfOpenProbe = false;
  private persistenceUnavailable = false;
  private circuitEpoch = 0;

  private getFunctionsInstance() {
    if (!this._functions) {
      const apps = getApps();
      if (apps.length === 0) {
        return null;
      }
      this._functions = getFunctions(apps[0]);
    }
    return this._functions;
  }

  private getLogErrorCallable() {
    if (!this._logErrorCallable) {
      const functionsInstance = this.getFunctionsInstance();
      if (!functionsInstance) {
        return null;
      }
      this._logErrorCallable = httpsCallable(functionsInstance, 'logError');
    }
    return this._logErrorCallable;
  }

  configureCircuitBreaker(overrides: Partial<CircuitBreakerConfig>) {
    this.circuitConfig = {
      ...this.circuitConfig,
      ...overrides,
    };
  }

  getCircuitState(nowMs: number = Date.now()): CircuitBreakerStatus {
    const effectiveState: CircuitBreakerState =
      this.circuitState === 'open' && nowMs >= this.nextRetryAtMs
        ? 'half-open'
        : this.circuitState;
    return {
      state: effectiveState,
      consecutiveFailures: this.consecutiveFailures,
      tripCount: this.tripCount,
      nextRetryAtMs: this.nextRetryAtMs,
      inFlightHalfOpenProbe: this.inFlightHalfOpenProbe,
    };
  }

  /**
   * Immediately opens the remote logging circuit when Firestore quota exhaustion is observed
   * so client error handlers do not write back into an already-exhausted database.
   */
  notifyFirestoreQuotaExhausted(nowMs: number = Date.now()) {
    if (this.circuitState === 'open' && nowMs < this.nextRetryAtMs) {
      return;
    }
    this.tripCircuit(nowMs);
  }

  /**
   * Records a lightweight diagnostic breadcrumb leading up to any crash or error.
   */
  addBreadcrumb(category: string, message: string, data?: Record<string, unknown>) {
    try {
      const entry: Breadcrumb = {
        category: String(category).slice(0, 40),
        message: String(message).slice(0, 200),
        timestamp: new Date().toISOString(),
        ...(data ? { data } : {}),
      };
      this.breadcrumbs.push(entry);
      if (this.breadcrumbs.length > MAX_BREADCRUMBS) {
        this.breadcrumbs.shift();
      }
    } catch {
      // Never throw from diagnostic breadcrumbs
    }
  }

  getBreadcrumbs(): Breadcrumb[] {
    return [...this.breadcrumbs];
  }

  clearBreadcrumbs() {
    this.breadcrumbs = [];
  }

  resetForTests() {
    this.breadcrumbs = [];
    this.persistenceUnavailable = false;
    this.circuitEpoch++;
    this.recentErrorTimestamps.clear();
    this._functions = null;
    this._logErrorCallable = null;
    this.isLogging = false;
    this.circuitConfig = { ...DEFAULT_CIRCUIT_CONFIG };
    this.circuitState = 'closed';
    this.consecutiveFailures = 0;
    this.tripCount = 0;
    this.nextRetryAtMs = 0;
    this.inFlightHalfOpenProbe = false;
  }

  private tripCircuit(nowMs: number) {
    this.circuitEpoch++;
    this.tripCount += 1;
    const cooldownMs = computeJitteredBackoffMs(
      this.tripCount,
      this.circuitConfig.baseCooldownMs,
      this.circuitConfig.maxCooldownMs,
      this.circuitConfig.jitterRatio
    );
    this.circuitState = 'open';
    this.nextRetryAtMs = nowMs + cooldownMs;
    this.inFlightHalfOpenProbe = false;
  }

  private resetCircuit() {
    this.circuitState = 'closed';
    this.consecutiveFailures = 0;
    this.tripCount = 0;
    this.nextRetryAtMs = 0;
    this.inFlightHalfOpenProbe = false;
  }

  private canSendRemote(nowMs: number): { allowed: boolean; isProbe: boolean } {
    if (this.circuitState === 'closed') {
      return { allowed: true, isProbe: false };
    }
    if (this.circuitState === 'open') {
      if (nowMs < this.nextRetryAtMs) {
        return { allowed: false, isProbe: false };
      }
      this.circuitState = 'half-open';
    }
    // Half-open permits exactly one in-flight probe request at a time
    if (this.inFlightHalfOpenProbe) {
      return { allowed: false, isProbe: false };
    }
    this.inFlightHalfOpenProbe = true;
    return { allowed: true, isProbe: true };
  }

  private isCircuitTrippingError(error: unknown): {
    countsAsFailure: boolean;
    immediateTrip: boolean;
  } {
    if (isQuotaExhaustedError(error)) {
      return { countsAsFailure: true, immediateTrip: true };
    }
    if (
      isTransientAvailabilityError(error) ||
      isAuthError(error) ||
      isPermissionDeniedError(error)
    ) {
      return { countsAsFailure: true, immediateTrip: false };
    }
    // Treat generic network/callable rejections defensively so persistent backend failures open the circuit
    return { countsAsFailure: true, immediateTrip: false };
  }

  /**
   * Normalizes an error object into a serializable format
   */
  private normalizeError(error: unknown) {
    if (error instanceof Error) {
      return {
        message: error.message,
        stack: error.stack,
        name: error.name,
      };
    }
    if (typeof error === 'string') {
      return { message: error };
    }
    try {
      return { message: JSON.stringify(error) };
    } catch {
      return { message: String(error) };
    }
  }

  private isDuplicate(severity: LogSeverity, resolvedMessage: string, route: string): boolean {
    const now = Date.now();
    const dedupKey = `${severity}:${route}:${resolvedMessage.slice(0, 160)}`;
    const lastSeen = this.recentErrorTimestamps.get(dedupKey);
    if (lastSeen !== undefined && now - lastSeen < DEDUP_WINDOW_MS) {
      return true;
    }

    if (this.recentErrorTimestamps.size >= MAX_DEDUP_ENTRIES) {
      for (const [key, ts] of this.recentErrorTimestamps.entries()) {
        if (now - ts >= DEDUP_WINDOW_MS) {
          this.recentErrorTimestamps.delete(key);
        }
      }
      if (this.recentErrorTimestamps.size >= MAX_DEDUP_ENTRIES) {
        const oldestKey = this.recentErrorTimestamps.keys().next().value;
        if (oldestKey) {
          this.recentErrorTimestamps.delete(oldestKey);
        }
      }
    }

    this.recentErrorTimestamps.set(dedupKey, now);
    return false;
  }

  /**
   * Safely logs an event locally and forwards to backend unless deduplicated or circuit-broken.
   */
  private async log(
    severity: LogSeverity,
    message: string,
    error?: unknown,
    metadata?: LogMetadata
  ) {
    if (isExternalExtensionError(error) || isExternalExtensionError(message)) return;

    // Avoid recursive logging loops
    if (this.isLogging) return;

    const normalized = this.normalizeError(error);
    const resolvedMessage = message || normalized.message || 'Unknown error';
    const route = typeof window !== 'undefined' ? window.location.pathname : '/';

    if (this.isDuplicate(severity, resolvedMessage, route)) {
      return;
    }

    this.isLogging = true;

    let payload: Record<string, unknown>;
    let logErrorCallable: ReturnType<typeof httpsCallable> | null;

    try {
      const includeBreadcrumbs =
        severity === LogSeverity.ERROR || severity === LogSeverity.CRITICAL;
      const authUserId =
        (firebaseModule as { auth?: { currentUser?: { uid?: string } | null } }).auth?.currentUser?.uid;

      payload = {
        message: resolvedMessage,
        stack: normalized.stack,
        severity,
        source: 'frontend',
        route,
        browser: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
        appVersion: `${buildInfo.version}+${buildInfo.sha}`,
        userId: authUserId,
        metadata: {
          ...(metadata as Record<string, unknown>),
          name: normalized.name,
          buildNumber: APP_BUILD_NUMBER,
          timestamp: new Date().toISOString(),
          ...(includeBreadcrumbs && this.breadcrumbs.length > 0
            ? { breadcrumbs: this.getBreadcrumbs() }
            : {}),
        },
      };

      // Also log to local console for development
      const consoleMethod = severity === LogSeverity.ERROR || severity === LogSeverity.CRITICAL ? 'error' : 'warn';
      console[consoleMethod](`[Logger:${severity}] ${resolvedMessage}`, { error, metadata, payload });

      // Forward ERROR and CRITICAL events to Google Analytics / Firebase Analytics exception tracking
      const logAnalytics = (
        firebaseModule as {
          logAnalyticsEvent?: (name: string, params?: Record<string, unknown>) => unknown;
        }
      ).logAnalyticsEvent;
      if (includeBreadcrumbs && typeof logAnalytics === 'function') {
        void logAnalytics('exception', {
          description: resolvedMessage.slice(0, 150),
          fatal: severity === LogSeverity.CRITICAL,
        });
      }

      // Console-only INFO. Backend WARNINGs are not sampled a second time.
      if (severity === LogSeverity.INFO || (severity === LogSeverity.WARNING && Math.random() >= 0.25)) return;
      logErrorCallable = this.getLogErrorCallable();
    } catch (err) {
      console.warn('Logging utility failed to prepare error payload:', err);
      return;
    } finally {
      this.isLogging = false;
    }

    if (!logErrorCallable) return;

    const nowMs = Date.now();
    // If the error being reported is itself a Firestore quota error, short-circuit remote Firestore logging
    if (isQuotaExhaustedError(error)) {
      this.notifyFirestoreQuotaExhausted(nowMs);
      return;
    }

    const decision = this.canSendRemote(nowMs);
    if (!decision.allowed) {
      return;
    }

    const epoch = this.circuitEpoch;
    try {
      const { data } = await logErrorCallable(payload);
      if (epoch !== this.circuitEpoch) return;
      const persistence = (data as { persistence?: string } | undefined)?.persistence;
      if (persistence === 'unavailable' || (this.persistenceUnavailable && persistence !== 'stored')) {
        this.persistenceUnavailable = true;
        this.tripCircuit(Date.now());
        return;
      }
      this.persistenceUnavailable = false;
      this.resetCircuit();
    } catch (err) {
      if (epoch !== this.circuitEpoch) return;
      const classification = this.isCircuitTrippingError(err);
      if (classification.countsAsFailure) {
        this.consecutiveFailures += 1;
        if (
          decision.isProbe ||
          classification.immediateTrip ||
          this.consecutiveFailures >= this.circuitConfig.failureThreshold
        ) {
          this.tripCircuit(Date.now());
        }
      }
      // Gracefully fail without queueing or re-throwing
      console.warn('Logging utility failed to report error:', err);
    } finally {
      if (decision.isProbe) {
        this.inFlightHalfOpenProbe = false;
      }
    }
  }

  info(message: string, metadata?: LogMetadata) {
    void this.log(LogSeverity.INFO, message, undefined, metadata);
  }

  warn(message: string, error?: unknown, metadata?: LogMetadata) {
    void this.log(LogSeverity.WARNING, message, error, metadata);
  }

  error(message: string, error?: unknown, metadata?: LogMetadata) {
    void this.log(LogSeverity.ERROR, message, error, metadata);
  }

  critical(message: string, error?: unknown, metadata?: LogMetadata) {
    void this.log(LogSeverity.CRITICAL, message, error, metadata);
  }
}

export const logger = new Logger();
