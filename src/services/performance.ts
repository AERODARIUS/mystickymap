import { getApps, type FirebaseApp } from 'firebase/app';
import {
  getPerformance,
  initializePerformance,
  trace,
  type FirebasePerformance,
  type PerformanceTrace,
} from 'firebase/performance';

const CONSENT_STORAGE_KEY = 'spotheon_consent_mode_v2';
const MAX_TRACE_NAME_LENGTH = 100;
const MAX_ATTRIBUTE_KEY_LENGTH = 40;
const MAX_ATTRIBUTE_VALUE_LENGTH = 100;
const MAX_ATTRIBUTES_PER_TRACE = 5;

export interface PerformanceTraceHandle {
  stop: (metrics?: Record<string, number>, attributes?: Record<string, string>) => void;
  putAttribute: (attr: string, value: string) => void;
  putMetric: (metricName: string, value: number) => void;
  incrementMetric: (metricName: string, delta?: number) => void;
}

let cachedPerf: FirebasePerformance | null = null;

function isBrowserPerformanceSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.performance !== 'undefined' &&
    typeof indexedDB !== 'undefined'
  );
}

function readAnalyticsConsentPreference(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    const raw = localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return true;
    const parsed = JSON.parse(raw) as { analytics?: unknown };
    return parsed.analytics !== false;
  } catch {
    return true;
  }
}

export function sanitizeTraceName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/^_+/, '')
    .replace(/\s+/g, '_')
    .slice(0, MAX_TRACE_NAME_LENGTH);
  return cleaned || 'custom_trace';
}

function sanitizeAttributeKey(key: string): string {
  return key
    .trim()
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .slice(0, MAX_ATTRIBUTE_KEY_LENGTH);
}

function sanitizeAttributeValue(value: string): string {
  return String(value).slice(0, MAX_ATTRIBUTE_VALUE_LENGTH);
}

function applyAttributes(
  perfTrace: PerformanceTrace,
  attributes?: Record<string, string>
): void {
  if (!attributes) return;
  let count = Object.keys(perfTrace.getAttributes?.() ?? {}).length;
  for (const [rawKey, rawVal] of Object.entries(attributes)) {
    if (count >= MAX_ATTRIBUTES_PER_TRACE) break;
    const key = sanitizeAttributeKey(rawKey);
    if (!key) continue;
    perfTrace.putAttribute(key, sanitizeAttributeValue(rawVal));
    count += 1;
  }
}

/**
 * Safely initializes Firebase Performance Monitoring in supported browser environments.
 */
export function initPerformanceMonitoring(app?: FirebaseApp): FirebasePerformance | null {
  if (!isBrowserPerformanceSupported()) {
    return null;
  }

  if (cachedPerf) {
    return cachedPerf;
  }

  try {
    const targetApp = app ?? getApps()[0];
    if (!targetApp) {
      return null;
    }

    const enabled = readAnalyticsConsentPreference();
    try {
      cachedPerf = initializePerformance(targetApp, {
        dataCollectionEnabled: enabled,
        instrumentationEnabled: enabled,
      });
    } catch {
      // If already initialized on this FirebaseApp instance, retrieve the singleton
      cachedPerf = getPerformance(targetApp);
      cachedPerf.dataCollectionEnabled = enabled;
      cachedPerf.instrumentationEnabled = enabled;
    }
    return cachedPerf;
  } catch (err) {
    console.warn('Firebase Performance Monitoring unavailable in this environment:', err);
    return null;
  }
}

/**
 * Returns the active FirebasePerformance instance if available.
 */
export function getPerformanceInstance(): FirebasePerformance | null {
  if (cachedPerf) {
    return cachedPerf;
  }
  return initPerformanceMonitoring();
}

/**
 * Updates Performance Monitoring collection & automatic instrumentation flags.
 */
export function setPerformanceCollectionEnabled(enabled: boolean): void {
  const perf = getPerformanceInstance();
  if (!perf) return;
  try {
    perf.dataCollectionEnabled = enabled;
    perf.instrumentationEnabled = enabled;
  } catch (err) {
    console.warn('Failed to update Performance Monitoring consent state:', err);
  }
}

