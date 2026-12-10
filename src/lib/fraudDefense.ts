import firebaseConfig from '../../firebase-applet-config.json';

export const DEFAULT_RECAPTCHA_ENTERPRISE_SITE_KEY =
  '6LdJoEMuAAAAACIu4BTN3Us4LqYUAvJM0jhxIFRn';

export type FraudDefenseAction =
  | 'LOGIN'
  | 'SIGNUP'
  | 'PASSWORD_RESET'
  | 'VERIFY_EMAIL'
  | 'CONTACT_FORM'
  | 'CREATE_NOTE'
  | 'CREATE_COMMENT'
  | 'REPORT_ABUSE';

interface GrecaptchaEnterprise {
  ready: (cb: () => void) => void;
  execute: (
    siteKeyOrWidgetId: string | number,
    options: { action: string }
  ) => Promise<string>;
  render?: (
    container: HTMLElement | string,
    parameters: {
      sitekey: string;
      size?: 'invisible' | 'normal' | 'compact';
    }
  ) => number;
}

interface GrecaptchaGlobal {
  enterprise?: GrecaptchaEnterprise;
}

const EXECUTE_TIMEOUT_MS = 3500;
const SCRIPT_LOAD_TIMEOUT_MS = 3000;
const widgetIdBySiteKey = new Map<string, number>();
let scriptLoadPromise: Promise<void> | null = null;
let loadedScriptSiteKey: string | null = null;

export function resetFraudDefenseStateForTests() {
  widgetIdBySiteKey.clear();
  scriptLoadPromise = null;
  loadedScriptSiteKey = null;
}

export function getFraudDefenseSiteKey(): string {
  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> })?.env;
  const envPublicKey =
    typeof process !== 'undefined' ? process.env?.RECAPTCHA_ENTERPRISE_SITE_KEY : undefined;
  const envKey =
    metaEnv?.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY ||
    metaEnv?.VITE_APP_CHECK_SITE_KEY ||
    envPublicKey;
  const configKey = (firebaseConfig as { recaptchaSiteKey?: string }).recaptchaSiteKey;
  return String(envKey || configKey || DEFAULT_RECAPTCHA_ENTERPRISE_SITE_KEY).trim();
}

function isTestEnvironment(): boolean {
  const metaEnv = (import.meta as unknown as { env?: { VITEST?: unknown } })?.env;
  return (
    Boolean(metaEnv?.VITEST) ||
    (typeof process !== 'undefined' && Boolean(process.env?.VITEST)) ||
    (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || ''))
  );
}

