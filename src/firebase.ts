import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  validatePassword,
  onAuthStateChanged,
  reload,
} from 'firebase/auth';
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  ReCaptchaV3Provider,
  getToken as getAppCheckToken,
  type AppCheck,
} from 'firebase/app-check';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';
import { shouldUseFirebaseEmulators } from './lib/firebaseTarget';
import { emulators } from '../firebase.emulators.json';
import { doc, getDocFromServer, connectFirestoreEmulator, initializeFirestore, Timestamp, serverTimestamp } from 'firebase/firestore';
import { getRemoteConfig, fetchAndActivate, ensureInitialized, getValue, RemoteConfig } from 'firebase/remote-config';
import { getAnalytics, logEvent as firebaseLogEvent, isSupported, Analytics } from 'firebase/analytics';
import firebaseConfig from '../firebase-applet-config.json';
import { initPerformanceMonitoring } from './services/performance';
import { DEFAULT_RECAPTCHA_ENTERPRISE_SITE_KEY } from './lib/fraudDefense';

const metaEnv = (import.meta as unknown as { env?: { DEV?: boolean; VITEST?: unknown; [key: string]: unknown } })?.env;
const isTestRuntime =
  Boolean(metaEnv?.VITEST) ||
  (typeof process !== 'undefined' && Boolean(process.env?.VITEST)) ||
  (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || ''));

// Initialize Firebase SDK
const local = !isTestRuntime && shouldUseFirebaseEmulators(
  Boolean(metaEnv?.DEV),
  typeof window === 'undefined' ? '' : window.location.hostname,
  metaEnv?.VITE_USE_PRODUCTION_FIREBASE
);
export const app = initializeApp(local ? {
  apiKey: 'demo-spotheon',
  authDomain: 'demo-spotheon.firebaseapp.com',
  projectId: 'demo-spotheon',
  appId: '1:123456789:web:abcdef',
} : firebaseConfig);
export const performanceMonitoring = local ? null : initPerformanceMonitoring(app);

// Initialize Analytics safely
let analyticsInstance: Analytics | null = null;
const analyticsPromise: Promise<Analytics | null> = local ? Promise.resolve(null) : isSupported()
  .then((supported) => {
    if (supported) {
      analyticsInstance = getAnalytics(app);
      return analyticsInstance;
    }
    return null;
  })
  .catch((err) => {
    console.warn('Firebase Analytics disabled/unsupported:', err);
    return null;
  });

export async function logAnalyticsEvent(eventName: string, eventParams?: Record<string, unknown>) {
  if (local) return;
  try {
    // 1. Direct dispatch to Google tag (gtag.js)
    if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
      window.gtag('event', eventName, eventParams);
    }

    // 2. Dispatch to Firebase Analytics instance
    const analytics = analyticsInstance || (await analyticsPromise);
    if (analytics) {
      firebaseLogEvent(analytics, eventName, eventParams);
      console.debug(`[Google Analytics] Logged event: ${eventName}`, eventParams);
    } else {
      console.debug(`[Google Analytics gtag] Logged event: ${eventName}`, eventParams);
    }
  } catch (err) {
    console.warn('Failed to log analytics event:', err);
  }
}

// Initialize Firestore with experimental long polling for better compatibility in AI Studio preview
export const db = initializeFirestore(app, {
  experimentalForceLongPolling: true,
}, local ? '(default)' : firebaseConfig.firestoreDatabaseId);

if (!isTestRuntime && typeof window !== 'undefined') {
  const dispose = installQuotaProbe(() => getDocFromServer(doc(db, 'test', 'connection')));
  import.meta.hot?.dispose(dispose);
}

export const importTarget = {
  origin: local ? 'http://' + emulators.firestore.host + ':' + emulators.firestore.port : 'https://firestore.googleapis.com',
  database: 'projects/' + app.options.projectId + '/databases/' + (local ? '(default)' : firebaseConfig.firestoreDatabaseId),
};
export const auth = getAuth(app);
if (local) {
  const { auth: authHost, firestore, functions } = emulators;
  connectAuthEmulator(auth, `http://${authHost.host}:${authHost.port}`);
  connectFirestoreEmulator(db, firestore.host, firestore.port);
  connectFunctionsEmulator(getFunctions(app), functions.host, functions.port);
}

// Initialize Firebase App Check (reCAPTCHA Enterprise / v3)
const envPublicSiteKey =
  typeof process !== 'undefined' ? process.env?.RECAPTCHA_ENTERPRISE_SITE_KEY : undefined;
const recaptchaSiteKey = String(
  metaEnv?.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY ||
    metaEnv?.VITE_APP_CHECK_SITE_KEY ||
    envPublicSiteKey ||
    firebaseConfig.recaptchaSiteKey ||
    DEFAULT_RECAPTCHA_ENTERPRISE_SITE_KEY
).trim();

const envAppCheckProvider =
  typeof process !== 'undefined' ? process.env?.APP_CHECK_PROVIDER : undefined;
const appCheckProviderType = String(
  metaEnv?.VITE_APP_CHECK_PROVIDER ||
    envAppCheckProvider ||
    (firebaseConfig as { appCheckProvider?: string }).appCheckProvider ||
    'enterprise'
)
  .trim()
  .toLowerCase();