/**
 * Starts a custom Firebase Performance trace. Returns null if Performance Monitoring is unavailable.
 */
export function startTrace(
  name: string,
  attributes?: Record<string, string>
): PerformanceTraceHandle | null {
  const perf = getPerformanceInstance();
  if (!perf || !perf.dataCollectionEnabled) {
    return null;
  }

  try {
    const perfTrace = trace(perf, sanitizeTraceName(name));
    applyAttributes(perfTrace, attributes);
    perfTrace.start();

    let stopped = false;

    return {
      stop(metrics?: Record<string, number>, stopAttributes?: Record<string, string>) {
        if (stopped) return;
        stopped = true;
        try {
          applyAttributes(perfTrace, stopAttributes);
          if (metrics) {
            for (const [metricName, value] of Object.entries(metrics)) {
              if (Number.isFinite(value)) {
                perfTrace.putMetric(sanitizeAttributeKey(metricName), Math.floor(value));
              }
            }
          }
          perfTrace.stop();
        } catch {
          // Never throw from telemetry cleanup
        }
      },
      putAttribute(attr: string, value: string) {
        if (stopped) return;
        try {
          applyAttributes(perfTrace, { [attr]: value });
        } catch {
          // Ignore invalid attribute errors
        }
      },
      putMetric(metricName: string, value: number) {
        if (stopped || !Number.isFinite(value)) return;
        try {
          perfTrace.putMetric(sanitizeAttributeKey(metricName), Math.floor(value));
        } catch {
          // Ignore metric errors
        }
      },
      incrementMetric(metricName: string, delta = 1) {
        if (stopped || !Number.isFinite(delta)) return;
        try {
          perfTrace.incrementMetric(sanitizeAttributeKey(metricName), Math.floor(delta));
        } catch {
          // Ignore metric errors
        }
      },
    };
  } catch {
    return null;
  }
}

/**
 * Measures an asynchronous operation with a Firebase Performance custom trace.
 */
export async function measureAsync<T>(
  name: string,
  fn: () => Promise<T>,
  attributes?: Record<string, string>
): Promise<T> {
  const handle = startTrace(name, attributes);
  let status = 'success';
  try {
    return await fn();
  } catch (error) {
    status = 'error';
    throw error;
  } finally {
    handle?.stop(undefined, { status });
  }
}

/**
 * Records a pre-measured custom trace duration.
 */
export function recordTraceMetric(
  name: string,
  startTimeMs: number,
  durationMs: number,
  options?: {
    metrics?: Record<string, number>;
    attributes?: Record<string, string>;
  }
): void {
  const perf = getPerformanceInstance();
  if (!perf || !perf.dataCollectionEnabled) return;

  try {
    const perfTrace = trace(perf, sanitizeTraceName(name));
    const safeDuration = Math.max(1, Math.round(durationMs));
    const safeMetrics: Record<string, number> | undefined = options?.metrics
      ? Object.fromEntries(
          Object.entries(options.metrics)
            .filter(([, val]) => Number.isFinite(val))
            .map(([k, val]) => [sanitizeAttributeKey(k), Math.floor(val)])
        )
      : undefined;
    const safeAttributes: Record<string, string> | undefined = options?.attributes
      ? Object.fromEntries(
          Object.entries(options.attributes)
            .slice(0, MAX_ATTRIBUTES_PER_TRACE)
            .map(([k, v]) => [sanitizeAttributeKey(k), sanitizeAttributeValue(v)])
            .filter(([k]) => Boolean(k))
        )
      : undefined;

    perfTrace.record(startTimeMs, safeDuration, {
      ...(safeMetrics ? { metrics: safeMetrics } : {}),
      ...(safeAttributes ? { attributes: safeAttributes } : {}),
    });
  } catch {
    // Ignore telemetry failures
  }
}

export function _resetPerformanceCacheForTests(): void {
  cachedPerf = null;
}
