import '@testing-library/jest-dom/vitest';
import React, { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'test-maps-key');

const mockFetchAppCheckTokenResult = vi.fn<() => Promise<{ token: string }>>();
const mockFetchMapsAppCheckToken = vi.fn<() => Promise<{ token: string }>>();
const mockGetLastAppCheckError = vi.fn<() => { code?: string; message: string } | null>();
const mockAttachMapsAppCheck = vi.fn();

vi.mock('../../firebase', () => ({
  auth: {
    currentUser: null,
    signOut: vi.fn(),
  },
  googleProvider: {},
  signInWithPopup: vi.fn(),
  onAuthStateChanged: vi.fn((_auth: unknown, cb: (user: null) => void) => {
    cb(null);
    return () => {};
  }),
  db: { _mock: true },
  handleFirestoreError: vi.fn(),
  OperationType: { CREATE: 'create', UPDATE: 'update', DELETE: 'delete', LIST: 'list', GET: 'get', WRITE: 'write' },
  serverTimestamp: () => ({ _type: 'serverTimestamp' }),
  logAnalyticsEvent: vi.fn(),
  isAppCheckConfigured: true,
  fetchAppCheckTokenResult: () => mockFetchAppCheckTokenResult(),
  fetchMapsAppCheckToken: () => mockFetchMapsAppCheckToken(),
  getLastAppCheckError: () => mockGetLastAppCheckError(),
}));

vi.mock('../../lib/mapsAppCheck', () => ({
  attachMapsAppCheck: (...args: unknown[]) => mockAttachMapsAppCheck(...args),
}));

vi.mock('@vis.gl/react-google-maps', () => ({
  APIProvider: ({
    children,
    onLoad,
  }: {
    children?: React.ReactNode;
    onLoad?: () => void;
  }) => {
    useEffect(() => {
      onLoad?.();
    }, [onLoad]);
    return <>{children}</>;
  },
  Map: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="map-view-canvas">{children}</div>
  ),
  useMap: () => null,
}));

vi.mock('../../components/MapController', () => ({ MapController: () => null }));
vi.mock('../../components/MapMarkers', () => ({ MapMarkers: () => null }));
vi.mock('../../components/ARView', () => ({ ARView: () => null }));
vi.mock('../../components/AnchorView', () => ({ AnchorView: () => null }));
vi.mock('../../components/QRNotesView', () => ({ QRNotesView: () => null }));
vi.mock('../../components/QRCodeDisplay', () => ({ QRCodeDisplay: () => null }));
vi.mock('../../components/InstallPrompt', () => ({ InstallPrompt: () => null }));
vi.mock('../../components/CommentsView', () => ({ CommentsView: () => null }));
vi.mock('../../components/ReportModal', () => ({ ReportModal: () => null }));
vi.mock('../../components/AdminDashboard', () => ({ AdminDashboard: () => null }));
vi.mock('../../components/NavigationUI', () => ({ NavigationUI: () => null }));
vi.mock('../../components/ConsentBanner', () => ({ ConsentBanner: () => null }));
vi.mock('../../components/ContactArea', () => ({ ContactArea: () => null }));
vi.mock('../../components/ReleaseNotesDialog', () => ({ ReleaseNotesDialog: () => null }));
vi.mock('../../components/WelcomeTour', () => ({ WelcomeTour: () => null }));
vi.mock('../../components/ShareFiltersDialog', () => ({ ShareFiltersDialog: () => null }));
vi.mock('../../components/AuthModal', () => ({ AuthModal: () => null }));
vi.mock('../../components/SplashScreen', () => ({ SplashScreen: () => <div data-testid="splash-screen" /> }));

vi.mock('../../hooks/useNotes', () => ({
  useNotes: () => ({ notes: [], myNotes: [], refresh: vi.fn() }),
}));

vi.mock('../../hooks/useAdmin', () => ({
  useAdmin: () => ({ isAdmin: false }),
}));

vi.mock('../../hooks/useFeatureFlags', () => ({
  useFeatureFlags: () => ({
    flags: {
      enableAudioNotes: true,
      enableARView: true,
      enableQRScanner: true,
      enableEmojiPins: true,
      maxNoteLength: 1000,
      highlightNoteColor: '#10b981',
      enableModeration: true,
      enableAdminHub: false,
      riskScoreThreshold: 40,
    },
    loading: false,
  }),
}));

vi.mock('../../hooks/useLocation', () => ({
  useLocation: () => ({
    userLocation: null,
    heading: null,
    isTrackingLocation: false,
    isPermissionDenied: false,
    isLocationUnavailable: false,
    requestLocation: vi.fn(),
  }),
}));

const { default: App } = await import('../../App');

describe('Google Maps App Check attachment and fallback flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAttachMapsAppCheck.mockResolvedValue(true);
    mockFetchAppCheckTokenResult.mockResolvedValue({ token: '' });
    mockFetchMapsAppCheckToken.mockResolvedValue({ token: 'live-appcheck-token' });
    mockGetLastAppCheckError.mockReturnValue({
      code: 'appCheck/recaptcha-error',
      message: 'AppCheck: ReCAPTCHA error.',
    });
  });

  afterEach(() => {
    cleanup();
    delete (window as unknown as { gm_authFailure?: unknown }).gm_authFailure;
  });

  it('always attaches Settings.fetchAppCheckToken even when the initial warmup token is empty', async () => {
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    render(<App />);

    await waitFor(() => {
      expect(mockAttachMapsAppCheck).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('map-view-canvas')).toBeInTheDocument();

    const attachedFetcher = mockAttachMapsAppCheck.mock.calls[0][0] as () => Promise<{ token: string }>;
    await expect(attachedFetcher()).resolves.toEqual({ token: 'live-appcheck-token' });

    consoleWarnSpy.mockRestore();
  });

  it('surfaces App Check fallback diagnostics when InvalidAppCheckTokenMapError or gm_authFailure occurs', async () => {
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('map-view-canvas')).toBeInTheDocument();
    });

    await act(async () => {
      console.error('Google Maps JavaScript API error: InvalidAppCheckTokenMapError');
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    await waitFor(() => {
      expect(screen.getByTestId('map-auth-fallback')).toBeInTheDocument();
    });
    expect(
      screen.getByText('Firebase App Check blocked Maps API key verification')
    ).toBeInTheDocument();
    expect(screen.getByText('InvalidAppCheckTokenMapError')).toBeInTheDocument();

    consoleErrorSpy.mockRestore();
    consoleWarnSpy.mockRestore();
  });
});
