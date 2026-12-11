import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { Timestamp } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { AppShell } from '../../App';
import { GroupFilterProvider } from '../../context/GroupFilterContext';
import { GROUP_FILTER_STORAGE_KEY } from '../../lib/groups';
import { encodePayloadToCompactJson, sanitizePayloadForPublicSharing } from '../../lib/filterUrlCodec';
import { compressPayloadGzipBase64Url } from '../../lib/filterUrlCompression';
import { createDefaultNearbyFilters, NOTE_FILTERS_STORAGE_KEY } from '../../lib/noteFilters';
import { CONSENT_STORAGE_KEY } from '../../lib/consent';
import * as ClipboardLib from '../../lib/clipboard';
import type { Note } from '../../types';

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
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  serverTimestamp: () => ({ _type: 'serverTimestamp' }),
  logAnalyticsEvent: vi.fn(),
}));

vi.mock('@vis.gl/react-google-maps', () => ({
  APIProvider: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  Map: ({
    children,
    defaultCenter,
    defaultZoom,
  }: {
    children?: React.ReactNode;
    defaultCenter?: { lat: number; lng: number };
    defaultZoom?: number;
  }) => (
    <div
      data-testid="map-view-canvas"
      data-center={defaultCenter ? `${defaultCenter.lat},${defaultCenter.lng}` : ''}
      data-zoom={defaultZoom !== undefined ? String(defaultZoom) : ''}
    >
      {children}
    </div>
  ),
  useMap: () => null,
}));

vi.mock('../MapController', () => ({
  MapController: ({
    onViewportChange,
  }: {
    onViewportChange?: (vp: { lat: number; lng: number; zoom: number }) => void;
  }) => {
    React.useEffect(() => {
      onViewportChange?.({ lat: 40.4168, lng: -3.7038, zoom: 14 });
    }, [onViewportChange]);
    return null;
  },
}));

vi.mock('../MapMarkers', () => ({
  MapMarkers: ({ notes }: { notes: Note[] }) => (
    <div data-testid="map-markers-list">
      {notes.map((n) => (
        <span key={n.id} data-testid={`map-marker-${n.id}`}>
          {n.content}
        </span>
      ))}
    </div>
  ),
}));

vi.mock('../ARView', () => ({
  ARView: () => <div data-testid="ar-view-screen" />,
}));

vi.mock('../QRNotesView', () => ({
  QRNotesView: () => <div data-testid="qr-view-screen" />,
}));

vi.mock('../QRCodeDisplay', () => ({ QRCodeDisplay: () => null }));
vi.mock('../InstallPrompt', () => ({ InstallPrompt: () => null }));
vi.mock('../CommentsView', () => ({ CommentsView: () => null }));
vi.mock('../ReportModal', () => ({ ReportModal: () => null }));
vi.mock('../AdminDashboard', () => ({ AdminDashboard: () => null }));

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
    userLocation: { lat: -34.9011, lng: -56.1645 },
    heading: null,
    isPermissionDenied: false,
    isLocationUnavailable: false,
  }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallbackOrOpts?: string | Record<string, unknown>) => {
      if (typeof fallbackOrOpts === 'string') return fallbackOrOpts;
      if (fallbackOrOpts && typeof fallbackOrOpts.defaultValue === 'string') {
        let out = fallbackOrOpts.defaultValue;
        for (const [k, v] of Object.entries(fallbackOrOpts)) {
          if (k !== 'defaultValue') {
            out = out.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(v));
          }
        }
        return out;
      }
      const dict: Record<string, string> = {
        'nav.map_view': 'Map View',
        'nav.nearby_notes': 'Nearby Notes',
        'nav.change_view': 'Change View',
        'nav.login_prompt': 'Log in',
        'nav.login': 'Login',
        'anchor.title': 'Nearby Notes',
        'anchor.tab_nearby': 'Nearby',
        'anchor.tab_my_notes': 'My Notes',
        'anchor.search_placeholder': 'Search notes or authors...',
        'anchor.radius_label': 'Search Radius',
        'anchor.away': 'away',
        'anchor.no_notes': 'No notes found in this area...',
        'creator.public': 'PUBLIC',
        'creator.private': 'PRIVATE',
      };
      return dict[key] || key;
    },
    i18n: { language: 'en-US' },
  }),
}));

