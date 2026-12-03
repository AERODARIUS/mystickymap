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
