import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { User } from 'firebase/auth';
import { Timestamp } from 'firebase/firestore';
import { CustomMap, Note } from '../../types';
import { NavigationUI } from '../NavigationUI';
import { NoteCreator } from '../NoteCreator';
import { MyMapsView } from '../MyMapsView';
import { EmbedMapView } from '../EmbedMapView';

const mockGetDoc = vi.fn();
const mockGetDocs = vi.fn();
const mockOnSnapshot = vi.fn();
const mockCheckAndRecordEmbedLoad = vi.fn();

vi.mock('../../firebase', () => ({
  db: { _mock: true },
  auth: {
    currentUser: {
      uid: 'owner-1',
      displayName: 'Owner',
      emailVerified: true,
    },
  },
  handleFirestoreError: vi.fn(),
  OperationType: { CREATE: 'create', UPDATE: 'update', DELETE: 'delete', LIST: 'list', GET: 'get', WRITE: 'write' },
  serverTimestamp: () => ({ _type: 'serverTimestamp' }),
  logAnalyticsEvent: vi.fn(),
}));

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore');
  return {
    ...actual,
    doc: (...args: unknown[]) => ({ path: args.slice(1).join('/') }),
    collection: (...args: unknown[]) => ({ path: args.slice(1).join('/') }),
    query: (...args: unknown[]) => ({ args }),
    where: (...args: unknown[]) => ({ where: args }),
    and: (...args: unknown[]) => ({ and: args }),
    or: (...args: unknown[]) => ({ or: args }),
    orderBy: (...args: unknown[]) => ({ orderBy: args }),
    getDoc: (...args: unknown[]) => mockGetDoc(...args),
    getDocs: (...args: unknown[]) => mockGetDocs(...args),
    onSnapshot: (...args: unknown[]) => mockOnSnapshot(...args),
  };
});

vi.mock('../../services/customMapsService', () => ({
  checkAndRecordEmbedLoad: (...args: unknown[]) => mockCheckAndRecordEmbedLoad(...args),
  createCustomMap: vi.fn().mockResolvedValue('new-map-id'),
  updateCustomMap: vi.fn().mockResolvedValue(undefined),
  deleteCustomMapAndDetachNotes: vi.fn().mockResolvedValue(undefined),
  saveNoteWithDestinations: vi.fn().mockResolvedValue('saved-note-id'),
}));

vi.mock('@vis.gl/react-google-maps', () => ({
  Map: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="mock-google-map">{children}</div>
  ),
  AdvancedMarker: ({
    children,
    onClick,
  }: {
    children?: React.ReactNode;
    onClick?: () => void;
  }) => (
    <div data-testid="mock-advanced-marker" onClick={onClick}>
      {children}
    </div>
  ),
  useMap: () => null,
}));

vi.mock('../../hooks/useFeatureFlags', () => ({
  useFeatureFlags: () => ({
    flags: {
      enableARView: true,
      enableQRScanner: true,
      enableAudioNotes: false,
      enableEmojiPins: true,
      maxNoteLength: 300,
    },
    loading: false,
  }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: string | { defaultValue?: string }) =>
      typeof opts === 'string' ? opts : opts?.defaultValue || key,
    i18n: { language: 'en' },
  }),
}));

const makeCustomMap = (overrides: Partial<CustomMap> = {}): CustomMap => ({
  id: 'map-1',
  ownerId: 'owner-1',
  ownerName: 'Owner',
  name: 'Our Locations',
  description: 'Branch offices',
  status: 'published',
  authorizedWebsites: ['mybusiness.com'],
  initialCenter: { lat: 40.7128, lng: -74.006 },
  initialZoom: 12,
  autoFitBounds: false,
  appearance: {
    theme: 'light',
    accentColor: '#0d9488',
  },
  capabilities: {
    search: true,
    groupFilters: true,
    notesList: true,
    geolocation: true,
    zoomControls: true,
  },
  includeCustomNotes: true,
  includePublicNotes: false,
  noteCount: 1,
  createdAt: Timestamp.fromMillis(1_700_000_000_000),
  updatedAt: Timestamp.fromMillis(1_700_000_000_000),
  ...overrides,
});

