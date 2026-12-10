import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FRAUD_DEFENSE_SITE_KEY,
  verifyFraudDefenseAssessment,
} from '../../../server/fraudDefenseVerify';
import {
  executeFraudDefense,
  resetFraudDefenseStateForTests,
  verifyProtectedAction,
} from '../fraudDefense';

describe('Fraud Defense Step 2 verification', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    resetFraudDefenseStateForTests();
    delete (window as unknown as { grecaptcha?: unknown }).grecaptcha;
    document.querySelectorAll('[data-fraud-defense-widget]').forEach((el) => el.remove());
  });

  it('rejects unsupported or missing Fraud Defense actions with 400', async () => {
    const missing = await verifyFraudDefenseAssessment({ token: 'tok' });
    expect(missing.statusCode).toBe(400);
    expect(missing.body).toMatchObject({ verified: false, error: 'invalid_action' });

    const invalid = await verifyFraudDefenseAssessment({
      token: 'tok',
      action: 'ARBITRARY_ACTION',
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toMatchObject({ verified: false, error: 'invalid_action' });
  });

  it('skips server enforcement gracefully when RECAPTCHA_ENTERPRISE_API_KEY is unset', async () => {
    vi.stubEnv('RECAPTCHA_ENTERPRISE_API_KEY', '');
    const result = await verifyFraudDefenseAssessment({
      token: 'client-token',
      action: 'LOGIN',
    });

    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual({
      verified: true,
      enforced: false,
      error: 'assessment_key_not_configured',
    });
  });

  it('rejects missing token with 400 when RECAPTCHA_ENTERPRISE_API_KEY is configured', async () => {
    vi.stubEnv('RECAPTCHA_ENTERPRISE_API_KEY', 'server-assessment-key');
    const result = await verifyFraudDefenseAssessment({
      token: '   ',
      action: 'LOGIN',
    });

    expect(result.statusCode).toBe(400);
    expect(result.body).toMatchObject({
      verified: false,
      enforced: true,
      error: 'missing_or_invalid_token',
    });
  });

  it('calls Google Cloud reCAPTCHA Enterprise assessments endpoint and approves valid high-score tokens', async () => {
    vi.stubEnv('RECAPTCHA_ENTERPRISE_API_KEY', 'server-assessment-key');
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        tokenProperties: { valid: true, action: 'LOGIN' },
        riskAnalysis: { score: 0.9, reasons: [] },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await verifyFraudDefenseAssessment({
      token: 'enterprise-response-token',
      action: 'LOGIN',
    });

    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual({
      verified: true,
      enforced: true,
      score: 0.9,
      reasons: [],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      'https://recaptchaenterprise.googleapis.com/v1/projects/mystickymap/assessments?key=server-assessment-key'
    );
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      event: {
        token: 'enterprise-response-token',
        expectedAction: 'LOGIN',
        siteKey: DEFAULT_FRAUD_DEFENSE_SITE_KEY,
      },
    });
  });

  it('blocks low-score, invalid, or mismatched-action assessments with 403', async () => {
    vi.stubEnv('RECAPTCHA_ENTERPRISE_API_KEY', 'server-assessment-key');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          tokenProperties: { valid: true, action: 'LOGIN' },
          riskAnalysis: { score: 0.1, reasons: ['AUTOMATION'] },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          tokenProperties: { valid: true, action: 'SIGNUP' },
          riskAnalysis: { score: 0.95 },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          tokenProperties: { valid: false, invalidReason: 'EXPIRED' },
          riskAnalysis: { score: 0.9 },
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const lowScore = await verifyFraudDefenseAssessment({ token: 't1', action: 'LOGIN' });
    expect(lowScore.statusCode).toBe(403);
    expect(lowScore.body).toMatchObject({ verified: false, enforced: true, score: 0.1 });

    const mismatch = await verifyFraudDefenseAssessment({ token: 't2', action: 'LOGIN' });
    expect(mismatch.statusCode).toBe(403);
    expect(mismatch.body).toMatchObject({ verified: false, enforced: true });

    const invalid = await verifyFraudDefenseAssessment({ token: 't3', action: 'LOGIN' });
    expect(invalid.statusCode).toBe(403);
    expect(invalid.body).toMatchObject({ verified: false, enforced: true });
  });

  it('uses an explicit invisible widget when enterprise.render is available alongside another script key', async () => {
    const renderMock = vi.fn().mockReturnValue(42);
    const executeMock = vi.fn().mockResolvedValue('widget-token-42');
    (window as unknown as { grecaptcha: unknown }).grecaptcha = {
      enterprise: {
        ready: (cb: () => void) => cb(),
        render: renderMock,
        execute: executeMock,
      },
    };

    const firstToken = await executeFraudDefense('LOGIN');
    const secondToken = await executeFraudDefense('SIGNUP');

    expect(firstToken).toBe('widget-token-42');
    expect(secondToken).toBe('widget-token-42');
    expect(renderMock).toHaveBeenCalledTimes(1);
    expect(renderMock).toHaveBeenCalledWith(expect.any(HTMLElement), {
      sitekey: DEFAULT_FRAUD_DEFENSE_SITE_KEY,
      size: 'invisible',
    });
    expect(executeMock).toHaveBeenNthCalledWith(1, 42, { action: 'LOGIN' });
    expect(executeMock).toHaveBeenNthCalledWith(2, 42, { action: 'SIGNUP' });
  });

  it('verifyProtectedAction posts the client token to /api/fraud-defense/verify and throws on enforced rejection', async () => {
    (window as unknown as { grecaptcha: unknown }).grecaptcha = {
      enterprise: {
        ready: (cb: () => void) => cb(),
        execute: vi.fn().mockResolvedValue('client-enterprise-token'),
      },
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ verified: true, enforced: true, score: 0.9 }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: async () => ({ verified: false, enforced: true, error: 'security_verification_failed' }),
      });
    vi.stubGlobal('fetch', fetchMock);

    await expect(verifyProtectedAction('LOGIN')).resolves.toBe('client-enterprise-token');
    expect(fetchMock).toHaveBeenCalledWith('/api/fraud-defense/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'client-enterprise-token', action: 'LOGIN' }),
    });

    await expect(verifyProtectedAction('LOGIN')).rejects.toMatchObject({
      code: 'auth/invalid-recaptcha-token',
    });
  });
});

