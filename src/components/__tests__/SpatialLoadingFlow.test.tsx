import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { Timestamp } from 'firebase/firestore';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Note } from '../../types';

const mockFitBounds = vi.fn();
const mockSetZoom = vi.fn();
const mockSetCenter = vi.fn();
const mockPanTo = vi.fn();

vi.mock('@vis.gl/react-google-maps', () => ({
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
  InfoWindow: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="mock-info-window">{children}</div>
  ),
  useMap: () => ({
    fitBounds: mockFitBounds,
    setZoom: mockSetZoom,
    setCenter: mockSetCenter,
    panTo: mockPanTo,
    getZoom: () => 8,
    getBounds: () => null,
  }),
}));

vi.mock('../../firebase', () => ({
  auth: { currentUser: null },
  db: {},
  handleFirestoreError: vi.fn(),
  OperationType: {
    DELETE: 'delete',
    GET: 'get',
    LIST: 'list',
    UPDATE: 'update',
    CREATE: 'create',
    WRITE: 'write',
  },
  logAnalyticsEvent: vi.fn(),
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
      enableSpatialLoading: true,
    },
    loading: false,
  }),
}));

vi.mock('../../hooks/useIsSmallScreen', () => ({
  useIsSmallScreen: () => false,
}));

vi.mock('../../hooks/useMapViewport', () => ({
  useMapViewport: () => ({
    zoom: 15,
    bounds: null,
  }),
}));

vi.mock('../../context/SpatialNotesContext', () => ({
  useSpatialNotesOptional: () => null,
}));

vi.mock('../../components/NoteTranslation', () => ({
  NoteContent: ({ note }: { note?: Note; content?: string }) => (
    <div>{note?.content ?? ''}</div>
  ),
  NoteTranslation: () => null,
}));

vi.mock('../../components/SpeechButton', () => ({
  SpeechButton: () => null,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      key: string,
      fallbackOrOpts?: string | Record<string, unknown>,
      maybeOpts?: Record<string, unknown>
    ) => {
      const defaults: Record<string, string> = {
        'spatial.load_more': 'Load more notes',
        'spatial.loading_more': 'Loading more...',
        'spatial.load_more_my_notes': 'Load older personal notes',
        'spatial.partial_dense_notice':
          'Showing loaded area ({{loaded}}/{{total}} regions). Load more if notes are missing.',
        'anchor.nearby': 'Nearby',
        'anchor.my_notes': 'My Notes',
      };
      const raw =
        typeof fallbackOrOpts === 'string' ? fallbackOrOpts : defaults[key] ?? key;
      const opts =
        typeof fallbackOrOpts === 'object' && fallbackOrOpts !== null
          ? fallbackOrOpts
          : maybeOpts;
      if (!opts) return raw;
      return raw.replace(/\{\{(\w+)\}\}/g, (_, k) => String(opts[k] ?? ''));
    },
  }),
}));

import { GroupFilterProvider } from '../../context/GroupFilterContext';
import { MapMarkers } from '../MapMarkers';
import { AnchorView } from '../AnchorView';

function ControlledMapMarkersHarness({
  notes,
  isSpatialClustersMode,
  spatialOffline = false,
  spatialFailed = false,
  onRetrySpatial,
  onEnsureNoteDetail,
}: {
  notes: Note[];
  isSpatialClustersMode: boolean;
  spatialOffline?: boolean;
  spatialFailed?: boolean;
  onRetrySpatial: () => void;
  onEnsureNoteDetail: (noteId: string) => Promise<Note | null>;
}) {
  const [selectedNote, setSelectedNote] = useState<Note | null>(null);
  return (
    <GroupFilterProvider notes={notes}>
      <MapMarkers
        user={null}
        notes={notes}
        userLocation={null}
        isCreating={false}
        editingNote={null}
        draftLocation={null}
        draftColor="#fef08a"
        draftEmoji="📍"
        selectedNote={selectedNote}
        copyStatus={null}
        setDraftLocation={vi.fn()}
        setSelectedNote={setSelectedNote}
        setEditingNote={vi.fn()}
        copyToClipboard={vi.fn()}
        onGenerateQRCode={vi.fn()}
        onShowComments={vi.fn()}
        onReportNote={vi.fn()}
        isSpatialClustersMode={isSpatialClustersMode}
        spatialClusterCells={[
          {
            cellKey: 'z8_88_154',
            z: 8,
            x: 88,
            y: 154,
            count: 42,
            latSum: -34.905 * 42,
            lngSum: -56.186 * 42,
            centroid: { lat: -34.905, lng: -56.186 },
            bounds: { north: -34.3, south: -35.3, east: -55.5, west: -56.9 },
          },
        ]}
        spatialOffline={spatialOffline}
        spatialFailed={spatialFailed}
        onRetrySpatial={onRetrySpatial}
        onEnsureNoteDetail={onEnsureNoteDetail}
      />
    </GroupFilterProvider>
  );
}

