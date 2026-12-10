import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { ErrorBoundary } from '../ErrorBoundary';
import { logger } from '../../services/logger';

vi.mock('../../services/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    critical: vi.fn(),
  },
}));

describe('ErrorBoundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('ignores browser extension ErrorEvents without crashing the app UI', () => {
    render(
      <ErrorBoundary>
        <div data-testid="app-content">App OK</div>
      </ErrorBoundary>
    );

    const extError = new Error('Failed to connect to MetaMask');
    extError.stack =
      'i: Failed to connect to MetaMask\n    at Object.connect (chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn/scripts/inpage.js:9:5361)';

    const event = new ErrorEvent('error', {
      message: 'Uncaught i: Failed to connect to MetaMask',
      filename: 'chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn/scripts/inpage.js',
      error: extError,
      cancelable: true,
    });

    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByTestId('app-content')).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument();
    expect(logger.critical).not.toHaveBeenCalled();
  });

  it('renders error UI and logs critical error for application ErrorEvents', async () => {
    render(
      <ErrorBoundary>
        <div data-testid="app-content">App OK</div>
      </ErrorBoundary>
    );

    const appError = new Error('Unexpected app failure');
    appError.stack = 'Error: Unexpected app failure\n    at App (https://spotheon.app/src/App.tsx:12:5)';

    const event = new ErrorEvent('error', {
      message: 'Unexpected app failure',
      filename: 'https://spotheon.app/src/App.tsx',
      error: appError,
      cancelable: true,
    });

    window.dispatchEvent(event);

    await waitFor(() => {
      expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    });
    expect(logger.critical).toHaveBeenCalledTimes(1);
  });

  it('catches React render-tree crashes via componentDidCatch and logs componentStack', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const BrokenChild = (): React.ReactNode => {
      throw new Error('Render explosion');
    };

    render(
      <ErrorBoundary>
        <BrokenChild />
      </ErrorBoundary>
    );

    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.getByText('Render explosion')).toBeInTheDocument();
    expect(logger.critical).toHaveBeenCalledWith(
      'Uncaught React render error in ErrorBoundary',
      expect.any(Error),
      expect.objectContaining({
        componentStack: expect.any(String),
      })
    );
    consoleErrorSpy.mockRestore();
  });

  it('suppresses third-party reCAPTCHA script ErrorEvents without crashing the app UI', () => {
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <div data-testid="app-content">App OK</div>
      </ErrorBoundary>
    );

    const recaptchaErr = new Error(
      'Invalid site key or not loaded in api.js: 6Levx-ksAAAAAMlJHQAXAhFQixPSqJhosYhLjSTA'
    );
    const event = new ErrorEvent('error', {
      message: recaptchaErr.message,
      filename: 'https://www.gstatic.com/recaptcha/releases/test/recaptcha__en.js',
      error: recaptchaErr,
      cancelable: true,
    });

    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByTestId('app-content')).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument();
    expect(logger.critical).not.toHaveBeenCalled();
    consoleWarnSpy.mockRestore();
  });

  it('suppresses non-fatal Google Maps marker getRootNode teardown ErrorEvents', () => {
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <div data-testid="app-content">App OK</div>
      </ErrorBoundary>
    );

    const mapsErr = new TypeError("Cannot read properties of undefined (reading 'getRootNode')");
    mapsErr.stack =
      "TypeError: Cannot read properties of undefined (reading 'getRootNode')\n    at _.im (https://maps.googleapis.com/maps-api-v3/api/js/67/4d/main.js:214:39)";
    const event = new ErrorEvent('error', {
      message: mapsErr.message,
      filename: 'https://maps.googleapis.com/maps-api-v3/api/js/67/4d/main.js',
      error: mapsErr,
      cancelable: true,
    });

    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByTestId('app-content')).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument();
    expect(logger.critical).not.toHaveBeenCalled();
    consoleWarnSpy.mockRestore();
  });

  it('suppresses React commit/unmount getRootNode errors in ErrorBoundary without showing the crash screen', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const MarkerTeardownThrower = ({ mounted }: { mounted: boolean }) => {
      React.useEffect(() => {
        return () => {
          const mapsErr = new TypeError("Cannot read properties of undefined (reading 'getRootNode')");
          mapsErr.stack =
            "TypeError: Cannot read properties of undefined (reading 'getRootNode')\n    at _.im (https://maps.googleapis.com/maps-api-v3/api/js/67/4d/main.js:214:39)";
          throw mapsErr;
        };
      }, []);

      return mounted ? <div data-testid="marker-child" /> : null;
    };

    const { rerender } = render(
      <ErrorBoundary>
        <div data-testid="app-shell">Shell OK</div>
        <MarkerTeardownThrower mounted={true} />
      </ErrorBoundary>
    );

    rerender(
      <ErrorBoundary>
        <div data-testid="app-shell">Shell OK</div>
      </ErrorBoundary>
    );

    expect(screen.getByTestId('app-shell')).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument();
    expect(logger.critical).not.toHaveBeenCalled();
    expect(consoleWarnSpy).toHaveBeenCalled();

    consoleWarnSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });
});
