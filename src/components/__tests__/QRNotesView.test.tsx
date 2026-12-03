import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Timestamp } from 'firebase/firestore';
import { QRNotesView } from '../QRNotesView';
import { Note } from '../../types';

let capturedDecodeCallback: ((decodedText: string) => Promise<void> | void) | null = null;
const mockStart = vi.fn(
  async (
    _camera: unknown,
    _config: unknown,
    onSuccess: (decodedText: string) => Promise<void> | void
  ) => {
    capturedDecodeCallback = onSuccess;
  }
);
const mockPause = vi.fn();
const mockResume = vi.fn();
const mockStop = vi.fn(async () => undefined);
const mockGetState = vi.fn(() => 2);

vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class MockHtml5Qrcode {
    isScanning = true;
    start = mockStart;
    pause = mockPause;
    resume = mockResume;
    stop = mockStop;
    getState = mockGetState;
    getRunningTrackCapabilities = () => ({});
    applyVideoConstraints = vi.fn();
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback || key,
    i18n: { language: 'en-US' },
  }),
}));

vi.mock('../../hooks/useFeatureFlags', () => ({
  useFeatureFlags: () => ({
    flags: {
      enableARView: true,
      enableAudioNotes: true,
      enableEmojiPins: true,
      enableQRScanner: true,
      enableComments: true,
      enableModeration: true,
      maxNoteLength: 1000,
    },
    loading: false,
  }),
}));

vi.mock('../../firebase', () => ({
  db: { _mock: true },
  logAnalyticsEvent: vi.fn(),
}));

describe('QRNotesView responsive scanned note screen', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    vi.clearAllMocks();
    capturedDecodeCallback = null;
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
  });

  it('opens scanned QR note full-screen on small resolutions (< 640px) and closes via close button', async () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        matches: query === '(max-width: 639px)',
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: () => true,
      })),
    });

    const scannedNote: Note = {
      id: 'qr-note-123',
      type: 'text',
      content: 'Scanned mobile QR note',
      contentFormat: 'plain',
      location: { lat: -34.9, lng: -56.16 },
      authorId: 'user-2',
      authorName: 'Scanner Explorer',
      privacy: 'public',
      createdAt: Timestamp.fromMillis(1_700_000_000_000),
      color: '#0d9488',
    };

    const onShowComments = vi.fn();
    const { container } = render(
      <QRNotesView
        notes={[scannedNote]}
        user={null}
        copyToClipboard={vi.fn()}
        copyStatus={null}
        onShowComments={onShowComments}
        onReportNote={vi.fn()}
      />
    );

    await waitFor(() => expect(capturedDecodeCallback).not.toBeNull());

    await act(async () => {
      await capturedDecodeCallback?.('qr-note-123');
    });

    const view = screen.getByTestId('qr-scanned-note-view');
    expect(view).toHaveClass('fixed', 'inset-0', 'z-[90]', 'h-[100dvh]', 'w-full');
    expect(view.parentElement).toBe(document.body);
    expect(container.contains(view)).toBe(false);
    expect(within(view).getByText('Scanned mobile QR note')).toBeInTheDocument();

    fireEvent.click(within(view).getByTitle('comments.reply'));
    expect(onShowComments).toHaveBeenCalledWith(scannedNote);

    fireEvent.click(within(view).getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByTestId('qr-scanned-note-view')).not.toBeInTheDocument();
    });
  });
});
