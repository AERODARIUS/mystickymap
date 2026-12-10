const EXTENSION_URL_PATTERN = /(?:chrome|moz|safari|safari-web|ms-browser|edge)-extension:\/\//i;
const EXTERNAL_WALLET_ERROR_PATTERN = /failed to connect to metamask/i;
const STACK_FRAME_PATTERN = /^(?:at\s+|.*@.*:\/\/)/;

function isOriginatingFromExtension(stack: string): boolean {
  const lines = stack
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const firstFrame =
    lines.find((line) => STACK_FRAME_PATTERN.test(line)) ??
    lines.find((line) => line.includes('://'));

  if (firstFrame) {
    return EXTENSION_URL_PATTERN.test(firstFrame);
  }

  return EXTENSION_URL_PATTERN.test(stack);
}

/**
 * Identifies errors and promise rejections injected by third-party browser extensions
 * (such as MetaMask or ad-blockers) so they do not trigger app error screens or telemetry.
 */
export function isExternalExtensionError(
  error: unknown,
  filename?: string,
  depth = 0
): boolean {
  if (depth > 3) return false;

  if (typeof filename === 'string' && EXTENSION_URL_PATTERN.test(filename)) {
    return true;
  }

  if (typeof error === 'string') {
    return EXTENSION_URL_PATTERN.test(error) || EXTERNAL_WALLET_ERROR_PATTERN.test(error);
  }

  if (error && typeof error === 'object') {
    const errObj = error as { stack?: unknown; message?: unknown; cause?: unknown };

    if (typeof errObj.stack === 'string' && isOriginatingFromExtension(errObj.stack)) {
      return true;
    }

    if (
      typeof errObj.message === 'string' &&
      (EXTENSION_URL_PATTERN.test(errObj.message) || EXTERNAL_WALLET_ERROR_PATTERN.test(errObj.message))
    ) {
      return true;
    }

    if (errObj.cause !== undefined && isExternalExtensionError(errObj.cause, undefined, depth + 1)) {
      return true;
    }
  }

  return false;
}

const RECAPTCHA_SCRIPT_HOST_PATTERN = /(?:gstatic|google)\.com\/recaptcha\//i;
const RECAPTCHA_NON_FATAL_MESSAGE_PATTERN =
  /invalid site key or not loaded in api\.js|appcheck\/(?:recaptcha-error|initial-throttle|throttled|fetch-status-error)/i;

/**
 * Identifies asynchronous third-party reCAPTCHA script errors (for example, site-key
 * or domain mismatches inside `gstatic.com/recaptcha`) so they degrade gracefully
 * rather than replacing the entire UI with a crash screen.
 */
export function isNonFatalRecaptchaError(
  error: unknown,
  filename?: string,
  depth = 0
): boolean {
  if (depth > 3) return false;

  if (typeof filename === 'string' && RECAPTCHA_SCRIPT_HOST_PATTERN.test(filename)) {
    return true;
  }

  if (typeof error === 'string') {
    return (
      RECAPTCHA_NON_FATAL_MESSAGE_PATTERN.test(error) ||
      RECAPTCHA_SCRIPT_HOST_PATTERN.test(error)
    );
  }

  if (error && typeof error === 'object') {
    const errObj = error as {
      code?: unknown;
      message?: unknown;
      stack?: unknown;
      fileName?: unknown;
      cause?: unknown;
    };

    if (typeof errObj.fileName === 'string' && RECAPTCHA_SCRIPT_HOST_PATTERN.test(errObj.fileName)) {
      return true;
    }

    const text = `${String(errObj.code ?? '')}\n${String(errObj.message ?? '')}\n${String(errObj.stack ?? '')}`;
    if (RECAPTCHA_NON_FATAL_MESSAGE_PATTERN.test(text) || RECAPTCHA_SCRIPT_HOST_PATTERN.test(text)) {
      return true;
    }

    if (errObj.cause !== undefined && isNonFatalRecaptchaError(errObj.cause, undefined, depth + 1)) {
      return true;
    }
  }

  return false;
}

const MAPS_MARKER_GET_ROOT_NODE_PATTERN = /cannot read properties of undefined \(reading 'getRootNode'\)/i;
const MAPS_API_HOST_PATTERN = /maps\.(?:googleapis|gstatic)\.com\/(?:maps-api-v3|maps)\//i;
const MAPS_NON_FATAL_ERROR_PATTERN =
  /InvalidAppCheckTokenMapError|InvalidKeyMapError|RefererNotAllowedMapError|ApiNotActivatedMapError|Google Maps JavaScript API could not load/i;

/**
 * Identifies Google Maps AdvancedMarkerElement overlay teardown races (e.g., when Maps
 * aborts due to InvalidAppCheckTokenMapError or React StrictMode unmounts before overlay init).
 */
export function isNonFatalMapsMarkerError(error: unknown): boolean {
  if (!error) return false;
  const text =
    typeof error === 'string'
      ? error
      : typeof error === 'object'
        ? `${String((error as { message?: unknown }).message ?? '')}\n${String((error as { stack?: unknown }).stack ?? '')}`
        : '';

  return (
    MAPS_MARKER_GET_ROOT_NODE_PATTERN.test(text) &&
    (MAPS_API_HOST_PATTERN.test(text) || /getRootNode/i.test(text))
  );
}

/**
 * Identifies non-fatal Google Maps JS SDK errors and promise rejections (such as
 * App Check / key enforcement rejections or marker teardown errors) so the app
 * degrades gracefully without unhandled rejection noise.
 */
export function isNonFatalMapsError(
  error: unknown,
  filename?: string,
  depth = 0
): boolean {
  if (depth > 3) return false;
  if (isNonFatalMapsMarkerError(error)) return true;

  if (typeof filename === 'string' && MAPS_API_HOST_PATTERN.test(filename)) {
    return true;
  }

  if (typeof error === 'string') {
    return MAPS_NON_FATAL_ERROR_PATTERN.test(error) || MAPS_API_HOST_PATTERN.test(error);
  }

  if (error && typeof error === 'object') {
    const errObj = error as {
      message?: unknown;
      stack?: unknown;
      fileName?: unknown;
      cause?: unknown;
    };

    if (typeof errObj.fileName === 'string' && MAPS_API_HOST_PATTERN.test(errObj.fileName)) {
      return true;
    }

    const text = `${String(errObj.message ?? '')}\n${String(errObj.stack ?? '')}`;
    if (MAPS_NON_FATAL_ERROR_PATTERN.test(text) || MAPS_API_HOST_PATTERN.test(text)) {
      return true;
    }

    if (errObj.cause !== undefined && isNonFatalMapsError(errObj.cause, undefined, depth + 1)) {
      return true;
    }
  }

  return false;
}