describe('SpatialLoadingFlow UI states', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders coarse spatial clusters without fine pins, displays retry/offline banners, and lazy-hydrates partial pins on select', async () => {
    const onRetrySpatial = vi.fn();
    const onEnsureNoteDetail = vi.fn().mockResolvedValue(null);

    const partialPin: Note = {
      id: 'partial-1',
      type: 'text',
      content: 'Short preview…',
      authorId: 'u1',
      authorName: 'Alice',
      location: { lat: -34.905, lng: -56.186 },
      privacy: 'public',
      createdAt: Timestamp.fromMillis(Date.now()),
      expiresAt: null,
      isPartialBody: true,
    };

    const { rerender } = render(
      <ControlledMapMarkersHarness
        notes={[partialPin]}
        isSpatialClustersMode={true}
        spatialOffline={true}
        spatialFailed={true}
        onRetrySpatial={onRetrySpatial}
        onEnsureNoteDetail={onEnsureNoteDetail}
      />
    );

    // Coarse cluster badge shows server count and suppresses individual fine pin
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.queryByText(/Zoom in to view individual notes/)).not.toBeInTheDocument();
    expect(screen.getByText(/You are offline\. Showing cached public notes/)).toBeInTheDocument();

    // Clicking coarse cluster zooms map into bounds
    fireEvent.click(screen.getByText('42'));
    expect(mockPanTo).toHaveBeenCalledTimes(1);
    expect(mockSetZoom).toHaveBeenCalledWith(10);

    // Online + failed state renders Retry button, fine pin selection triggers lazy full-note hydration
    rerender(
      <ControlledMapMarkersHarness
        notes={[partialPin]}
        isSpatialClustersMode={false}
        spatialOffline={false}
        spatialFailed={true}
        onRetrySpatial={onRetrySpatial}
        onEnsureNoteDetail={onEnsureNoteDetail}
      />
    );
    fireEvent.click(screen.getByText('Retry'));
    expect(onRetrySpatial).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('mock-advanced-marker'));
    await waitFor(() => {
      expect(onEnsureNoteDetail).toHaveBeenCalledWith('partial-1');
    });
  });

  it('shows partial dense-area controls and owner My Notes pagination in AnchorView', () => {
    const onLoadMoreNearby = vi.fn();
    const onLoadMoreMyNotes = vi.fn();

    const nearbyNote: Note = {
      id: 'n-near',
      type: 'text',
      content: 'Nearby hello',
      authorId: 'u1',
      authorName: 'Bob',
      location: { lat: -34.905, lng: -56.186 },
      privacy: 'public',
      createdAt: Timestamp.fromMillis(Date.now()),
      expiresAt: null,
    };

    render(
      <GroupFilterProvider notes={[nearbyNote]}>
        <AnchorView
          notes={[nearbyNote]}
          myNotes={[nearbyNote]}
          userLocation={{ lat: -34.905, lng: -56.186 }}
          user={{ uid: 'u1' } as never}
          setEditingNote={vi.fn()}
          onFocusNote={vi.fn()}
          copyToClipboard={vi.fn()}
          copyStatus={null}
          onGenerateQRCode={vi.fn()}
          onShowComments={vi.fn()}
          onReportNote={vi.fn()}
          isSpatialEnabled={true}
          nearbyScope={{
            notes: [nearbyNote],
            clusterCells: [],
            mode: 'pins',
            loading: false,
            isPartial: true,
            truncatedByBudget: false,
            error: null,
            offline: false,
            totalCoveredCells: 9,
            loadedCells: 9,
            failedCells: 0,
          }}
          onLoadMoreNearby={onLoadMoreNearby}
          hasMoreMyNotes={true}
          onLoadMoreMyNotes={onLoadMoreMyNotes}
        />
      </GroupFilterProvider>
    );

    expect(screen.getByText(/Showing initial notes for busy areas\./)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Load more notes'));
    expect(onLoadMoreNearby).toHaveBeenCalledTimes(1);

    // Switch to My Notes tab -> shows personal pagination button
    fireEvent.click(screen.getByRole('tab', { name: /anchor\.tab_my_notes/i }));
    const myNotesBtn = screen.getByTestId('load-more-my-notes-button');
    fireEvent.click(myNotesBtn);
    expect(onLoadMoreMyNotes).toHaveBeenCalledTimes(1);
  });
});
