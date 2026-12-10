import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import './i18n';
import { logger } from './services/logger';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  isExternalExtensionError,
  isNonFatalMapsError,
  isNonFatalRecaptchaError,
} from './lib/externalErrors';
import { registerAppUpdates } from './lib/registerAppUpdates';

// Clean up any stale or poisoned Google Maps caches created by previous Service Worker configurations
if (typeof window !== 'undefined' && 'caches' in window) {
  caches.keys().then((keys) => {
    for (const key of keys) {
      if (key.includes('google-maps') || key.includes('maps-api')) {
        caches.delete(key).catch(() => {});
      }
    }
  }).catch(() => {});
}

// Handle unhandled promise rejections
window.addEventListener('unhandledrejection', (event) => {
  if (isExternalExtensionError(event.reason)) {
    event.preventDefault();
    return;
  }
  if (event.reason === null || event.reason === undefined) {
    event.preventDefault();
    console.warn('Non-fatal empty third-party promise rejection suppressed:', event.reason);
    return;
  }
  if (isNonFatalRecaptchaError(event.reason)) {
    event.preventDefault();
    console.warn('Non-fatal reCAPTCHA promise rejection suppressed:', event.reason);
    return;
  }
  if (isNonFatalMapsError(event.reason)) {
    event.preventDefault();
    console.warn('Non-fatal Google Maps promise rejection suppressed:', event.reason);
    return;
  }
  logger.error('Unhandled Promise Rejection', event.reason);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

registerAppUpdates();