const NOW = Date.now();

function makeNote(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    type: 'text',
    content: `Content ${id}`,
    contentFormat: 'plain',
    location: { lat: -34.9011, lng: -56.1645 },
    authorId: 'u1',
    authorName: 'Alice',
    privacy: 'public',
    createdAt: Timestamp.fromMillis(NOW - 10_000),
    color: '#0d9488',
    emoji: '☕',
    language: 'en-US',
    ...overrides,
  };
}

function renderApp(initialUrl: string, notes: Note[], myNotes: Note[] = [], user: User | null = null) {
  window.history.replaceState(null, '', initialUrl);
  window.localStorage.setItem(
    CONSENT_STORAGE_KEY,
    JSON.stringify({ analytics: false, marketing: false })
  );

  return render(
    <GroupFilterProvider notes={notes} myNotes={myNotes}>
      <AppShell
        user={user}
        isAuthReady={true}
        notes={notes}
        myNotes={myNotes}
        refreshNotes={vi.fn()}
      />
    </GroupFilterProvider>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('Spotheon Shareable Filter URLs & Scalable Selection Flows', () => {
  it('dismisses the notice across views and lets the user exit from the share dialog', () => {
    const notes = [
      makeNote('jobs', { content: 'Job opening', group: 'Empleos' }),
      makeNote('sales', { content: 'Garage sale', group: 'Ventas' }),
    ];
    renderApp('/map?v=1&g=empleos&utm_source=test', notes);

    const mapBanner = screen.getByTestId('map-shared-session-banner');
    fireEvent.click(within(mapBanner).getByRole('button', { name: 'Close shared filters notice' }));

    expect(mapBanner).not.toBeInTheDocument();
    expect(screen.getByTestId('map-share-filters-button')).toHaveFocus();
    expect(window.location.search).toBe('?v=1&g=empleos&utm_source=test');
    expect(screen.getByTestId('map-marker-jobs')).toBeInTheDocument();
    expect(screen.queryByTestId('map-marker-sales')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Change View'));
    fireEvent.click(screen.getByRole('button', { name: 'Nearby Notes' }));

    expect(screen.queryByTestId('nearby-shared-session-banner')).not.toBeInTheDocument();
    expect(screen.getByText('Job opening')).toBeInTheDocument();
    expect(screen.queryByText('Garage sale')).not.toBeInTheDocument();

    const shareButton = screen.getByTestId('nearby-share-filters-button');
    shareButton.focus();
    fireEvent.click(shareButton);
    const dialog = screen.getByRole('dialog', { name: 'Share current filters' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Exit shared filters' }));

    expect(dialog).not.toBeInTheDocument();
    expect(shareButton).toHaveFocus();
    expect(window.location.search).toBe('?utm_source=test');
    expect(screen.getByText('Garage sale')).toBeInTheDocument();
  });

  it('shows the notice again when returning to a shared link through browser history', () => {
    const notes = [makeNote('jobs', { content: 'Job opening', group: 'Empleos' })];
    renderApp('/list?v=1&g=empleos', notes);

    const banner = screen.getByTestId('nearby-shared-session-banner');
    fireEvent.click(within(banner).getByRole('button', { name: 'Close shared filters notice' }));

    expect(banner).not.toBeInTheDocument();
    expect(screen.getByTestId('nearby-share-filters-button')).toHaveFocus();
    expect(window.location.search).toBe('?v=1&g=empleos');
    expect(screen.getByText('Job opening')).toBeInTheDocument();

    window.history.replaceState(null, '', '/list?v=1&gx=empleos');
    fireEvent(window, new PopStateEvent('popstate'));

    expect(screen.getByTestId('nearby-shared-session-banner')).toBeInTheDocument();
    expect(screen.queryByText('Job opening')).not.toBeInTheDocument();
  });

  it('reconstructs shared URL filters on /list without overwriting existing localStorage preferences and switches between views preserving query params', async () => {
    const savedGroups = {
      mode: 'custom',
      selectedGroupKeys: ['personal-saved-group'],
      includeUngrouped: false,
    };
    const savedFilters = { searchTerm: 'personal-search' };
    window.localStorage.setItem(GROUP_FILTER_STORAGE_KEY, JSON.stringify(savedGroups));
    window.localStorage.setItem(NOTE_FILTERS_STORAGE_KEY, JSON.stringify(savedFilters));

    const notes = [
      makeNote('n1', { content: 'Job opening', group: 'Empleos', language: 'es-ES' }),
      makeNote('n2', { content: 'Garage sale', group: 'Ventas', language: 'es-ES' }),
      makeNote('n3', { content: 'English note', group: 'Empleos', language: 'en-US' }),
    ];

    renderApp('/list?v=1&g=empleos&lang=es-ES&utm_source=test', notes);

    expect(screen.getByTestId('nearby-shared-session-banner')).toBeInTheDocument();
    expect(screen.getByText('Job opening')).toBeInTheDocument();
    expect(screen.queryByText('Garage sale')).not.toBeInTheDocument();
    expect(screen.queryByText('English note')).not.toBeInTheDocument();

    // Edit search while in shared session -> URL updates via replaceState, localStorage remains untouched!
    const searchInput = screen.getByPlaceholderText('Search notes or authors...');
    fireEvent.change(searchInput, { target: { value: 'opening' } });

    await waitFor(() => {
      expect(window.location.search).toContain('q=opening');
      expect(window.location.search).toContain('utm_source=test');
    });

    expect(JSON.parse(window.localStorage.getItem(GROUP_FILTER_STORAGE_KEY)!)).toEqual(savedGroups);
    expect(JSON.parse(window.localStorage.getItem(NOTE_FILTERS_STORAGE_KEY)!)).toEqual(savedFilters);

    // Switch to Map View -> filters and query params stay in URL
    fireEvent.click(screen.getByTitle('Change View'));
    fireEvent.click(screen.getByRole('button', { name: 'Map View' }));

    expect(window.location.pathname).toBe('/map');
    expect(window.location.search).toContain('g=empleos');
    expect(window.location.search).toContain('q=opening');
    expect(screen.getByTestId('map-shared-session-banner')).toBeInTheDocument();
    expect(screen.getByTestId('map-marker-n1')).toBeInTheDocument();
    expect(screen.queryByTestId('map-marker-n2')).not.toBeInTheDocument();

    // Simulate popstate back to /list?v=1&gx=empleos
    window.history.replaceState(null, '', '/list?v=1&gx=empleos');
    fireEvent(window, new PopStateEvent('popstate'));

    await waitFor(() => {
      expect(screen.getByText('Garage sale')).toBeInTheDocument();
    });
    expect(screen.queryByText('Job opening')).not.toBeInTheDocument();

    // Reset all filters while in shared mode -> updates URL to clean ?v=1
    fireEvent.click(screen.getByRole('button', { name: 'Reset all' }));
    await waitFor(() => {
      expect(window.location.search).toBe('?v=1');
    });
    expect(screen.getByText('Job opening')).toBeInTheDocument();

    // Exit shared session -> restores personal localStorage filters and strips v=1 params
    fireEvent.click(screen.getByTestId('nearby-exit-shared-button'));
    await waitFor(() => {
      expect(screen.queryByTestId('nearby-shared-session-banner')).not.toBeInTheDocument();
    });
    expect(window.location.search).toBe('');
  });

  it('opens ShareFiltersDialog from Map and Nearby Notes, keeps Filters-only default, warns on private/onlyMine, and copies link', async () => {
    const copySpy = vi.spyOn(ClipboardLib, 'copyTextToClipboard').mockResolvedValue(true);
    const notes = [
      makeNote('n1', { content: 'Coffee meetup', group: 'Events' }),
      makeNote('n2', { content: 'Secret draft', privacy: 'private', authorId: 'me-1' }),
    ];

    renderApp('/list', notes, [notes[1]], { uid: 'me-1', displayName: 'Me' } as User);

    // Enable "Only my notes" to trigger privacy notice
    fireEvent.click(screen.getByTestId('nearby-more-filters-button'));
    const filterDialog = screen.getByTestId('nearby-filters-dialog');
    fireEvent.click(within(filterDialog).getByRole('button', { name: /Only my notes/i }));
    fireEvent.click(within(filterDialog).getByTestId('nearby-filters-apply-button'));

    fireEvent.click(screen.getByTestId('nearby-share-filters-button'));
    const shareDialog = screen.getByTestId('share-filters-dialog');

    // Default geographic scope is Filters only (no coordinates)
    const filtersOnlyRadio = within(shareDialog).getByRole('radio', { name: /Share filters only/i });
    expect(filtersOnlyRadio).toBeChecked();

    // Privacy warning is displayed
    expect(within(shareDialog).getByTestId('share-filters-privacy-warnings')).toBeInTheDocument();

    await waitFor(() => {
      const urlInput = within(shareDialog).getByTestId('share-url-preview-input') as HTMLInputElement;
      expect(urlInput.value).toContain('/list?v=1');
      expect(urlInput.value).not.toContain('lat=');
    });

    // Switch to "Share filters and area"
    fireEvent.click(within(shareDialog).getByRole('radio', { name: /Share filters and area/i }));
    await waitFor(() => {
      const urlInput = within(shareDialog).getByTestId('share-url-preview-input') as HTMLInputElement;
      expect(urlInput.value).toContain('lat=-34.9011');
      expect(urlInput.value).toContain('r=1000');
    });

    // Copy link
    fireEvent.click(within(shareDialog).getByTestId('share-filters-copy-button'));
    await waitFor(() => {
      expect(copySpy).toHaveBeenCalledTimes(1);
      expect(within(shareDialog).getByTestId('share-url-copied-status')).toBeInTheDocument();
    });
  });

  it('enforces 10-group UI limit with accessible warning, keeps Select/Clear all enabled, and handles Select all -> deselect on 25+ groups cleanly', async () => {
    const groups = Array.from({ length: 25 }, (_, i) => `Group-${String(i).padStart(2, '0')}`);
    const notes = groups.map((g, idx) => makeNote(`n-${idx}`, { group: g }));

    renderApp('/list', notes);

    fireEvent.click(screen.getByTestId('nearby-more-filters-button'));
    const dialog = screen.getByTestId('nearby-filters-dialog');
    const groupsSection = within(dialog).getByTestId('filters-groups-section');

    // Click Clear all, then select 10 groups -> 11th is blocked with warning while Select all / Clear all remain enabled
    fireEvent.click(within(groupsSection).getByRole('button', { name: 'Clear all' }));
    for (let i = 0; i < 10; i++) {
      fireEvent.click(within(groupsSection).getByLabelText(new RegExp(`^Group-${String(i).padStart(2, '0')}`)));
    }
    expect(within(groupsSection).queryByTestId('groups-limit-warning')).not.toBeInTheDocument();

    // 11th group click triggers limit alert and stays unchecked
    const eleventh = within(groupsSection).getByLabelText(/^Group-10/);
    fireEvent.click(eleventh);
    expect(within(groupsSection).getByTestId('groups-limit-warning')).toHaveTextContent(/10/);
    expect(eleventh).not.toBeChecked();

    // Select all & Clear all stay enabled
    const selectAllBtn = within(groupsSection).getByRole('button', { name: 'Select all' });
    expect(selectAllBtn).toBeEnabled();
    expect(within(groupsSection).getByRole('button', { name: 'Clear all' })).toBeEnabled();

    // Removing one existing group succeeds
    fireEvent.click(within(groupsSection).getByLabelText(/^Group-00/));
    expect(within(groupsSection).queryByTestId('groups-limit-warning')).not.toBeInTheDocument();

    // Now test Select all -> deselect 1 -> enters exclude mode cleanly without enumerating 24 groups
    fireEvent.click(selectAllBtn);
    fireEvent.click(within(groupsSection).getByLabelText(/^Group-05/));
    expect(within(groupsSection).getByTestId('groups-selection-summary')).toHaveTextContent(
      /All except 1 of 10 excluded/i
    );
  });

  it('recovers from legacy localStorage overflow without silent truncation and displays URL decode error banner on invalid links', async () => {
    const twelveGroups = Array.from({ length: 12 }, (_, i) => `old-g-${i}`);
    window.localStorage.setItem(
      GROUP_FILTER_STORAGE_KEY,
      JSON.stringify({
        mode: 'custom',
        selectedGroupKeys: twelveGroups,
        includeUngrouped: true,
      })
    );

    const notes = [makeNote('n1', { group: 'old-g-0' }), makeNote('n2', { group: 'old-g-11' })];
    renderApp('/list', notes);

    // Non-truncating recovery UI appears inside Filters dialog
    fireEvent.click(screen.getByTestId('nearby-more-filters-button'));
    const dialog = screen.getByTestId('nearby-filters-dialog');
    expect(within(dialog).getByTestId('legacy-overflow-banner')).toBeInTheDocument();
    expect(within(dialog).getByTestId('legacy-overflow-issue-groups')).toHaveTextContent(
      /12.*10/
    );

    // User clicks Keep first 10
    fireEvent.click(within(dialog).getByTestId('legacy-trim-groups'));
    expect(within(dialog).queryByTestId('legacy-overflow-banner')).not.toBeInTheDocument();

    cleanup();

    // Invalid shared URL shows non-blocking error banner
    renderApp('/map?v=99&g=empleos', notes);
    expect(screen.getByTestId('shared-url-error-banner')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('dismiss-shared-url-error-button'));
    expect(screen.queryByTestId('shared-url-error-banner')).not.toBeInTheDocument();
  });

  it('hydrates compressed v=1&f=... URLs and centers Nearby Notes + Map View on shared geographic area', async () => {
    const notes = [
      makeNote('madrid', {
        content: 'Madrid note',
        location: { lat: 40.4168, lng: -3.7038 },
        group: 'Viajes',
      }),
      makeNote('montevideo', {
        content: 'Montevideo note',
        location: { lat: -34.9011, lng: -56.1645 },
        group: 'Viajes',
      }),
    ];

    const payload = sanitizePayloadForPublicSharing(
      createDefaultNearbyFilters('nearby'),
      {
        mode: 'custom',
        selectedGroupKeys: ['viajes'],
        includeUngrouped: true,
        groupLabels: { viajes: 'Viajes' },
      },
      {
        geoArea: { lat: 40.4168, lng: -3.7038, radius: 500 },
      }
    );

    const fToken = await compressPayloadGzipBase64Url(encodePayloadToCompactJson(payload));
    renderApp(`/list?v=1&f=${fToken}`, notes);

    await waitFor(() => {
      expect(screen.getByTestId('nearby-shared-area-indicator')).toHaveTextContent('40.417, -3.704');
    });
    expect(screen.getByText('Madrid note')).toBeInTheDocument();
    expect(screen.queryByText('Montevideo note')).not.toBeInTheDocument();

    // Switch to Map View -> defaultCenter reflects shared area rather than device userLocation
    fireEvent.click(screen.getByTitle('Change View'));
    fireEvent.click(screen.getByRole('button', { name: 'Map View' }));
    expect(screen.getByTestId('map-view-canvas')).toHaveAttribute('data-center', '40.4168,-3.7038');
  });
});