if (!local && !isTestRuntime && typeof window !== 'undefined' && metaEnv?.DEV && metaEnv?.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN) {
  (window as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string | boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN =
    metaEnv.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN === 'true'
      ? true
      : String(metaEnv.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN);
}

let appCheckInstance: AppCheck | null = null;
export let appCheck: AppCheck | null = null;
export const isAppCheckConfigured = !local && !isTestRuntime && typeof window !== 'undefined' && Boolean(recaptchaSiteKey);

export interface AppCheckDiagnosticError {
  code?: string;
  message: string;
}

let lastAppCheckError: AppCheckDiagnosticError | null = null;

export function getLastAppCheckError(): AppCheckDiagnosticError | null {
  return lastAppCheckError;
}

function recordAppCheckError(error: unknown) {
  if (error && typeof error === 'object') {
    const err = error as { code?: unknown; message?: unknown };
    lastAppCheckError = {
      code: typeof err.code === 'string' ? err.code : undefined,
      message: typeof err.message === 'string' ? err.message : String(error),
    };
  } else {
    lastAppCheckError = {
      message: String(error ?? 'Unknown App Check error'),
    };
  }
}

if (isAppCheckConfigured) {
  try {
    const provider =
      appCheckProviderType === 'v3'
        ? new ReCaptchaV3Provider(recaptchaSiteKey)
        : new ReCaptchaEnterpriseProvider(recaptchaSiteKey);
    appCheckInstance = initializeAppCheck(app, {
      provider,
      isTokenAutoRefreshEnabled: true,
    });
    appCheck = appCheckInstance;
  } catch (error) {
    recordAppCheckError(error);
    console.warn('Firebase App Check initialization skipped:', error);
  }
}

let inFlightAppCheckTokenPromise: Promise<{ token: string }> | null = null;

async function requestFreshAppCheckToken(activeAppCheck: AppCheck): Promise<{ token: string }> {
  try {
    const result = await getAppCheckToken(activeAppCheck, false);
    if (result.token) {
      lastAppCheckError = null;
      return { token: result.token };
    }
    throw new Error('Firebase App Check returned an empty token.');
  } catch (error) {
    const code = (error as { code?: string })?.code || '';
    // Retry once after a brief delay if reCAPTCHA Enterprise script was still initializing on cold boot
    if (
      typeof window !== 'undefined' &&
      (code === 'appCheck/recaptcha-error' || code === 'appCheck/initial-throttle')
    ) {
      await new Promise((resolve) => window.setTimeout(resolve, 350));
      const retryResult = await getAppCheckToken(activeAppCheck, false);
      if (retryResult.token) {
        lastAppCheckError = null;
        return { token: retryResult.token };
      }
    }
    throw error;
  }
}

function getDeduplicatedAppCheckTokenPromise(): Promise<{ token: string }> | null {
  const activeAppCheck = appCheckInstance;
  if (!activeAppCheck) {
    return null;
  }
  if (!inFlightAppCheckTokenPromise) {
    inFlightAppCheckTokenPromise = requestFreshAppCheckToken(activeAppCheck).finally(() => {
      inFlightAppCheckTokenPromise = null;
    });
  }
  return inFlightAppCheckTokenPromise;
}

if (appCheckInstance) {
  // Pre-warm silently so the first Maps/Firestore request has a cached token ready
  void getDeduplicatedAppCheckTokenPromise()?.catch((error) => {
    recordAppCheckError(error);
    console.warn('Failed to pre-warm Firebase App Check token:', error);
  });
}

export async function fetchAppCheckTokenResult(): Promise<{ token: string }> {
  const pending = getDeduplicatedAppCheckTokenPromise();
  if (!pending) {
    return { token: '' };
  }
  try {
    return await pending;
  } catch (error) {
    recordAppCheckError(error);
    console.warn('Failed to fetch Firebase App Check token:', error);
    return { token: '' };
  }
}

export async function fetchMapsAppCheckToken(): Promise<{ token: string }> {
  const pending = getDeduplicatedAppCheckTokenPromise();
  if (!pending) {
    throw new Error('Firebase App Check is not initialized.');
  }
  try {
    return await pending;
  } catch (error) {
    recordAppCheckError(error);
    throw error;
  }
}

let remoteConfigInstance: RemoteConfig | null = null;
if (!local) {
  try {
    remoteConfigInstance = getRemoteConfig(app);
    remoteConfigInstance.settings.minimumFetchIntervalMillis = metaEnv?.DEV ? 0 : 3_600_000;
  } catch (error) {
    console.warn('Firebase Remote Config / Installations not available in this environment:', error);
  }
}

export const remoteConfig = remoteConfigInstance;
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export {
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  validatePassword,
  onAuthStateChanged,
  reload,
  fetchAndActivate,
  ensureInitialized,
  getValue,
  Timestamp,
  serverTimestamp,
};

import { logger } from './services/logger';
import {
  isQuotaExhaustedError,
  installQuotaProbe,
  notifyFirestoreQuotaExhausted,
} from './lib/firestoreResilience';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  }

  if (isQuotaExhaustedError(error)) {
    notifyFirestoreQuotaExhausted();
    logger.notifyFirestoreQuotaExhausted();
  }

  // Log the firestore error locally (and remotely only when circuit allows)
  logger.error(`Firestore ${operationType} failed at ${path}`, error, { 
    firestoreContext: errInfo 
  });

  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
