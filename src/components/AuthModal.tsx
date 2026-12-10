import React, { useEffect, useId, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  createUserWithEmailAndPassword,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth, googleProvider, logAnalyticsEvent, signInWithPopup } from '../firebase';
import {
  buildFallbackPasswordStatus,
  checkPasswordCompliance,
  isValidEmailAddress,
  mapAuthError,
  normalizeEmail,
  sanitizeDisplayName,
  type PasswordComplianceStatus,
} from '../lib/authCompliance';
import { verifyProtectedAction } from '../lib/fraudDefense';

export type AuthModalMode = 'signin' | 'signup' | 'reset' | 'verify-email';

interface AuthModalProps {
  isOpen: boolean;
  initialMode?: AuthModalMode;
  user: User | null;
  onClose: () => void;
  onUserProfileRefresh?: () => void;
}

const RESEND_COOLDOWN_SECONDS = 60;

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  initialMode = 'signin',
  user,
  onClose,
  onUserProfileRefresh,
}) => {
  if (!isOpen) return null;
  return (
    <AuthModalContent
      key={initialMode}
      initialMode={initialMode}
      user={user}
      onClose={onClose}
      onUserProfileRefresh={onUserProfileRefresh}
    />
  );
};

const AuthModalContent: React.FC<Omit<AuthModalProps, 'isOpen'>> = ({
  initialMode = 'signin',
  user,
  onClose,
  onUserProfileRefresh,
}) => {
  const { t } = useTranslation();
  const titleId = useId();

  const [mode, setMode] = useState<AuthModalMode>(initialMode);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState(() =>
    initialMode === 'verify-email' ? user?.email || auth.currentUser?.email || '' : ''
  );
  const [passwordStatus, setPasswordStatus] = useState<PasswordComplianceStatus>(() =>
    buildFallbackPasswordStatus('')
  );

  const emailInputRef = useRef<HTMLInputElement>(null);

  // Evaluate password policy dynamically via Firebase Auth validatePassword
  useEffect(() => {
    if (mode !== 'signup') return;
    let cancelled = false;
    checkPasswordCompliance(auth, password).then((status) => {
      if (!cancelled) {
        setPasswordStatus(status);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mode, password]);

  // Resend verification cooldown timer
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  // Close on Escape
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSubmitting, onClose]);

  const switchMode = (nextMode: AuthModalMode) => {
    setMode(nextMode);
    setErrorMsg(null);
    setInfoMsg(null);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
  };

  const applyMappedError = (error: unknown) => {
    const mapped = mapAuthError(error);
    if (mapped.silent) return;
    if (mapped.isDomainBlocked && typeof window !== 'undefined') {
      setErrorMsg(t(mapped.translationKey, { domain: window.location.origin }));
    } else {
      setErrorMsg(t(mapped.translationKey));
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setIsSubmitting(true);
    try {
      await verifyProtectedAction('LOGIN');
      await signInWithPopup(auth, googleProvider);
      logAnalyticsEvent('login', { method: 'google' });
      onClose();
    } catch (error) {
      applyMappedError(error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEmailSignIn = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const normalizedEmail = normalizeEmail(email);
    if (!isValidEmailAddress(normalizedEmail)) {
      setErrorMsg(t('auth.validation_invalid_email'));
      return;
    }
    if (!password) {
      setErrorMsg(t('auth.validation_password_required'));
      return;
    }

    setIsSubmitting(true);
    try {
      await verifyProtectedAction('LOGIN');
      const credential = await signInWithEmailAndPassword(auth, normalizedEmail, password);
      logAnalyticsEvent('login', { method: 'password' });
      if (credential.user.emailVerified === false) {
        setPendingVerificationEmail(credential.user.email || normalizedEmail);
        setPassword('');
        setMode('verify-email');
      } else {
        onClose();
      }
    } catch (error) {
      applyMappedError(error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEmailSignUp = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const normalizedEmail = normalizeEmail(email);
    if (!isValidEmailAddress(normalizedEmail)) {
      setErrorMsg(t('auth.validation_invalid_email'));
      return;
    }

    const latestPolicy = await checkPasswordCompliance(auth, password);
    setPasswordStatus(latestPolicy);
    if (!latestPolicy.isValid) {
      setErrorMsg(t('auth.validation_password_policy'));
      return;
    }

    if (password !== confirmPassword) {
      setErrorMsg(t('auth.validation_password_mismatch'));
      return;
    }

    setIsSubmitting(true);
    try {
      await verifyProtectedAction('SIGNUP');
      const credential = await createUserWithEmailAndPassword(auth, normalizedEmail, password);
      const cleanName = sanitizeDisplayName(displayName);
      if (cleanName) {
        await updateProfile(credential.user, { displayName: cleanName });
      }
      await sendEmailVerification(credential.user);
      logAnalyticsEvent('sign_up', { method: 'password' });
      onUserProfileRefresh?.();
      setPendingVerificationEmail(credential.user.email || normalizedEmail);
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setPassword('');
      setConfirmPassword('');
      setMode('verify-email');
    } catch (error) {
      applyMappedError(error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePasswordReset = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const normalizedEmail = normalizeEmail(email);
    if (!isValidEmailAddress(normalizedEmail)) {
      setErrorMsg(t('auth.validation_invalid_email'));
      return;
    }

    setIsSubmitting(true);
    try {
      await verifyProtectedAction('PASSWORD_RESET');
      await sendPasswordResetEmail(auth, normalizedEmail);
      // Neutral notice regardless of account existence (Email Enumeration Protection compliant)
      setInfoMsg(t('auth.reset_sent'));
    } catch (error) {
      const errCode = (error as { code?: string })?.code;
      if (errCode === 'auth/user-not-found') {
        setInfoMsg(t('auth.reset_sent'));
      } else {
        applyMappedError(error);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const activeUser = auth.currentUser ?? user;
  const verificationEmail =
    pendingVerificationEmail || activeUser?.email || normalizeEmail(email);

  const handleCheckVerification = async () => {
    if (!activeUser) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setIsSubmitting(true);
    try {
      await reload(activeUser);
      await activeUser.getIdToken(true);
      onUserProfileRefresh?.();
      if (activeUser.emailVerified) {
        logAnalyticsEvent('email_verified');
        onClose();
      } else {
        setErrorMsg(t('auth.verify_still_pending'));
      }
    } catch (error) {
      applyMappedError(error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    if (!activeUser || resendCooldown > 0) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setIsSubmitting(true);
    try {
      await verifyProtectedAction('VERIFY_EMAIL');
      await sendEmailVerification(activeUser);
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setInfoMsg(t('auth.verify_resent_notice'));
    } catch (error) {
      applyMappedError(error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSignOutFromVerification = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setIsSubmitting(true);
    try {
      await auth.signOut();
      setPendingVerificationEmail('');
      switchMode('signin');
    } catch (error) {
      applyMappedError(error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const headerTitle =
    mode === 'signup'
      ? t('auth.title_signup')
      : mode === 'reset'
      ? t('auth.title_reset')
      : mode === 'verify-email'
      ? t('auth.title_verify')
      : t('auth.title_signin');

  const passwordRules = [
    {
      key: 'minLength',
      met: passwordStatus.meetsMinPasswordLength,
      label: t('auth.policy_min_length', { count: passwordStatus.minLength }),
      visible: true,
    },
    {
      key: 'lowercase',
      met: passwordStatus.containsLowercaseLetter,
      label: t('auth.policy_lowercase'),
      visible: passwordStatus.requiresLowercase,
    },
    {
      key: 'uppercase',
      met: passwordStatus.containsUppercaseLetter,
      label: t('auth.policy_uppercase'),
      visible: passwordStatus.requiresUppercase,
    },
    {
      key: 'numeric',
      met: passwordStatus.containsNumericCharacter,
      label: t('auth.policy_numeric'),
      visible: passwordStatus.requiresNumeric,
    },
    {
      key: 'special',
      met: passwordStatus.containsNonAlphanumericCharacter,
      label: t('auth.policy_special'),
      visible: passwordStatus.requiresNonAlphanumeric,
    },
  ].filter((rule) => rule.visible);

  return (
    <div
      className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#081e2b]/65 backdrop-blur-sm"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="auth-modal"
        className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-stone-200 overflow-hidden max-h-[92dvh] flex flex-col"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-[#081e2b] text-white shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#00a88f]/20 border border-[#00a88f]/40 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4 text-[#00a88f]" aria-hidden="true" />
            </div>
            <h2 id={titleId} className="font-bold text-base truncate">
              {headerTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label={t('auth.close')}
            data-testid="auth-modal-close"
            className="min-w-[40px] min-h-[40px] rounded-full hover:bg-white/10 flex items-center justify-center text-stone-300 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto overscroll-contain scrollbar-thin">
          {(mode === 'signin' || mode === 'signup') && (
            <>
              {/* Provider: Google */}
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={isSubmitting}
                data-testid="auth-google-button"
                className="w-full py-2.5 px-4 rounded-2xl border border-stone-200 bg-white hover:bg-stone-50 active:scale-[0.99] transition-all flex items-center justify-center gap-3 text-sm font-bold text-[#081e2b] shadow-sm disabled:opacity-50"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
                <span>{t('auth.continue_google')}</span>
              </button>

              <div className="relative flex items-center justify-center">
                <div className="border-t border-stone-200 w-full" />
                <span className="px-3 bg-white text-[11px] font-bold uppercase tracking-wider text-stone-400 whitespace-nowrap">
                  {t('auth.or_email')}
                </span>
                <div className="border-t border-stone-200 w-full" />
              </div>

              {/* Mode Switcher */}
              <div
                className="grid grid-cols-2 p-1 rounded-2xl bg-stone-100 border border-stone-200/80"
                role="tablist"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signin'}
                  data-testid="auth-tab-signin"
                  onClick={() => switchMode('signin')}
                  className={`py-2 rounded-xl text-xs font-bold transition-all ${
                    mode === 'signin'
                      ? 'bg-white text-[#081e2b] shadow-sm'
                      : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  {t('auth.tab_signin')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signup'}
                  data-testid="auth-tab-signup"
                  onClick={() => switchMode('signup')}
                  className={`py-2 rounded-xl text-xs font-bold transition-all ${
                    mode === 'signup'
                      ? 'bg-white text-[#081e2b] shadow-sm'
                      : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  {t('auth.tab_signup')}
                </button>
              </div>
            </>
          )}

          {/* Feedback messages */}
          {errorMsg && (
            <div
              role="alert"
              data-testid="auth-error-message"
              className="p-3 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold"
            >
              {errorMsg}
            </div>
          )}
          {infoMsg && (
            <div
              role="status"
              data-testid="auth-info-message"
              className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold"
            >
              {infoMsg}
            </div>
          )}

          {/* Sign-In Form */}
          {mode === 'signin' && (
            <form onSubmit={handleEmailSignIn} className="space-y-4" noValidate>
              <div>
                <label htmlFor="auth-signin-email" className="block text-xs font-bold text-stone-700 mb-1.5">
                  {t('auth.email_label')}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={emailInputRef}
                    id="auth-signin-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t('auth.email_placeholder')}
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-2xl border border-stone-200 bg-stone-50 focus:bg-white focus:border-[#0d9488] focus:ring-2 focus:ring-[#0d9488]/20 outline-none text-sm text-stone-900"
                    required
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="auth-signin-password" className="text-xs font-bold text-stone-700">
                    {t('auth.password_label')}
                  </label>
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    data-testid="auth-forgot-password-button"
                    className="text-xs font-bold text-[#0d9488] hover:underline"
                  >
                    {t('auth.forgot_password')}
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-signin-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('auth.password_placeholder')}
                    className="w-full pl-10 pr-10 py-2.5 rounded-2xl border border-stone-200 bg-stone-50 focus:bg-white focus:border-[#0d9488] focus:ring-2 focus:ring-[#0d9488]/20 outline-none text-sm text-stone-900"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? t('auth.hide_password') : t('auth.show_password')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-stone-400 hover:text-stone-700"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                data-testid="auth-signin-submit"
                className="w-full py-3 rounded-2xl bg-[#081e2b] hover:bg-[#0e2a38] text-white font-bold text-sm transition-all shadow-md border border-[#0d9488]/40 disabled:opacity-50"
              >
                {isSubmitting ? t('auth.submitting') : t('auth.submit_signin')}
              </button>
            </form>
          )}

          {/* Sign-Up Form */}
          {mode === 'signup' && (
            <form onSubmit={handleEmailSignUp} className="space-y-3.5" noValidate>
              <div>
                <label htmlFor="auth-signup-name" className="block text-xs font-bold text-stone-700 mb-1">
                  {t('auth.display_name_label')}
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-signup-name"
                    type="text"
                    autoComplete="name"
                    maxLength={100}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={t('auth.display_name_placeholder')}
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-2xl border border-stone-200 bg-stone-50 focus:bg-white focus:border-[#0d9488] focus:ring-2 focus:ring-[#0d9488]/20 outline-none text-sm text-stone-900"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="auth-signup-email" className="block text-xs font-bold text-stone-700 mb-1">
                  {t('auth.email_label')}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-signup-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t('auth.email_placeholder')}
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-2xl border border-stone-200 bg-stone-50 focus:bg-white focus:border-[#0d9488] focus:ring-2 focus:ring-[#0d9488]/20 outline-none text-sm text-stone-900"
                    required
                  />
                </div>
              </div>

              <div>
                <label htmlFor="auth-signup-password" className="block text-xs font-bold text-stone-700 mb-1">
                  {t('auth.password_label')}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-signup-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('auth.password_placeholder')}
                    className="w-full pl-10 pr-10 py-2.5 rounded-2xl border border-stone-200 bg-stone-50 focus:bg-white focus:border-[#0d9488] focus:ring-2 focus:ring-[#0d9488]/20 outline-none text-sm text-stone-900"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? t('auth.hide_password') : t('auth.show_password')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-stone-400 hover:text-stone-700"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {/* Live Password Policy Checklist */}
                <div
                  data-testid="password-policy-checklist"
                  className="mt-2 p-2.5 rounded-xl bg-stone-50 border border-stone-200/80 space-y-1"
                >
                  <p className="text-[11px] font-bold text-stone-600">
                    {t('auth.password_policy_title')}
                  </p>
                  <ul className="space-y-1">
                    {passwordRules.map((rule) => (
                      <li
                        key={rule.key}
                        className={`flex items-center gap-1.5 text-[11px] font-medium ${
                          rule.met ? 'text-emerald-700' : 'text-stone-500'
                        }`}
                      >
                        <CheckCircle2
                          className={`w-3.5 h-3.5 shrink-0 ${
                            rule.met ? 'text-emerald-600' : 'text-stone-300'
                          }`}
                          aria-hidden="true"
                        />
                        <span>{rule.label}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div>
                <label htmlFor="auth-signup-confirm" className="block text-xs font-bold text-stone-700 mb-1">
                  {t('auth.confirm_password_label')}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-signup-confirm"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder={t('auth.confirm_password_placeholder')}
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-2xl border border-stone-200 bg-stone-50 focus:bg-white focus:border-[#0d9488] focus:ring-2 focus:ring-[#0d9488]/20 outline-none text-sm text-stone-900"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                data-testid="auth-signup-submit"
                className="w-full py-3 rounded-2xl bg-[#081e2b] hover:bg-[#0e2a38] text-white font-bold text-sm transition-all shadow-md border border-[#0d9488]/40 disabled:opacity-50"
              >
                {isSubmitting ? t('auth.submitting') : t('auth.submit_signup')}
              </button>
            </form>
          )}

          {/* Reset Password Form */}
          {mode === 'reset' && (
            <form onSubmit={handlePasswordReset} className="space-y-4" noValidate>
              <div className="flex items-start gap-3 p-3.5 rounded-2xl bg-stone-50 border border-stone-200 text-xs text-stone-600">
                <KeyRound className="w-4 h-4 text-[#0d9488] shrink-0 mt-0.5" aria-hidden="true" />
                <p>{t('auth.reset_desc')}</p>
              </div>

              <div>
                <label htmlFor="auth-reset-email" className="block text-xs font-bold text-stone-700 mb-1.5">
                  {t('auth.email_label')}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-reset-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t('auth.email_placeholder')}
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-2xl border border-stone-200 bg-stone-50 focus:bg-white focus:border-[#0d9488] focus:ring-2 focus:ring-[#0d9488]/20 outline-none text-sm text-stone-900"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                data-testid="auth-reset-submit"
                className="w-full py-3 rounded-2xl bg-[#081e2b] hover:bg-[#0e2a38] text-white font-bold text-sm transition-all shadow-md border border-[#0d9488]/40 disabled:opacity-50"
              >
                {isSubmitting ? t('auth.submitting') : t('auth.submit_reset')}
              </button>

              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="w-full py-2 text-xs font-bold text-stone-500 hover:text-[#081e2b]"
              >
                {t('auth.back_to_signin')}
              </button>
            </form>
          )}

          {/* Email Verification Prompt */}
          {mode === 'verify-email' && (
            <div className="space-y-4" data-testid="auth-verify-panel">
              <div className="p-4 rounded-2xl bg-teal-50 border border-teal-200 flex items-start gap-3">
                <MailCheck className="w-5 h-5 text-[#0d9488] shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-xs text-[#081e2b] font-medium leading-relaxed">
                  {t('auth.verify_desc', { email: verificationEmail })}
                </p>
              </div>

              <button
                type="button"
                onClick={handleCheckVerification}
                disabled={isSubmitting || !activeUser}
                data-testid="auth-verify-check-button"
                className="w-full py-3 rounded-2xl bg-[#081e2b] hover:bg-[#0e2a38] text-white font-bold text-sm transition-all shadow-md border border-[#0d9488]/40 flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 text-[#00a88f] ${isSubmitting ? 'animate-spin' : ''}`} />
                <span>{t('auth.verify_check_button')}</span>
              </button>

              <button
                type="button"
                onClick={handleResendVerification}
                disabled={isSubmitting || resendCooldown > 0 || !activeUser}
                data-testid="auth-verify-resend-button"
                className="w-full py-2.5 rounded-2xl border border-stone-200 bg-white hover:bg-stone-50 text-[#081e2b] font-bold text-xs transition-all disabled:opacity-50"
              >
                {resendCooldown > 0
                  ? t('auth.verify_resend_cooldown', { seconds: resendCooldown })
                  : t('auth.verify_resend_button')}
              </button>

              <button
                type="button"
                onClick={handleSignOutFromVerification}
                disabled={isSubmitting}
                data-testid="auth-verify-signout-button"
                className="w-full py-2 text-xs font-bold text-stone-500 hover:text-red-600 flex items-center justify-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t('auth.verify_signout')}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
