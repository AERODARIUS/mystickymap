import { initializeApp } from 'firebase/app';
import {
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
import { initializeAppCheck, ReCaptchaEnterpriseProvider, getToken as getAppCheckToken, type AppCheck } from 'firebase/app-check';
import { initializeFirestore, doc, getDocFromServer, Timestamp, serverTimestamp } from 'firebase/firestore';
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
export const app = initializeApp(firebaseConfig);
export const performanceMonitoring = initPerformanceMonitoring(app);

// Initialize Analytics safely
let analyticsInstance: Analytics | null = null;
const analyticsPromise: Promise<Analytics | null> = isSupported()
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
}, firebaseConfig.firestoreDatabaseId);

export const auth = getAuth(app);

// Initialize Firebase App Check (reCAPTCHA Enterprise / Fraud Defense)
const envPublicSiteKey =
  typeof process !== 'undefined' ? process.env?.RECAPTCHA_ENTERPRISE_SITE_KEY : undefined;
const recaptchaSiteKey = String(
  metaEnv?.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY ||
    metaEnv?.VITE_APP_CHECK_SITE_KEY ||
    envPublicSiteKey ||
    firebaseConfig.recaptchaSiteKey ||
    DEFAULT_RECAPTCHA_ENTERPRISE_SITE_KEY
).trim();

if (!isTestRuntime && typeof window !== 'undefined' && metaEnv?.DEV && metaEnv?.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN) {
  (window as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string | boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN =
    metaEnv.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN === 'true'
      ? true
      : String(metaEnv.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN);
}

let appCheckInstance: AppCheck | null = null;
export let appCheck: AppCheck | null = null;
export const isAppCheckConfigured = !isTestRuntime && typeof window !== 'undefined' && Boolean(recaptchaSiteKey);

if (isAppCheckConfigured) {
  try {
    appCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
    appCheck = appCheckInstance;
  } catch (error) {
    console.warn('Firebase App Check initialization skipped:', error);
  }
}

const initialAppCheckTokenPromise: Promise<{ token: string }> | null = appCheckInstance
  ? getAppCheckToken(appCheckInstance, false)
      .then((result) => ({ token: result.token || '' }))
      .catch((error) => {
        console.warn('Failed to pre-warm Firebase App Check token:', error);
        return { token: '' };
      })
  : null;

let hasUsedInitialAppCheckWarmup = false;

export async function fetchAppCheckTokenResult(): Promise<{ token: string }> {
  const activeAppCheck = appCheckInstance;
  if (!activeAppCheck) {
    return { token: '' };
  }
  if (initialAppCheckTokenPromise && !hasUsedInitialAppCheckWarmup) {
    hasUsedInitialAppCheckWarmup = true;
    const warmed = await initialAppCheckTokenPromise;
    if (warmed.token) {
      return warmed;
    }
  }
  try {
    const result = await getAppCheckToken(activeAppCheck, false);
    return { token: result.token || '' };
  } catch (error) {
    console.warn('Failed to fetch Firebase App Check token:', error);
    return { token: '' };
  }
}

let remoteConfigInstance: RemoteConfig | null = null;
try {
  remoteConfigInstance = getRemoteConfig(app);
  remoteConfigInstance.settings.minimumFetchIntervalMillis = 3600000; // 1 hour by default
  if (process.env.NODE_ENV !== 'production') {
    remoteConfigInstance.settings.minimumFetchIntervalMillis = 0; // Fresh config on every reload in dev
  }
} catch (error) {
  console.warn('Firebase Remote Config / Installations not available in this environment:', error);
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
  
  // Log the firestore error to the centralized backend
  logger.error(`Firestore ${operationType} failed at ${path}`, error, { 
    firestoreContext: errInfo 
  });

  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    // Attempt to verify connection without alarming logs for transient network issues
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    // Only log warning if it's clearly a configuration issue, not just a temporary "offline" state
    if (error instanceof Error) {
      const isPermissionError = error.message.includes('permission-denied') || 
                               error.message.includes('Missing or insufficient permissions');
      
      if (isPermissionError) {
        console.warn("Firestore access denied. Please check your security rules at /firestore.rules or verify you are authenticated if required.");
      } else if (!error.message.includes('the client is offline')) {
        console.error("Firestore connection error:", error.message);
      }
    }
  }
}
testConnection();

// Removed extra Timestamp export as it is now in the main export block
