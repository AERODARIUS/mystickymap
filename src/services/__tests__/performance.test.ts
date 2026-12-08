import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetApps = vi.fn();
const mockInitializePerformance = vi.fn();
const mockGetPerformance = vi.fn();
const mockTrace = vi.fn();

vi.mock('firebase/app', () => ({
  getApps: (...args: unknown[]) => mockGetApps(...args),
}));

vi.mock('firebase/performance', () => ({
  initializePerformance: (...args: unknown[]) => mockInitializePerformance(...args),
  getPerformance: (...args: unknown[]) => mockGetPerformance(...args),
  trace: (...args: unknown[]) => mockTrace(...args),
}));

import {
  _resetPerformanceCacheForTests,
  initPerformanceMonitoring,
  measureAsync,
  recordTraceMetric,
  sanitizeTraceName,
  setPerformanceCollectionEnabled,
  startTrace,
} from '../performance';

function createFakeTrace() {
  const attributes: Record<string, string> = {};
  return {
    start: vi.fn(),
    stop: vi.fn(),
    record: vi.fn(),
    putAttribute: vi.fn((k: string, v: string) => {
      attributes[k] = v;
    }),
    getAttributes: vi.fn(() => attributes),
    putMetric: vi.fn(),
    incrementMetric: vi.fn(),
  };
}

describe('performance service', () => {
  const originalIndexedDB = globalThis.indexedDB;

  beforeEach(() => {
    vi.clearAllMocks();
    _resetPerformanceCacheForTests();
    localStorage.clear();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: {},
      configurable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: originalIndexedDB,
      configurable: true,
    });
  });

  it('sanitizes trace names according to Firebase constraints', () => {
    expect(sanitizeTraceName('  _my custom trace  ')).toBe('my_custom_trace');
    expect(sanitizeTraceName('___')).toBe('custom_trace');
    expect(sanitizeTraceName('a'.repeat(150)).length).toBe(100);
  });

  it('initializes performance monitoring respecting stored analytics consent', () => {
    const fakeApp = { name: '[DEFAULT]' } as never;
    const fakePerf = { dataCollectionEnabled: false, instrumentationEnabled: false };
    mockGetApps.mockReturnValue([fakeApp]);
    mockInitializePerformance.mockReturnValue(fakePerf);

    localStorage.setItem(
      'spotheon_consent_mode_v2',
      JSON.stringify({ analytics: false, marketing: false, timestamp: Date.now() })
    );

    const instance = initPerformanceMonitoring(fakeApp);
    expect(instance).toBe(fakePerf);
    expect(mockInitializePerformance).toHaveBeenCalledWith(fakeApp, {
      dataCollectionEnabled: false,
      instrumentationEnabled: false,
    });

    setPerformanceCollectionEnabled(true);
    expect(fakePerf.dataCollectionEnabled).toBe(true);
    expect(fakePerf.instrumentationEnabled).toBe(true);
  });

  it('falls back to getPerformance if already initialized on the FirebaseApp', () => {
    const fakeApp = { name: '[DEFAULT]' } as never;
    const fakePerf = { dataCollectionEnabled: true, instrumentationEnabled: true };
    mockGetApps.mockReturnValue([fakeApp]);
    mockInitializePerformance.mockImplementation(() => {
      throw new Error('already initialized');
    });
    mockGetPerformance.mockReturnValue(fakePerf);

    const instance = initPerformanceMonitoring(fakeApp);
    expect(instance).toBe(fakePerf);
    expect(mockGetPerformance).toHaveBeenCalledWith(fakeApp);
  });

  it('starts and stops traces safely with attribute/metric sanitization', () => {
    const fakeApp = { name: '[DEFAULT]' } as never;
    const fakePerf = { dataCollectionEnabled: true, instrumentationEnabled: true };
    const fakeTrace = createFakeTrace();
    mockGetApps.mockReturnValue([fakeApp]);
    mockInitializePerformance.mockReturnValue(fakePerf);
    mockTrace.mockReturnValue(fakeTrace);

    const handle = startTrace('  _note_save  ', { action: 'create' });
    expect(handle).not.toBeNull();
    expect(mockTrace).toHaveBeenCalledWith(fakePerf, 'note_save');
    expect(fakeTrace.putAttribute).toHaveBeenCalledWith('action', 'create');
    expect(fakeTrace.start).toHaveBeenCalledTimes(1);

    handle!.stop({ row_count: 12.8 }, { status: 'success' });
    handle!.stop({ row_count: 99 }, { status: 'ignored' }); // idempotent double stop

    expect(fakeTrace.putMetric).toHaveBeenCalledTimes(1);
    expect(fakeTrace.putMetric).toHaveBeenCalledWith('row_count', 12);
    expect(fakeTrace.stop).toHaveBeenCalledTimes(1);
  });

  it('measures async functions and tags success/error status', async () => {
    const fakeApp = { name: '[DEFAULT]' } as never;
    const fakePerf = { dataCollectionEnabled: true, instrumentationEnabled: true };
    const fakeTrace1 = createFakeTrace();
    const fakeTrace2 = createFakeTrace();
    mockGetApps.mockReturnValue([fakeApp]);
    mockInitializePerformance.mockReturnValue(fakePerf);
    mockTrace.mockReturnValueOnce(fakeTrace1).mockReturnValueOnce(fakeTrace2);

    const result = await measureAsync('qr_note_lookup', async () => 'ok', { source: 'qr' });
    expect(result).toBe('ok');
    expect(fakeTrace1.putAttribute).toHaveBeenCalledWith('status', 'success');
    expect(fakeTrace1.stop).toHaveBeenCalledTimes(1);

    await expect(
      measureAsync('qr_note_lookup', async () => {
        throw new Error('network failed');
      })
    ).rejects.toThrow('network failed');
    expect(fakeTrace2.putAttribute).toHaveBeenCalledWith('status', 'error');
    expect(fakeTrace2.stop).toHaveBeenCalledTimes(1);
  });

  it('records pre-timed traces with recordTraceMetric', () => {
    const fakeApp = { name: '[DEFAULT]' } as never;
    const fakePerf = { dataCollectionEnabled: true, instrumentationEnabled: true };
    const fakeTrace = createFakeTrace();
    mockGetApps.mockReturnValue([fakeApp]);
    mockInitializePerformance.mockReturnValue(fakePerf);
    mockTrace.mockReturnValue(fakeTrace);

    recordTraceMetric('custom_metric', 1000, 42.6, {
      metrics: { items: 5.9 },
      attributes: { mode: 'map' },
    });

    expect(fakeTrace.record).toHaveBeenCalledWith(1000, 43, {
      metrics: { items: 5 },
      attributes: { mode: 'map' },
    });
  });
});
