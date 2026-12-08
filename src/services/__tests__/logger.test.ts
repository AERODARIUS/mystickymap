import { beforeEach, describe, expect, it, vi } from 'vitest';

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
});
