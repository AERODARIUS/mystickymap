import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppShell } from '../../App';
import { GroupFilterProvider } from '../../context/GroupFilterContext';

vi.mock('../../firebase', () => ({
  auth: {
    currentUser: null,
    signOut: vi.fn(),
  },
  googleProvider: {},
  signInWithPopup: vi.fn(),
  onAuthStateChanged: vi.fn(() => () => {}),
  db: { _mock: true },
  handleFirestoreError: vi.fn(),
  OperationType: { CREATE: 'create', UPDATE: 'update', DELETE: 'delete', LIST: 'list', GET: 'get', WRITE: 'write' },
  serverTimestamp: () => ({ _type: 'serverTimestamp' }),
  logAnalyticsEvent: vi.fn(),
}));

vi.mock('@vis.gl/react-google-maps', () => ({
  APIProvider: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  Map: ({ children }: { children?: React.ReactNode }) => <div data-testid="map-view-canvas">{children}</div>,
  useMap: () => null,
}));

vi.mock('../../components/MapController', () => ({
  MapController: () => null,
}));

vi.mock('../../components/MapMarkers', () => ({
  MapMarkers: () => null,
}));

vi.mock('../../components/ARView', () => ({
  ARView: ({ setView }: { setView: (v: 'map' | 'ar' | 'anchor' | 'qr') => void }) => (
    <div data-testid="ar-view-screen">
      <button type="button" onClick={() => setView('map')}>
        Back to Map
      </button>
    </div>
  ),
}));

vi.mock('../../components/AnchorView', () => ({
  AnchorView: () => <div data-testid="list-view-screen">Nearby Notes</div>,
}));

vi.mock('../../components/QRNotesView', () => ({
  QRNotesView: () => <div data-testid="qr-view-screen">QR Notes</div>,
}));

vi.mock('../../components/QRCodeDisplay', () => ({
  QRCodeDisplay: () => null,
}));

vi.mock('../../components/InstallPrompt', () => ({
  InstallPrompt: () => null,
}));

vi.mock('../../components/CommentsView', () => ({
  CommentsView: () => null,
}));

vi.mock('../../components/ReportModal', () => ({
  ReportModal: () => null,
}));

vi.mock('../../components/AdminDashboard', () => ({
  AdminDashboard: () => null,
}));

vi.mock('../../components/ConsentBanner', () => ({
  ConsentBanner: () => null,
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

vi.mock('../../hooks/useAdmin', () => ({
  useAdmin: () => ({ isAdmin: false }),
}));

vi.mock('../../hooks/useLocation', () => ({
  useLocation: () => ({
    userLocation: null,
    heading: null,
    isPermissionDenied: false,
    isLocationUnavailable: false,
  }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => {
      const dict: Record<string, string> = {
        'nav.map_view': 'Map View',
        'nav.ar_view': 'AR View',
        'nav.qr_notes': 'QR Notes',
        'nav.nearby_notes': 'Nearby Notes',
        'nav.change_view': 'Change View',
        'nav.login_prompt': 'Log in to drop notes',
        'nav.login': 'Login',
        'nav.logout': 'Logout',
        'nav.hide_login_prompt': 'Hide login prompt',
        'nav.drop_note': 'Drop Note',
      };
      return dict[key] || fallback || key;
    },
    i18n: { language: 'en-US' },
  }),
}));

function renderAppShell(initialPath: string) {
  window.history.replaceState(null, '', initialPath);
  const refreshNotes = vi.fn();

  const utils = render(
    <GroupFilterProvider notes={[]} myNotes={[]}>
      <AppShell
        user={null}
        isAuthReady={true}
        notes={[]}
        myNotes={[]}
        refreshNotes={refreshNotes}
      />
    </GroupFilterProvider>
  );

  return { ...utils, refreshNotes };
}

describe('AppShell view URL routing', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('normalizes root / to /map on initial load while preserving query params', async () => {
    renderAppShell('/?noteId=note-42');

    expect(screen.getByTestId('map-view-canvas')).toBeInTheDocument();
    await waitFor(() => {
      expect(window.location.pathname).toBe('/map');
      expect(window.location.search).toBe('?noteId=note-42');
    });
  });

  it('renders the matching view when loaded directly on /ar, /qr, or /list', () => {
    renderAppShell('/ar');
    expect(screen.getByTestId('ar-view-screen')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/ar');

    cleanup();
    renderAppShell('/qr');
    expect(screen.getByTestId('qr-view-screen')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/qr');

    cleanup();
    renderAppShell('/list');
    expect(screen.getByTestId('list-view-screen')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/list');
  });

  it('normalizes legacy /anchor path to /list', async () => {
    renderAppShell('/anchor');

    expect(screen.getByTestId('list-view-screen')).toBeInTheDocument();
    await waitFor(() => {
      expect(window.location.pathname).toBe('/list');
    });
  });

  it('updates the URL subpath when switching views in the navigation menu and responds to popstate', async () => {
    renderAppShell('/map');
    expect(screen.getByTestId('map-view-canvas')).toBeInTheDocument();

    // Switch to AR View (/ar)
    fireEvent.click(screen.getByTitle('Change View'));
    fireEvent.click(screen.getByRole('button', { name: 'AR View' }));
    expect(screen.getByTestId('ar-view-screen')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/ar');

    // Switch to QR Notes (/qr)
    fireEvent.click(screen.getByTitle('Change View'));
    fireEvent.click(screen.getByRole('button', { name: 'QR Notes' }));
    expect(screen.getByTestId('qr-view-screen')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/qr');

    // Switch to Nearby Notes (/list)
    fireEvent.click(screen.getByTitle('Change View'));
    fireEvent.click(screen.getByRole('button', { name: 'Nearby Notes' }));
    expect(screen.getByTestId('list-view-screen')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/list');

    // Switch back to Map View (/map)
    fireEvent.click(screen.getByTitle('Change View'));
    fireEvent.click(screen.getByRole('button', { name: 'Map View' }));
    expect(screen.getByTestId('map-view-canvas')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/map');

    // Simulate browser back navigation to /ar
    window.history.replaceState(null, '', '/ar');
    fireEvent(window, new PopStateEvent('popstate'));
    await waitFor(() => {
      expect(screen.getByTestId('ar-view-screen')).toBeInTheDocument();
    });
  });
});
