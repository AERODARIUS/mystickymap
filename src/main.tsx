import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import './i18n';
import { logger } from './services/logger';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ReleaseNotesDialog } from './components/ReleaseNotesDialog';
import { getStoredConsent } from './lib/consent';
import { isExternalExtensionError } from './lib/externalErrors';
import { registerAppUpdates } from './lib/registerAppUpdates';

// Capture existing users before the worker can take control of a first visit.
const returningVisitor = Boolean(navigator.serviceWorker?.controller || getStoredConsent());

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
  logger.error('Unhandled Promise Rejection', event.reason);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
      {import.meta.env.PROD && <ReleaseNotesDialog returningVisitor={returningVisitor} />}
    </ErrorBoundary>
  </StrictMode>,
);

registerAppUpdates();
