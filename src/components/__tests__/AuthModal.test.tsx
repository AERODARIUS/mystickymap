import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { AuthModal } from '../AuthModal';

const {
  mockSignInWithPopup,
  mockSignOut,
  mockLogAnalyticsEvent,
  mockSignInWithEmailAndPassword,
  mockCreateUserWithEmailAndPassword,
  mockSendEmailVerification,
  mockSendPasswordResetEmail,
  mockUpdateProfile,
  mockReload,
  mockCheckPasswordCompliance,
  mockAuthState,
} = vi.hoisted(() => ({
  mockSignInWithPopup: vi.fn(),
  mockSignOut: vi.fn(),
  mockLogAnalyticsEvent: vi.fn(),
  mockSignInWithEmailAndPassword: vi.fn(),
  mockCreateUserWithEmailAndPassword: vi.fn(),
  mockSendEmailVerification: vi.fn(),
  mockSendPasswordResetEmail: vi.fn(),
  mockUpdateProfile: vi.fn(),
  mockReload: vi.fn(),
  mockCheckPasswordCompliance: vi.fn(),
  mockAuthState: {
    currentUser: null as Partial<User> | null,
    config: {} as Record<string, unknown>,
  },
}));

vi.mock('../../firebase', () => ({
  auth: {
    get currentUser() {
      return mockAuthState.currentUser;
    },
    config: mockAuthState.config,
    signOut: () => mockSignOut(),
  },
  googleProvider: { _provider: 'google' },
  signInWithPopup: (...args: unknown[]) => mockSignInWithPopup(...args),
  logAnalyticsEvent: (...args: unknown[]) => mockLogAnalyticsEvent(...args),
}));

vi.mock('firebase/auth', async () => {
  const actual = await vi.importActual<typeof import('firebase/auth')>('firebase/auth');
  return {
    ...actual,
    signInWithEmailAndPassword: (...args: unknown[]) => mockSignInWithEmailAndPassword(...args),
    createUserWithEmailAndPassword: (...args: unknown[]) => mockCreateUserWithEmailAndPassword(...args),
    sendEmailVerification: (...args: unknown[]) => mockSendEmailVerification(...args),
    sendPasswordResetEmail: (...args: unknown[]) => mockSendPasswordResetEmail(...args),
    updateProfile: (...args: unknown[]) => mockUpdateProfile(...args),
    reload: (...args: unknown[]) => mockReload(...args),
  };
});

vi.mock('../../lib/authCompliance', async () => {
  const actual = await vi.importActual<typeof import('../../lib/authCompliance')>(
    '../../lib/authCompliance'
  );
  return {
    ...actual,
    checkPasswordCompliance: (...args: unknown[]) => mockCheckPasswordCompliance(...args),
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, paramsOrFallback?: string | Record<string, unknown>) => {
      if (typeof paramsOrFallback === 'object' && paramsOrFallback !== null) {
        return `${key}:${JSON.stringify(paramsOrFallback)}`;
      }
      return key;
    },
    i18n: { language: 'en' },
  }),
}));

