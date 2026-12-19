import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetApps = vi.fn();
const mockGetFunctions = vi.fn();
const mockCallable = vi.fn();
const mockHttpsCallable = vi.fn();
const mockLogAnalyticsEvent = vi.fn();

vi.mock('firebase/app', () => ({
  getApps: (...args: unknown[]) => mockGetApps(...args),
}));

vi.mock('firebase/functions', () => ({
  getFunctions: (...args: unknown[]) => mockGetFunctions(...args),
  httpsCallable: (...args: unknown[]) => mockHttpsCallable(...args),
}));

vi.mock('../../firebase', () => ({
  auth: { currentUser: { uid: 'user-123' } },
  logAnalyticsEvent: (...args: unknown[]) => mockLogAnalyticsEvent(...args),
}));

import { logger } from '../logger';

describe('logger service (Web crash & error reporting)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    logger.resetForTests();
    mockGetApps.mockReturnValue([{ name: '[DEFAULT]' }]);
    mockGetFunctions.mockReturnValue({ _functions: true });
    mockHttpsCallable.mockReturnValue(mockCallable);
    mockCallable.mockResolvedValue({ data: { success: true } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('maintains a bounded breadcrumb trail and attaches it to critical errors', async () => {
    for (let i = 1; i <= 25; i++) {
      logger.addBreadcrumb('navigation', `Step ${i}`);
    }

    expect(logger.getBreadcrumbs()).toHaveLength(20);
    expect(logger.getBreadcrumbs()[0].message).toBe('Step 6');
    expect(logger.getBreadcrumbs()[19].message).toBe('Step 25');

    logger.critical('Render crash', new Error('Boom'));

    await vi.waitFor(() => {
      expect(mockCallable).toHaveBeenCalledTimes(1);
    });

    const payload = mockCallable.mock.calls[0][0] as {
      severity: string;
      userId: string;
      metadata: { breadcrumbs: Array<{ message: string }>; buildNumber: number };
    };
    expect(payload.severity).toBe('critical');
    expect(payload.userId).toBe('user-123');
    expect(payload.metadata.breadcrumbs).toHaveLength(20);
    expect(payload.metadata.buildNumber).toBeGreaterThanOrEqual(1);
    expect(mockLogAnalyticsEvent).toHaveBeenCalledWith('exception', {
      description: 'Render crash',
      fatal: true,
    });
  });

  it('keeps the persistence breaker open on degraded, stale and skipped successes', async () => {
    vi.useFakeTimers();
    logger.configureCircuitBreaker({ baseCooldownMs: 100, jitterRatio: 0 });
    mockCallable.mockResolvedValueOnce({ data: { success: true, persistence: 'unavailable' } })
      .mockResolvedValueOnce({ data: { success: true, persistence: 'stored' } })
      .mockResolvedValueOnce({ data: { success: true, persistence: 'skipped' } })
      .mockResolvedValueOnce({ data: { success: true, persistence: 'stored' } });
    logger.critical('outage');
    logger.error('late');
    await vi.advanceTimersByTimeAsync(1);
    expect(logger.getCircuitState().state).toBe('open');
    await vi.advanceTimersByTimeAsync(100);
    logger.error('skipped');
    await vi.advanceTimersByTimeAsync(1);
    expect(logger.getCircuitState().state).toBe('open');
    await vi.advanceTimersByTimeAsync(200);
    logger.error('probe');
    await vi.advanceTimersByTimeAsync(1);
    expect(logger.getCircuitState().state).toBe('closed');
  });

  it('keeps info local, samples warnings once, and always submits distinct errors', () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.25);
    try {
      logger.info('local');
      logger.warn('filtered');
      random.mockReturnValue(0.24);
      logger.warn('sampled');
      logger.error('problem');
      logger.critical('crash');
      expect(mockCallable.mock.calls.map(([p]) => p.severity)).toEqual(['warning', 'error', 'critical']);
      expect(console.warn).toHaveBeenCalledTimes(3);
    } finally {
      random.mockRestore();
    }
  });

  it('deduplicates identical errors within the session window', async () => {
    logger.error('Repeated failure', new Error('Same error'));
    logger.error('Repeated failure', new Error('Same error'));
    logger.error('Different failure', new Error('Other error'));

    await vi.waitFor(() => {
      expect(mockCallable).toHaveBeenCalledTimes(2);
    });
  });

  it('filters out external browser extension errors', async () => {
    const extError = new Error('Failed to connect to MetaMask');
    extError.stack = 'at chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn/inpage.js:1:1';

    logger.critical('Extension failure', extError);
    await Promise.resolve();

    expect(mockCallable).not.toHaveBeenCalled();
    expect(mockLogAnalyticsEvent).not.toHaveBeenCalled();
  });

  it('opens circuit breaker after repeated failures, keeps console logging, drops remote flood without queueing', async () => {
    logger.configureCircuitBreaker({
      failureThreshold: 3,
      baseCooldownMs: 300_000,
      maxCooldownMs: 1_800_000,
      jitterRatio: 0,
    });
    mockCallable.mockRejectedValue(Object.assign(new Error('unavailable'), { code: 'functions/unavailable' }));

    logger.error('Failure 1', new Error('E1'));
    await vi.waitFor(() => expect(mockCallable).toHaveBeenCalledTimes(1));
    expect(logger.getCircuitState().state).toBe('closed');

    logger.error('Failure 2', new Error('E2'));
    await vi.waitFor(() => expect(mockCallable).toHaveBeenCalledTimes(2));
    expect(logger.getCircuitState().state).toBe('closed');

    logger.error('Failure 3', new Error('E3'));
    await vi.waitFor(() => expect(logger.getCircuitState().state).toBe('open'));
    expect(mockCallable).toHaveBeenCalledTimes(3);

    // Subsequent distinct errors while open stay in local console and do NOT invoke callable or queue backlog
    for (let i = 4; i <= 25; i++) {
      logger.error(`Storm failure ${i}`, new Error(`Storm ${i}`));
    }
    await Promise.resolve();
    expect(mockCallable).toHaveBeenCalledTimes(3);
    expect(console.error).toHaveBeenCalledTimes(25);
  });

  it('immediately trips circuit breaker on Firestore quota exhaustion without re-invoking logError', async () => {
    const quotaError = Object.assign(new Error('Quota exceeded'), { code: 'resource-exhausted' });
    logger.error('Firestore read quota failed', quotaError);
    await Promise.resolve();

    expect(logger.getCircuitState().state).toBe('open');
    expect(mockCallable).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledTimes(1);

    // Also trips immediately if logError itself rejects with HTTP 429 / resource-exhausted
    logger.resetForTests();
    mockCallable.mockRejectedValueOnce(Object.assign(new Error('HTTP 429 Too Many Requests'), { status: 429 }));
    logger.error('Trigger rate limit', new Error('Burst'));
    await vi.waitFor(() => expect(logger.getCircuitState().state).toBe('open'));
    expect(mockCallable).toHaveBeenCalledTimes(1);
  });

  it('performs single-probe half-open recovery with exponential backoff and does not replay suppressed storm errors', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    logger.configureCircuitBreaker({
      failureThreshold: 1,
      baseCooldownMs: 60_000,
      maxCooldownMs: 600_000,
      jitterRatio: 0,
    });

    // First failure -> opens circuit for 60s
    const t0 = Date.now();
    mockCallable.mockRejectedValueOnce(Object.assign(new Error('deadline-exceeded'), { code: 'deadline-exceeded' }));
    logger.error('Outage A', new Error('Timeout'));
    await vi.advanceTimersByTimeAsync(0);
    expect(logger.getCircuitState().state).toBe('open');
    expect(logger.getCircuitState().nextRetryAtMs).toBe(t0 + 60_000);

    // Suppress storm while open
    logger.error('Suppressed B', new Error('Suppressed B'));
    logger.error('Suppressed C', new Error('Suppressed C'));
    expect(mockCallable).toHaveBeenCalledTimes(1);

    // Advance past 60s -> half-open permits exactly 1 in-flight probe
    vi.advanceTimersByTime(60_001);
    expect(logger.getCircuitState().state).toBe('half-open');

    let resolveProbe!: (v: { data: { success: boolean } }) => void;
    mockCallable.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveProbe = resolve;
        })
    );

    logger.error('Probe D', new Error('Probe D'));
    logger.error('Concurrent blocked E', new Error('Concurrent blocked E'));
    await vi.advanceTimersByTimeAsync(0);
    expect(mockCallable).toHaveBeenCalledTimes(2);

    // Probe succeeds -> closes circuit without replaying earlier suppressed B & C
    resolveProbe({ data: { success: true } });
    await vi.advanceTimersByTimeAsync(0);
    expect(logger.getCircuitState().state).toBe('closed');
    expect(mockCallable).toHaveBeenCalledTimes(2);

    // Verify exponential escalation when tripped twice
    let rejectSecondProbe!: (err: unknown) => void;
    mockCallable
      .mockRejectedValueOnce(Object.assign(new Error('503'), { code: 'unavailable' }))
      .mockImplementationOnce(
        () =>
          new Promise((_res, rej) => {
            rejectSecondProbe = rej;
          })
      );
    logger.error('Outage F', new Error('503'));
    await vi.advanceTimersByTimeAsync(0);
    expect(logger.getCircuitState().state).toBe('open');
    const firstBackoff = logger.getCircuitState().nextRetryAtMs - Date.now();
    expect(firstBackoff).toBe(60_000);

    vi.advanceTimersByTime(60_001);
    logger.error('Probe G', new Error('Probe G'));
    await vi.advanceTimersByTimeAsync(0);
    rejectSecondProbe(Object.assign(new Error('still down'), { code: 'unavailable' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(logger.getCircuitState().tripCount).toBe(2);
    const secondBackoff = logger.getCircuitState().nextRetryAtMs - Date.now();
    expect(secondBackoff).toBe(120_000);
  });
});