async function ensureEnterpriseScriptLoaded(siteKey: string): Promise<GrecaptchaEnterprise | null> {
  if (typeof window === 'undefined') return null;

  const existing = (window as unknown as { grecaptcha?: GrecaptchaGlobal }).grecaptcha?.enterprise;
  if (existing && typeof existing.ready === 'function' && typeof existing.execute === 'function') {
    if (typeof document !== 'undefined') {
      const existingTag = document.querySelector<HTMLScriptElement>(
        'script[src*="google.com/recaptcha/enterprise.js"]'
      );
      if (
        existingTag &&
        (existingTag.src.includes(`render=${encodeURIComponent(siteKey)}`) ||
          existingTag.src.includes(`render=${siteKey}`))
      ) {
        loadedScriptSiteKey = siteKey;
      }
    }
    return existing;
  }

  // Never inject external network scripts inside jsdom unit tests
  if (isTestEnvironment() || typeof document === 'undefined') {
    return null;
  }

  if (!scriptLoadPromise) {
    loadedScriptSiteKey = siteKey;
    scriptLoadPromise = new Promise<void>((resolve) => {
      const existingTag = document.querySelector<HTMLScriptElement>(
        'script[src*="google.com/recaptcha/enterprise.js"]'
      );
      if (existingTag) {
        if (existingTag.src.includes(`render=${encodeURIComponent(siteKey)}`)) {
          loadedScriptSiteKey = siteKey;
        }
        if ((window as unknown as { grecaptcha?: GrecaptchaGlobal }).grecaptcha?.enterprise) {
          resolve();
          return;
        }
        const timer = window.setTimeout(resolve, SCRIPT_LOAD_TIMEOUT_MS);
        existingTag.addEventListener(
          'load',
          () => {
            window.clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
        existingTag.addEventListener(
          'error',
          () => {
            window.clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
        return;
      }

      const script = document.createElement('script');
      script.async = true;
      script.defer = true;
      script.src = `https://www.google.com/recaptcha/enterprise.js?render=${encodeURIComponent(siteKey)}`;
      const timer = window.setTimeout(resolve, SCRIPT_LOAD_TIMEOUT_MS);
      script.onload = () => {
        window.clearTimeout(timer);
        resolve();
      };
      script.onerror = () => {
        window.clearTimeout(timer);
        resolve();
      };
      document.head.appendChild(script);
    });
  }

  await scriptLoadPromise;
  const loaded = (window as unknown as { grecaptcha?: GrecaptchaGlobal }).grecaptcha?.enterprise;
  if (loaded && typeof loaded.ready === 'function' && typeof loaded.execute === 'function') {
    return loaded;
  }
  return null;
}

function resolveExecuteTarget(
  enterprise: GrecaptchaEnterprise,
  siteKey: string
): string | number {
  // If we loaded enterprise.js directly with ?render=<siteKey>, execute(siteKey, ...) works directly.
  if (loadedScriptSiteKey === siteKey || typeof enterprise.render !== 'function' || typeof document === 'undefined') {
    return siteKey;
  }

  // When Firebase Auth or App Check already initialized enterprise.js with another (or no) ?render= key,
  // render an explicit invisible widget for `siteKey` so multiple site keys never collide in api.js.
  const cachedWidgetId = widgetIdBySiteKey.get(siteKey);
  if (cachedWidgetId !== undefined) {
    return cachedWidgetId;
  }

  const container = document.createElement('div');
  container.style.display = 'none';
  container.setAttribute('data-fraud-defense-widget', siteKey);
  document.body.appendChild(container);

  const widgetId = enterprise.render(container, {
    sitekey: siteKey,
    size: 'invisible',
  });
  widgetIdBySiteKey.set(siteKey, widgetId);
  return widgetId;
}

/**
 * Executes Google Cloud reCAPTCHA Enterprise (Fraud Defense) for a named user action
 * and returns the short-lived assessment token when available.
 */
export async function executeFraudDefense(action: FraudDefenseAction): Promise<string | null> {
  if (typeof window === 'undefined') {
    return null;
  }

  const siteKey = getFraudDefenseSiteKey();
  if (!siteKey) {
    return null;
  }

  const enterprise = await ensureEnterpriseScriptLoaded(siteKey);
  if (!enterprise) {
    return null;
  }

  return new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (token: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      resolve(token);
    };

    const timeoutId = window.setTimeout(() => {
      finish(null);
    }, EXECUTE_TIMEOUT_MS);

    try {
      enterprise.ready(() => {
        try {
          const target = resolveExecuteTarget(enterprise, siteKey);
          Promise.resolve(enterprise.execute(target, { action }))
            .then((token) => {
              finish(typeof token === 'string' && token.length > 0 ? token : null);
            })
            .catch((error) => {
              console.debug(`Fraud Defense execute failed for action ${action}:`, error);
              finish(null);
            });
        } catch (error) {
          console.debug(`Fraud Defense target resolution failed for action ${action}:`, error);
          finish(null);
        }
      });
    } catch (error) {
      console.debug(`Fraud Defense ready failed for action ${action}:`, error);
      finish(null);
    }
  });
}

/**
 * Executes Fraud Defense client token generation and verifies the response token
 * against the server-side reCAPTCHA Enterprise assessment endpoint when configured.
 * Throws `{ code: 'auth/invalid-recaptcha-token' }` if the backend explicitly rejects the token.
 */
export async function verifyProtectedAction(action: FraudDefenseAction): Promise<string | null> {
  const token = await executeFraudDefense(action);
  if (!token || typeof fetch !== 'function') {
    return token;
  }

  try {
    const response = await fetch('/api/fraud-defense/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, action }),
    });

    if (response.status === 403 || response.status === 400) {
      const payload = (await response.json().catch(() => ({}))) as {
        enforced?: boolean;
        verified?: boolean;
      };
      if (payload.enforced && payload.verified === false) {
        const err = new Error('Fraud Defense verification failed.') as Error & { code?: string };
        err.code = 'auth/invalid-recaptcha-token';
        throw err;
      }
    }
  } catch (error) {
    if ((error as { code?: string })?.code === 'auth/invalid-recaptcha-token') {
      throw error;
    }
    // Degrade gracefully when Express verification route is not hosted (e.g., static preview/offline)
    console.debug(`Fraud Defense verification request skipped for ${action}:`, error);
  }

  return token;
}