const makeNote = (overrides: Partial<Note> = {}): Note => ({
  id: 'note-1',
  type: 'text',
  content: 'Central branch open 9am-6pm',
  contentFormat: 'plain',
  location: { lat: 40.7128, lng: -74.006 },
  authorId: 'owner-1',
  authorName: 'Owner',
  privacy: 'public',
  moderationState: 'visible',
  expiresAt: null,
  createdAt: Timestamp.fromMillis(1_700_000_000_000),
  group: 'Stores',
  ...overrides,
});

describe('Custom Maps UI & Security Flow', () => {
  const originalTop = window.top;
  const originalReferrer = Object.getOwnPropertyDescriptor(document, 'referrer');

  beforeEach(() => {
    vi.clearAllMocks();
    mockOnSnapshot.mockImplementation((_q: unknown, cb: (snap: { docs: unknown[] }) => void) => {
      cb({ docs: [] });
      return () => {};
    });
    mockGetDocs.mockResolvedValue({ docs: [] });
    mockCheckAndRecordEmbedLoad.mockResolvedValue({ allowed: true });
  });

  afterEach(() => {
    cleanup();
    try {
      Object.defineProperty(window, 'top', {
        configurable: true,
        value: originalTop,
      });
    } catch {
      // Ignore if environment marks window.top non-configurable
    }
    if (originalReferrer) {
      Object.defineProperty(document, 'referrer', originalReferrer);
    }
  });

  it('NavigationUI hides My Maps from unauthenticated users and displays it when authenticated', () => {
    const baseProps: React.ComponentProps<typeof NavigationUI> = {
      user: null,
      view: 'map',
      isTrackingLocation: false,
      isPermissionDenied: false,
      isCreating: false,
      editingNote: null,
      placementStep: 'editing_content',
      draftLocation: null,
      draftColor: '#0d9488',
      draftEmoji: '📍',
      draftContent: '',
      draftContentFormat: 'markdown',
      draftLanguage: 'en',
      draftPrivacy: 'public',
      setView: vi.fn(),
      setIsTrackingLocation: vi.fn(),
      onStartCreate: vi.fn(),
      onCancelNoteFlow: vi.fn(),
      setDraftColor: vi.fn(),
      setDraftEmoji: vi.fn(),
      setDraftContent: vi.fn(),
      setDraftContentFormat: vi.fn(),
      setDraftLanguage: vi.fn(),
      setDraftPrivacy: vi.fn(),
      onProceedToPlacement: vi.fn(),
      handleLogin: vi.fn(),
      handleLogout: vi.fn(),
      heading: null,
      showMyMapsNav: true,
      onOpenMyMaps: vi.fn(),
    };

    const { rerender } = render(<NavigationUI {...baseProps} />);
    fireEvent.click(screen.getByTitle('nav.change_view'));
    expect(screen.queryByTestId('nav-my-maps-button')).not.toBeInTheDocument();

    rerender(<NavigationUI {...baseProps} user={{ uid: 'owner-1' } as User} />);
    expect(screen.getByTestId('nav-my-maps-button')).toBeInTheDocument();
  });

  it('NoteCreator defaults to embed-exclusive when created inside a custom map', async () => {
    const customMap = makeCustomMap();
    const { unmount } = render(
      <NoteCreator
        draftLocation={{ lat: 40.7, lng: -74.0 }}
        color="#0d9488"
        setColor={vi.fn()}
        emoji="📍"
        setEmoji={vi.fn()}
        customMaps={[customMap]}
        defaultExclusiveMapId="map-1"
      />
    );

    const section = await screen.findByTestId('publish-destinations-section');
    const checkboxes = section.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0].checked).toBe(false); // Public Spotheon map unchecked
    expect(checkboxes[1].checked).toBe(true); // Custom map checked
    expect(screen.getByText('Embed-exclusive')).toBeInTheDocument();

    unmount();

    render(
      <NoteCreator
        draftLocation={{ lat: 40.7, lng: -74.0 }}
        color="#0d9488"
        setColor={vi.fn()}
        emoji="📍"
        setEmoji={vi.fn()}
        customMaps={[customMap]}
      />
    );
    const publicSection = await screen.findByTestId('publish-destinations-section');
    const publicCheckboxes = publicSection.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(publicCheckboxes[0].checked).toBe(true);
    expect(publicCheckboxes[1].checked).toBe(false);
  });

  it('MyMapsView shows empty state and enforces per-user map limit', () => {
    const baseProps: React.ComponentProps<typeof MyMapsView> = {
      user: { uid: 'owner-1' } as User,
      maps: [],
      loading: false,
      error: null,
      ownerNotes: [],
      publicNotes: [],
      availableGroups: [],
      limits: {
        maxMapsPerUser: 1,
        maxNotesPerMap: 100,
        maxAuthorizedWebsitesPerMap: 3,
        monthlyLoadsPerUser: 250,
      },
      monthlyLoads: 10,
      isFeatureEnabled: true,
      selectedMapId: null,
      onSelectMapId: vi.fn(),
      userLocation: null,
      isEmailUnverified: false,
      onRequestVerifyEmail: vi.fn(),
      isMapUnavailable: true,
    };

    const { rerender } = render(<MyMapsView {...baseProps} />);
    expect(screen.getByTestId('my-maps-empty-state')).toBeInTheDocument();
    expect(screen.getByTestId('create-custom-map-button')).not.toBeDisabled();

    rerender(<MyMapsView {...baseProps} maps={[makeCustomMap()]} />);
    expect(screen.getByTestId('custom-map-card-map-1')).toBeInTheDocument();
    expect(screen.getByTestId('create-custom-map-button')).toBeDisabled();
  });

  it('EmbedMapView renders inline owner preview with mandatory attribution without consuming quota', () => {
    const map = makeCustomMap({ appearance: { theme: 'dark', accentColor: '#2563eb' } });
    const note = makeNote({ customMapIds: ['map-1'], publishToPublic: false });

    render(
      <EmbedMapView
        previewMap={map}
        previewNotes={[note]}
        isOwnerPreview
      />
    );

    const root = screen.getByTestId('embed-map-root');
    expect(root).toHaveAttribute('data-theme', 'dark');
    expect(screen.getByTestId('embed-powered-by-spotheon')).toBeInTheDocument();
    expect(screen.getByText('Owner preview · Does not use visitor quota')).toBeInTheDocument();
    expect(screen.getByText('1 notes')).toBeInTheDocument();
    expect(mockCheckAndRecordEmbedLoad).not.toHaveBeenCalled();
  });

  it('EmbedMapView blocks direct unframed access, unauthorized websites, draft maps, and over-quota embeds', async () => {
    // 1) Draft / unavailable map
    mockGetDoc.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'customMapSettings/global') {
        return { exists: () => true, data: () => ({ enabled: true }) };
      }
      return { exists: () => true, data: () => makeCustomMap({ status: 'draft' }) };
    });

    const { rerender } = render(<EmbedMapView mapId="map-1" />);
    expect(await screen.findByTestId('embed-blocked-unavailable')).toBeInTheDocument();

    // 2) Direct unframed access (window.self === window.top)
    mockGetDoc.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'customMapSettings/global') {
        return { exists: () => true, data: () => ({ enabled: true }) };
      }
      return { exists: () => true, data: () => makeCustomMap({ status: 'published' }) };
    });

    rerender(<EmbedMapView mapId="map-2" />);
    expect(await screen.findByTestId('embed-blocked-direct_access')).toBeInTheDocument();

    // 3) Framed from unauthorized website
    Object.defineProperty(window, 'top', { configurable: true, value: {} });
    Object.defineProperty(document, 'referrer', {
      configurable: true,
      value: 'https://untrusted-site.org/page',
    });

    rerender(<EmbedMapView mapId="map-3" />);
    expect(await screen.findByTestId('embed-blocked-unauthorized_website')).toBeInTheDocument();

    // 4) Framed from authorized website but over monthly quota
    Object.defineProperty(document, 'referrer', {
      configurable: true,
      value: 'https://www.mybusiness.com/locations',
    });
    mockCheckAndRecordEmbedLoad.mockResolvedValueOnce({ allowed: false, reason: 'quota_exceeded' });

    rerender(<EmbedMapView mapId="map-4" />);
    expect(await screen.findByTestId('embed-blocked-quota_exceeded')).toBeInTheDocument();

    // 5) Framed from authorized website with valid quota renders map & attribution
    mockCheckAndRecordEmbedLoad.mockResolvedValueOnce({ allowed: true });
    rerender(<EmbedMapView mapId="map-5" />);
    expect(await screen.findByTestId('embed-map-root')).toBeInTheDocument();
    expect(screen.getByTestId('embed-powered-by-spotheon')).toBeInTheDocument();
  });
});