describe('AuthModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.currentUser = null;
    mockCheckPasswordCompliance.mockResolvedValue({
      isValid: true,
      meetsMinPasswordLength: true,
      minLength: 8,
      requiresLowercase: true,
      containsLowercaseLetter: true,
      requiresUppercase: true,
      containsUppercaseLetter: true,
      requiresNumeric: true,
      containsNumericCharacter: true,
      requiresNonAlphanumeric: false,
      containsNonAlphanumericCharacter: false,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('signs in with Google and closes modal', async () => {
    mockSignInWithPopup.mockResolvedValueOnce({ user: { uid: 'g-1', emailVerified: true } });
    const onClose = vi.fn();

    render(<AuthModal isOpen user={null} onClose={onClose} />);

    fireEvent.click(screen.getByTestId('auth-google-button'));

    await waitFor(() => {
      expect(mockSignInWithPopup).toHaveBeenCalledTimes(1);
      expect(mockLogAnalyticsEvent).toHaveBeenCalledWith('login', { method: 'google' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('signs in with email and closes when verified, or transitions to verify-email when unverified', async () => {
    const onClose = vi.fn();
    mockSignInWithEmailAndPassword.mockResolvedValueOnce({
      user: { uid: 'u-1', email: 'unverified@example.com', emailVerified: false },
    });

    render(<AuthModal isOpen user={null} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText('auth.email_label'), {
      target: { value: '  Unverified@Example.com ' },
    });
    fireEvent.change(screen.getByLabelText('auth.password_label'), {
      target: { value: 'StrongPass123' },
    });
    fireEvent.click(screen.getByTestId('auth-signin-submit'));

    await waitFor(() => {
      expect(mockSignInWithEmailAndPassword).toHaveBeenCalledWith(
        expect.anything(),
        'unverified@example.com',
        'StrongPass123'
      );
      expect(screen.getByTestId('auth-verify-panel')).toBeInTheDocument();
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('creates an email account, updates profile, sends verification email, and prompts verification', async () => {
    const newUser = {
      uid: 'u-new',
      email: 'alice@example.com',
      emailVerified: false,
      getIdToken: vi.fn(),
    };
    mockCreateUserWithEmailAndPassword.mockResolvedValueOnce({ user: newUser });
    mockUpdateProfile.mockResolvedValueOnce(undefined);
    mockSendEmailVerification.mockResolvedValueOnce(undefined);

    const onUserProfileRefresh = vi.fn();
    render(
      <AuthModal
        isOpen
        initialMode="signup"
        user={null}
        onClose={vi.fn()}
        onUserProfileRefresh={onUserProfileRefresh}
      />
    );

    fireEvent.change(screen.getByLabelText('auth.display_name_label'), {
      target: { value: '  Alice  ' },
    });
    fireEvent.change(screen.getByLabelText('auth.email_label'), {
      target: { value: 'alice@example.com' },
    });
    fireEvent.change(screen.getByLabelText('auth.password_label'), {
      target: { value: 'ValidPass123' },
    });
    fireEvent.change(screen.getByLabelText('auth.confirm_password_label'), {
      target: { value: 'ValidPass123' },
    });

    fireEvent.click(screen.getByTestId('auth-signup-submit'));

    await waitFor(() => {
      expect(mockCreateUserWithEmailAndPassword).toHaveBeenCalledWith(
        expect.anything(),
        'alice@example.com',
        'ValidPass123'
      );
      expect(mockUpdateProfile).toHaveBeenCalledWith(newUser, { displayName: 'Alice' });
      expect(mockSendEmailVerification).toHaveBeenCalledWith(newUser);
      expect(onUserProfileRefresh).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('auth-verify-panel')).toBeInTheDocument();
    });
  });

  it('shows neutral confirmation message on password reset to prevent email enumeration', async () => {
    mockSendPasswordResetEmail.mockRejectedValueOnce({ code: 'auth/user-not-found' });

    render(<AuthModal isOpen initialMode="reset" user={null} onClose={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('auth.email_label'), {
      target: { value: 'nobody@example.com' },
    });
    fireEvent.click(screen.getByTestId('auth-reset-submit'));

    await waitFor(() => {
      expect(mockSendPasswordResetEmail).toHaveBeenCalledWith(
        expect.anything(),
        'nobody@example.com'
      );
      expect(screen.getByTestId('auth-info-message')).toHaveTextContent('auth.reset_sent');
    });
  });

  it('reloads user and refreshes ID token when checking verification, closing once verified', async () => {
    const activeUser = {
      uid: 'u-verify',
      email: 'verify@example.com',
      emailVerified: false,
      getIdToken: vi.fn().mockResolvedValue('fresh-token'),
    } as unknown as User;
    mockAuthState.currentUser = activeUser;

    mockReload.mockImplementationOnce(async (u: { emailVerified: boolean }) => {
      u.emailVerified = true;
    });

    const onClose = vi.fn();
    const onUserProfileRefresh = vi.fn();

    render(
      <AuthModal
        isOpen
        initialMode="verify-email"
        user={activeUser}
        onClose={onClose}
        onUserProfileRefresh={onUserProfileRefresh}
      />
    );

    fireEvent.click(screen.getByTestId('auth-verify-check-button'));

    await waitFor(() => {
      expect(mockReload).toHaveBeenCalledWith(activeUser);
      expect(activeUser.getIdToken).toHaveBeenCalledWith(true);
      expect(onUserProfileRefresh).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
