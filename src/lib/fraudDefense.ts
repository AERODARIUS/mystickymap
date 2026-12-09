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
  execute: (siteKey: string, options: { action: string }) => Promise<string>;
}

interface GrecaptchaGlobal {
  enterprise?: GrecaptchaEnterprise;
}

const EXECUTE_TIMEOUT_MS = 2500;

export function getFraudDefenseSiteKey(): string {
  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> })?.env;
  const envKey = metaEnv?.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY || metaEnv?.VITE_APP_CHECK_SITE_KEY;
  const configKey = (firebaseConfig as { recaptchaSiteKey?: string }).recaptchaSiteKey;
  return String(envKey || configKey || DEFAULT_RECAPTCHA_ENTERPRISE_SITE_KEY).trim();
}

/**
 * Executes Google Cloud reCAPTCHA Enterprise (Fraud Defense) for a named user action
 * and returns the short-lived assessment token when available.
 */
export async function executeFraudDefense(action: FraudDefenseAction): Promise<string | null> {
  if (typeof window === 'undefined') {
    return null;
  }

  const enterprise = (window as unknown as { grecaptcha?: GrecaptchaGlobal }).grecaptcha?.enterprise;
  if (!enterprise || typeof enterprise.ready !== 'function' || typeof enterprise.execute !== 'function') {
    return null;
  }

  const siteKey = getFraudDefenseSiteKey();
  if (!siteKey) {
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
        Promise.resolve(enterprise.execute(siteKey, { action }))
          .then((token) => {
            finish(typeof token === 'string' && token.length > 0 ? token : null);
          })
          .catch((error) => {
            console.debug(`Fraud Defense execute failed for action ${action}:`, error);
            finish(null);
          });
      });
    } catch (error) {
      console.debug(`Fraud Defense ready failed for action ${action}:`, error);
      finish(null);
    }
  });
}
