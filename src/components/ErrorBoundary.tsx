import React from 'react';
import i18n from '../i18n';
import { logger } from '../services/logger';
import {
  isExternalExtensionError,
  isNonFatalMapsError,
  isNonFatalRecaptchaError,
} from '../lib/externalErrors';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorInfo: string | null;
  isClearing: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorInfo: null,
      isClearing: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    if (
      isExternalExtensionError(error) ||
      isNonFatalRecaptchaError(error) ||
      isNonFatalMapsError(error)
    ) {
      return {};
    }
    return {
      hasError: true,
      errorInfo: error.message || 'Unexpected application error',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    if (isExternalExtensionError(error)) {
      return;
    }
    if (isNonFatalRecaptchaError(error)) {
      console.warn('Non-fatal reCAPTCHA React error suppressed:', error);
      return;
    }
    if (isNonFatalMapsError(error)) {
      console.warn('Non-fatal Google Maps marker teardown error suppressed:', error);
      return;
    }
    logger.critical('Uncaught React render error in ErrorBoundary', error, {
      componentStack: info.componentStack,
    });
  }

  componentDidMount() {
    window.addEventListener('error', this.handleWindowError);
  }

  componentWillUnmount() {
    window.removeEventListener('error', this.handleWindowError);
  }

  private handleWindowError = (event: ErrorEvent) => {
    if (isExternalExtensionError(event.error ?? event.message, event.filename)) {
      event.preventDefault();
      return;
    }

    if (isNonFatalRecaptchaError(event.error ?? event.message, event.filename)) {
      event.preventDefault();
      console.warn('Non-fatal reCAPTCHA script error suppressed:', event.message || event.error);
      return;
    }

    if (isNonFatalMapsError(event.error ?? event.message, event.filename)) {
      event.preventDefault();
      console.warn('Non-fatal Google Maps marker teardown error suppressed:', event.message || event.error);
      return;
    }

    this.setState({
      hasError: true,
      errorInfo: event.message || 'Unexpected window error',
    });

    logger.critical('Uncaught window error in ErrorBoundary', event.error || event.message, {
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
    });
  };

  private handleClearCacheAndReload = async () => {
    this.setState({ isClearing: true });
    try {
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        for (const reg of registrations) {
          await reg.unregister();
        }
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        for (const key of keys) {
          await caches.delete(key);
        }
      }
      sessionStorage.clear();
    } catch (e) {
      console.error('Failed to clear caches:', e);
    } finally {
      window.location.reload();
    }
  };

  render() {
    const { hasError, errorInfo, isClearing } = this.state;

    if (hasError) {
      const isMapsAuth =
        errorInfo?.includes('AuthFailure') || errorInfo?.includes('APIProvider.apiKey');

      if (isMapsAuth) {
        return (
          <div className="flex items-center justify-center min-h-screen bg-stone-900 p-6">
            <div className="max-w-md w-full bg-stone-800 text-stone-100 p-8 rounded-2xl shadow-2xl border border-stone-700">
              <div className="w-12 h-12 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center mb-4 text-2xl">
                🗺️
              </div>
              <h2 className="text-xl font-bold text-white mb-2">
                {i18n.t('errorBoundary.maps_auth_title', 'Google Maps Authentication Issue')}
              </h2>
              <p className="text-stone-300 text-sm mb-4 leading-relaxed">
                {i18n.t(
                  'errorBoundary.maps_auth_desc',
                  'The Google Maps service could not be authenticated with the current API key.'
                )}
              </p>

              <div className="bg-stone-900/80 p-3.5 rounded-xl border border-stone-700/60 mb-5 text-xs text-stone-300 space-y-2">
                <p className="font-semibold text-amber-300">
                  {i18n.t('errorBoundary.maps_checklist_title', 'Developer Checklist:')}
                </p>
                <ul className="list-disc list-inside space-y-1 text-stone-400">
                  <li>
                    {i18n.t(
                      'errorBoundary.maps_step_1',
                      '1. Check that the Maps JavaScript API and Places API are enabled in Google Cloud Console.'
                    )}
                  </li>
                  <li>
                    {i18n.t(
                      'errorBoundary.maps_step_2',
                      '2. Ensure Billing is enabled on your Google Cloud project.'
                    )}
                  </li>
                  <li>
                    {i18n.t(
                      'errorBoundary.maps_step_3',
                      '3. If using API key restrictions, ensure localhost and the current domain are authorized.'
                    )}
                  </li>
                </ul>
              </div>

              {errorInfo && (
                <pre className="bg-black/40 p-3 rounded-lg text-[11px] text-stone-400 overflow-auto max-h-24 mb-5 border border-stone-800">
                  {errorInfo}
                </pre>
              )}

              <div className="space-y-2.5">
                <button
                  onClick={this.handleClearCacheAndReload}
                  disabled={isClearing}
                  className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white rounded-xl font-semibold transition-colors shadow-lg shadow-emerald-900/30 flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isClearing
                    ? i18n.t('common.loading', 'Loading...')
                    : i18n.t('errorBoundary.clear_reload', 'Clear Cache & Reload')}
                </button>
                <button
                  onClick={() => window.location.reload()}
                  className="w-full py-2.5 bg-stone-700 hover:bg-stone-600 text-stone-200 rounded-xl font-medium text-sm transition-colors cursor-pointer"
                >
                  {i18n.t('errorBoundary.reload', 'Reload Application')}
                </button>
              </div>
            </div>
          </div>
        );
      }

      return (
        <div className="flex items-center justify-center min-h-screen bg-red-50 p-6">
          <div className="max-w-md bg-white p-8 rounded-2xl shadow-lg border border-red-100">
            <h2 className="text-xl font-bold text-red-600 mb-4">
              {i18n.t('errorBoundary.generic_title', 'Something went wrong')}
            </h2>
            <p className="text-stone-600 mb-4">
              {i18n.t('errorBoundary.unknown_error', 'An unexpected application error occurred.')}
            </p>
            {errorInfo && (
              <pre className="bg-stone-100 p-4 rounded-lg text-xs overflow-auto max-h-40">
                {errorInfo}
              </pre>
            )}
            <button
              onClick={() => window.location.reload()}
              className="mt-6 w-full py-3 bg-red-600 text-white rounded-xl font-semibold hover:bg-red-700 transition-colors"
            >
              {i18n.t('errorBoundary.reload', 'Reload Application')}
            </button>
          </div>
        </div>
      );
    }

    return <>{this.props.children}</>;
  }
}
