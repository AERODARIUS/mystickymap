import { validatePassword, type Auth, type PasswordValidationStatus } from 'firebase/auth';

const EMAIL_PATTERN =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export const MAX_EMAIL_LENGTH = 254;
export const MAX_DISPLAY_NAME_LENGTH = 100;
export const MIN_FALLBACK_PASSWORD_LENGTH = 6;

export interface PasswordComplianceStatus {
  isValid: boolean;
  meetsMinPasswordLength: boolean;
  minLength: number;
  requiresLowercase: boolean;
  containsLowercaseLetter: boolean;
  requiresUppercase: boolean;
  containsUppercaseLetter: boolean;
  requiresNumeric: boolean;
  containsNumericCharacter: boolean;
  requiresNonAlphanumeric: boolean;
  containsNonAlphanumericCharacter: boolean;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmailAddress(email: string): boolean {
  const normalized = normalizeEmail(email);
  return normalized.length > 0 && normalized.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(normalized);
}

export function sanitizeDisplayName(displayName: string): string {
  return displayName.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_DISPLAY_NAME_LENGTH);
}

export function buildFallbackPasswordStatus(password: string): PasswordComplianceStatus {
  const meetsMin = password.length >= MIN_FALLBACK_PASSWORD_LENGTH;
  return {
    isValid: meetsMin,
    meetsMinPasswordLength: meetsMin,
    minLength: MIN_FALLBACK_PASSWORD_LENGTH,
    requiresLowercase: false,
    containsLowercaseLetter: /[a-z]/.test(password),
    requiresUppercase: false,
    containsUppercaseLetter: /[A-Z]/.test(password),
    requiresNumeric: false,
    containsNumericCharacter: /[0-9]/.test(password),
    requiresNonAlphanumeric: false,
    containsNonAlphanumericCharacter: /[^a-zA-Z0-9]/.test(password),
  };
}

export function mapFirebasePasswordStatus(status: PasswordValidationStatus): PasswordComplianceStatus {
  const policyOptions = status.passwordPolicy?.customStrengthOptions;
  const minLength = policyOptions?.minPasswordLength ?? MIN_FALLBACK_PASSWORD_LENGTH;
  const requiresLowercase = Boolean(policyOptions?.containsLowercaseLetter);
  const requiresUppercase = Boolean(policyOptions?.containsUppercaseLetter);
  const requiresNumeric = Boolean(policyOptions?.containsNumericCharacter);
  const requiresNonAlphanumeric = Boolean(policyOptions?.containsNonAlphanumericCharacter);

  return {
    isValid: status.isValid,
    meetsMinPasswordLength: status.meetsMinPasswordLength ?? false,
    minLength,
    requiresLowercase,
    containsLowercaseLetter: status.containsLowercaseLetter ?? false,
    requiresUppercase,
    containsUppercaseLetter: status.containsUppercaseLetter ?? false,
    requiresNumeric,
    containsNumericCharacter: status.containsNumericCharacter ?? false,
    requiresNonAlphanumeric,
    containsNonAlphanumericCharacter: status.containsNonAlphanumericCharacter ?? false,
  };
}

export async function checkPasswordCompliance(
  auth: Auth,
  password: string
): Promise<PasswordComplianceStatus> {
  if (!password) {
    return buildFallbackPasswordStatus('');
  }
  try {
    if (typeof validatePassword === 'function' && auth && 'config' in auth) {
      const status = await validatePassword(auth, password);
      return mapFirebasePasswordStatus(status);
    }
  } catch (error) {
    console.debug('Falling back to baseline password validation:', error);
  }
  return buildFallbackPasswordStatus(password);
}

export type AuthErrorTranslationKey =
  | 'auth.errors.invalid_credentials'
  | 'auth.errors.email_in_use'
  | 'auth.errors.invalid_email'
  | 'auth.errors.weak_password'
  | 'auth.errors.too_many_requests'
  | 'auth.errors.recaptcha_blocked'
  | 'auth.errors.user_disabled'
  | 'auth.errors.operation_not_allowed'
  | 'auth.errors.network'
  | 'auth.errors.popup_blocked'
  | 'auth.errors.unauthorized_domain'
  | 'auth.errors.generic';

export interface MappedAuthError {
  translationKey: AuthErrorTranslationKey;
  silent?: boolean;
  isDomainBlocked?: boolean;
}

/**
 * Maps Firebase Auth & Fraud Defense / reCAPTCHA error codes to user-safe messages
 * compliant with Email Enumeration Protection (never disclosing whether an account exists on sign-in).
 */
export function mapAuthError(error: unknown): MappedAuthError {
  const err = error as { code?: string; message?: string } | null | undefined;
  const code = typeof err?.code === 'string' ? err.code : '';
  const message = typeof err?.message === 'string' ? err.message : '';

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return { translationKey: 'auth.errors.generic', silent: true };
  }

  if (code === 'auth/unauthorized-domain' || message.includes('auth/requests-from-referer')) {
    return { translationKey: 'auth.errors.unauthorized_domain', isDomainBlocked: true };
  }

  if (code === 'auth/popup-blocked') {
    return { translationKey: 'auth.errors.popup_blocked' };
  }

  // Email Enumeration Protection merges wrong-password and user-not-found into invalid-credential
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-login-credentials'
  ) {
    return { translationKey: 'auth.errors.invalid_credentials' };
  }

  if (code === 'auth/email-already-in-use') {
    return { translationKey: 'auth.errors.email_in_use' };
  }

  if (code === 'auth/invalid-email') {
    return { translationKey: 'auth.errors.invalid_email' };
  }

  if (code === 'auth/weak-password' || code === 'auth/password-does-not-meet-requirements') {
    return { translationKey: 'auth.errors.weak_password' };
  }

  if (code === 'auth/too-many-requests') {
    return { translationKey: 'auth.errors.too_many_requests' };
  }

  if (
    code === 'auth/missing-recaptcha-token' ||
    code === 'auth/invalid-recaptcha-token' ||
    code === 'auth/invalid-recaptcha-action' ||
    code === 'auth/missing-recaptcha-version' ||
    code === 'auth/invalid-recaptcha-version' ||
    code === 'auth/recaptcha-not-enabled' ||
    code.includes('recaptcha') ||
    code.includes('app-check') ||
    message.toLowerCase().includes('recaptcha') ||
    message.toLowerCase().includes('app check')
  ) {
    return { translationKey: 'auth.errors.recaptcha_blocked' };
  }

  if (code === 'auth/user-disabled') {
    return { translationKey: 'auth.errors.user_disabled' };
  }

  if (code === 'auth/operation-not-allowed') {
    return { translationKey: 'auth.errors.operation_not_allowed' };
  }

  if (code === 'auth/network-request-failed') {
    return { translationKey: 'auth.errors.network' };
  }

  return { translationKey: 'auth.errors.generic' };
}
