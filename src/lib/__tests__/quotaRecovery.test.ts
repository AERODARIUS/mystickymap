import { afterEach, expect, it, vi } from 'vitest';
import {
  computeJitteredBackoffMs, installQuotaProbe, notifyFirestoreQuotaExhausted,
  isFirestoreQuotaBlocked, probeQuotaRecovery, recoveryVersion, resetQuotaResilienceForTests,
} from '../firestoreResilience';

afterEach(() => {
  resetQuotaResilienceForTests();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('caps jitter and resumes a stationary online tab with just one live server probe', async () => {
  expect(computeJitteredBackoffMs(8, 300000, 1800000, 0.2, 1)).toBe(1800000);
  vi.useFakeTimers();
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  let finish!: () => void;
  const request = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const dispose = installQuotaProbe(request);
  try {
    const previous = recoveryVersion();
    notifyFirestoreQuotaExhausted(Date.now(), 0.5);
    await vi.advanceTimersByTimeAsync(300001);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(1);
    expect(request).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(1);
    const concurrent = probeQuotaRecovery();
    expect(probeQuotaRecovery()).toBe(concurrent);
    expect(isFirestoreQuotaBlocked()).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    finish();
    expect(await concurrent).toBe(true);
    expect(isFirestoreQuotaBlocked()).toBe(false);
    expect(recoveryVersion()).toBe(previous + 1);
  } finally { dispose(); }
});

it('backs off after a failed server read and retries without a reload', async () => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const check = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
  const dispose = installQuotaProbe(check);
  try {
    notifyFirestoreQuotaExhausted(Date.now(), 0.5);
    await vi.advanceTimersByTimeAsync(300001);
    expect(isFirestoreQuotaBlocked()).toBe(true);
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(700000);
    expect(check).toHaveBeenCalledTimes(2);
    expect(isFirestoreQuotaBlocked()).toBe(false);
  } finally { dispose(); }
});
