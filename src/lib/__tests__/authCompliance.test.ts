import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Auth } from 'firebase/auth';
import {
  buildFallbackPasswordStatus,
  checkPasswordCompliance,
  isValidEmailAddress,
  mapAuthError,
  normalizeEmail,
  sanitizeDisplayName,
} from '../authCompliance';
import { attachMapsAppCheck } from '../mapsAppCheck';
import {
  DEFAULT_RECAPTCHA_ENTERPRISE_SITE_KEY,
  executeFraudDefense,
} from '../fraudDefense';

const mockValidatePassword = vi.fn();

vi.mock('firebase/auth', async () => {
  const actual = await vi.importActual<typeof import('firebase/auth')>('firebase/auth');
  return {
    ...actual,
    validatePassword: (...args: unknown[]) => mockValidatePassword(...args),
  };
});

describe('authCompliance utilities', () => {
  afterEach(() => {
    vi.clearAllMocks();
    delete (window as unknown as { google?: unknown }).google;
    delete (window as unknown as { grecaptcha?: unknown }).grecaptcha;
  });

  it('normalizes and validates email addresses safely', () => {
    expect(normalizeEmail('  Alice.Explorer@Example.COM  ')).toBe('alice.explorer@example.com');
    expect(isValidEmailAddress('user@spotheon.app')).toBe(true);
    expect(isValidEmailAddress('invalid-email')).toBe(false);
    expect(isValidEmailAddress('user@localhost')).toBe(false);
    expect(isValidEmailAddress('a'.repeat(250) + '@x.com')).toBe(false);
  });

  it('sanitizes display names and strips control/newline characters', () => {
    expect(sanitizeDisplayName('  Ada\nLovelace\t ')).toBe('Ada Lovelace');
    expect(sanitizeDisplayName('X'.repeat(150))).toHaveLength(100);
  });

  it('unifies credential errors to comply with Email Enumeration Protection', () => {
    expect(mapAuthError({ code: 'auth/invalid-credential' }).translationKey).toBe(
      'auth.errors.invalid_credentials'
    );
    expect(mapAuthError({ code: 'auth/wrong-password' }).translationKey).toBe(
      'auth.errors.invalid_credentials'
    );
    expect(mapAuthError({ code: 'auth/user-not-found' }).translationKey).toBe(
      'auth.errors.invalid_credentials'
    );
    expect(mapAuthError({ code: 'auth/invalid-login-credentials' }).translationKey).toBe(
      'auth.errors.invalid_credentials'
    );
  });

  it('maps Fraud Defense / reCAPTCHA and App Check errors cleanly', () => {
    expect(mapAuthError({ code: 'auth/missing-recaptcha-token' }).translationKey).toBe(
      'auth.errors.recaptcha_blocked'
    );
    expect(mapAuthError({ code: 'auth/invalid-recaptcha-token' }).translationKey).toBe(
      'auth.errors.recaptcha_blocked'
    );
    expect(mapAuthError({ code: 'auth/recaptcha-not-enabled' }).translationKey).toBe(
      'auth.errors.recaptcha_blocked'
    );
    expect(mapAuthError({ code: 'auth/too-many-requests' }).translationKey).toBe(
      'auth.errors.too_many_requests'
    );
    expect(mapAuthError({ code: 'auth/popup-closed-by-user' }).silent).toBe(true);
    expect(mapAuthError({ code: 'auth/unauthorized-domain' }).isDomainBlocked).toBe(true);
  });

  it('evaluates Firebase Auth validatePassword policy and falls back when unavailable', async () => {
    mockValidatePassword.mockResolvedValueOnce({
      isValid: false,
      meetsMinPasswordLength: true,
      containsLowercaseLetter: true,
      containsUppercaseLetter: false,
      containsNumericCharacter: true,
      containsNonAlphanumericCharacter: false,
      passwordPolicy: {
        customStrengthOptions: {
          minPasswordLength: 10,
          containsLowercaseLetter: true,
          containsUppercaseLetter: true,
          containsNumericCharacter: true,
          containsNonAlphanumericCharacter: true,
        },
      },
    });

    const mockAuth = { config: {} } as unknown as Auth;
    const status = await checkPasswordCompliance(mockAuth, 'weakpass1');
    expect(mockValidatePassword).toHaveBeenCalledWith(mockAuth, 'weakpass1');
    expect(status.isValid).toBe(false);
    expect(status.minLength).toBe(10);
    expect(status.requiresUppercase).toBe(true);
    expect(status.containsUppercaseLetter).toBe(false);
    expect(status.requiresNonAlphanumeric).toBe(true);

    // Fallback check when auth lacks config or validatePassword throws
    mockValidatePassword.mockRejectedValueOnce(new Error('offline'));
    const fallback = await checkPasswordCompliance(mockAuth, 'abc123');
    expect(fallback).toEqual(buildFallbackPasswordStatus('abc123'));
    expect(fallback.isValid).toBe(true);
  });

  it('attaches Firebase App Check token fetcher to Google Maps Settings singleton', async () => {
    const settingsInstance: { fetchAppCheckToken?: () => Promise<{ token: string }> } = {};
    const importLibrary = vi.fn().mockResolvedValue({
      Settings: {
        getInstance: () => settingsInstance,
      },
    });

    (window as unknown as { google: unknown }).google = {
      maps: { importLibrary },
    };

    const fetcher = vi.fn().mockResolvedValue({ token: 'appcheck-jwt' });
    const attached = await attachMapsAppCheck(fetcher);

    expect(attached).toBe(true);
    expect(importLibrary).toHaveBeenCalledWith('core');
    expect(settingsInstance.fetchAppCheckToken).toBe(fetcher);
    expect(await settingsInstance.fetchAppCheckToken?.()).toEqual({ token: 'appcheck-jwt' });
  });

  it('executes Google Cloud reCAPTCHA Enterprise (Fraud Defense) for named actions and degrades gracefully when unavailable', async () => {
    expect(await executeFraudDefense('LOGIN')).toBeNull();

    const executeMock = vi.fn().mockResolvedValue('fraud-defense-token-123');
    (window as unknown as { grecaptcha: unknown }).grecaptcha = {
      enterprise: {
        ready: (cb: () => void) => cb(),
        execute: executeMock,
      },
    };

    const token = await executeFraudDefense('LOGIN');
    expect(token).toBe('fraud-defense-token-123');
    expect(executeMock).toHaveBeenCalledWith(DEFAULT_RECAPTCHA_ENTERPRISE_SITE_KEY, {
      action: 'LOGIN',
    });
  });
});
