import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Timestamp } from 'firebase/firestore';
import { User } from 'firebase/auth';
import { AnchorView } from '../AnchorView';
import { GroupFilterProvider } from '../../context/GroupFilterContext';
import { Note } from '../../types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallbackOrOpts?: string | Record<string, unknown>) => {
      if (typeof fallbackOrOpts === 'string') return fallbackOrOpts;
      if (fallbackOrOpts && typeof fallbackOrOpts.defaultValue === 'string') {
        let out = fallbackOrOpts.defaultValue;
        for (const [k, v] of Object.entries(fallbackOrOpts)) {
          if (k !== 'defaultValue') {
            out = out.replace(`{{${k}}}`, String(v));
          }
        }
        return out;
      }
      const dict: Record<string, string> = {
        'anchor.title': 'Nearby Notes',
        'anchor.tab_nearby': 'Nearby',
        'anchor.tab_my_notes': 'My Notes',
        'anchor.search_placeholder': 'Search notes or authors...',
        'anchor.radius_label': 'Search Radius',
        'anchor.away': 'away',
        'anchor.no_notes': 'No notes found in this area...',
        'anchor.no_my_notes': "You haven't created any notes yet.",
        'anchor.audio_message': 'Audio Message',
        'creator.public': 'PUBLIC',
        'creator.private': 'PRIVATE',
      };
      return dict[key] || key;
    },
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
      enableModeration: false,
      maxNoteLength: 1000,
    },
    loading: false,
  }),
}));

vi.mock('../../firebase', () => ({
  db: { _mock: true },
  handleFirestoreError: vi.fn(),
  OperationType: { DELETE: 'delete' },
  logAnalyticsEvent: vi.fn(),
}));

const NOW = Date.now();

function makeNote(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    type: 'text',
    content: `Content ${id}`,
    contentFormat: 'plain',
    location: { lat: -34.9011, lng: -56.1645 },
    authorId: 'author-1',
    authorName: 'Alice',
    privacy: 'public',
    createdAt: Timestamp.fromMillis(NOW - 60 * 60 * 1000),
    color: '#0d9488',
    emoji: '📍',
    language: 'en-US',
    ...overrides,
  };
}

function renderAnchor(notes: Note[], myNotes: Note[] = [], user: User | null = null) {
  return render(
    <GroupFilterProvider notes={notes} myNotes={myNotes}>
      <AnchorView
        notes={notes}
        myNotes={myNotes}
        userLocation={{ lat: -34.9011, lng: -56.1645 }}
        user={user}
        setEditingNote={vi.fn()}
        onFocusNote={vi.fn()}
        copyToClipboard={vi.fn()}
        copyStatus={null}
        onGenerateQRCode={vi.fn()}
        onShowComments={vi.fn()}
        onReportNote={vi.fn()}
      />
    </GroupFilterProvider>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('AnchorView progressive multi-field filters and sorting', () => {
  it('opens Filters sheet, filters across author, language, color, emoji, type, and dismisses via active filter chips', () => {
    const notes: Note[] = [
      makeNote('n1', {
        content: 'Coffee meetup',
        authorId: 'u1',
        authorName: 'Alice',
        language: 'es-ES',
        color: '#3b82f6',
        emoji: '☕',
        type: 'text',
        contentFormat: 'markdown',
        location: { lat: -34.9011, lng: -56.1645 },
      }),
      makeNote('n2', {
        content: 'Street music',
        authorId: 'u2',
        authorName: 'Bob',
        language: 'en-US',
        color: '#ef4444',
        emoji: '🎵',
        type: 'audio',
        contentFormat: 'plain',
        location: { lat: -34.902, lng: -56.1645 },
      }),
    ];

    renderAnchor(notes);

    expect(screen.getByTestId('nearby-results-count')).toHaveTextContent('2 notes');
    expect(screen.getByText('Coffee meetup')).toBeInTheDocument();
    expect(screen.getByText('Audio Message')).toBeInTheDocument();

    // Open Filters dialog
    fireEvent.click(screen.getByTestId('nearby-more-filters-button'));
    const dialog = screen.getByTestId('nearby-filters-dialog');

    // Filter by language Español, color Blue, emoji ☕, type Text
    fireEvent.click(within(dialog).getByRole('button', { name: /Español/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Blue/i }));
    fireEvent.click(within(within(dialog).getByTestId('emoji-filter-list')).getByRole('button', { name: /☕/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Text' }));

    const applyBtn = within(dialog).getByTestId('nearby-filters-apply-button');
    expect(applyBtn).toHaveTextContent('Show 1 note');
    fireEvent.click(applyBtn);

    expect(screen.queryByTestId('nearby-filters-dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('nearby-extra-filters-badge')).toHaveTextContent('4');
    expect(screen.getByTestId('nearby-results-count')).toHaveTextContent('1 note');
    expect(screen.getByText('Coffee meetup')).toBeInTheDocument();
    expect(screen.queryByText('Audio Message')).not.toBeInTheDocument();

    // Dismissing active filter chips restores all notes
    const strip = screen.getByTestId('nearby-active-filters-strip');
    fireEvent.click(within(strip).getByRole('button', { name: /Language: Español/i }));
    fireEvent.click(within(strip).getByRole('button', { name: /Pin color: Blue/i }));
    fireEvent.click(within(strip).getByRole('button', { name: /Pin emoji: ☕/i }));
    fireEvent.click(within(strip).getByRole('button', { name: /Note type: Text/i }));

    expect(screen.getByTestId('nearby-results-count')).toHaveTextContent('2 notes');
    expect(screen.getByText('Audio Message')).toBeInTheDocument();
  });

  it('supports sorting and My Notes visibility/expiration filtering with clean empty-filter reset', () => {
    const user = { uid: 'me-1', displayName: 'Me' } as User;
    const myActivePrivate = makeNote('mine-1', {
      content: 'Private active',
      authorId: 'me-1',
      authorName: 'Me',
      privacy: 'private',
      createdAt: Timestamp.fromMillis(NOW - 10_000),
      expiresAt: null,
    });
    const myExpiredPublic = makeNote('mine-2', {
      content: 'Public expired',
      authorId: 'me-1',
      authorName: 'Me',
      privacy: 'public',
      createdAt: Timestamp.fromMillis(NOW - 100_000),
      expiresAt: Timestamp.fromMillis(NOW - 5000),
    });

    renderAnchor([myActivePrivate], [myActivePrivate, myExpiredPublic], user);

    // Switch to My Notes tab
    fireEvent.click(screen.getByRole('tab', { name: /My Notes/i }));
    expect(screen.getByText('Private active')).toBeInTheDocument();
    expect(screen.getByText('Public expired')).toBeInTheDocument();

    // Open Filters -> select Expired + Private (impossible combination)
    fireEvent.click(screen.getByTestId('nearby-more-filters-button'));
    const dialog = screen.getByTestId('nearby-filters-dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Expired' }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Private/i }));
    expect(within(dialog).getByTestId('nearby-filters-apply-button')).toHaveTextContent('Show 0 notes');
    fireEvent.click(within(dialog).getByTestId('nearby-filters-apply-button'));

    expect(screen.getByText('No notes match your filters')).toBeInTheDocument();

    // Click Reset all in empty state
    fireEvent.click(screen.getAllByRole('button', { name: 'Reset all' })[0]);
    expect(screen.getByText('Private active')).toBeInTheDocument();
    expect(screen.getByText('Public expired')).toBeInTheDocument();

    // Sort oldest first -> Public expired appears before Private active
    fireEvent.change(screen.getByTestId('nearby-sort-select'), { target: { value: 'oldest' } });
    const items = screen.getAllByText(/Private active|Public expired/);
    expect(items[0]).toHaveTextContent('Public expired');
    expect(items[1]).toHaveTextContent('Private active');
  });

  it('includes Groups filtering inside Filter notes sheet and dismisses active group chip', () => {
    const notes: Note[] = [
      makeNote('g1', { content: 'Farmers market', group: 'Events' }),
      makeNote('g2', { content: 'City park bench' }),
    ];

    renderAnchor(notes);
    expect(screen.queryByTestId('nearby-group-filter-button')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('nearby-more-filters-button'));
    const dialog = screen.getByTestId('nearby-filters-dialog');
    const groupsSection = within(dialog).getByTestId('filters-groups-section');

    // Uncheck Ungrouped -> only Events remains
    fireEvent.click(within(groupsSection).getByLabelText(/Ungrouped/));
    expect(within(dialog).getByTestId('nearby-filters-apply-button')).toHaveTextContent('Show 1 note');
    fireEvent.click(within(dialog).getByTestId('nearby-filters-apply-button'));

    expect(screen.getByTestId('nearby-extra-filters-badge')).toHaveTextContent('1');
    expect(screen.getByText('Farmers market')).toBeInTheDocument();
    expect(screen.queryByText('City park bench')).not.toBeInTheDocument();

    const strip = screen.getByTestId('nearby-active-filters-strip');
    fireEvent.click(within(strip).getByRole('button', { name: /Groups: All except Ungrouped/i }));

    expect(screen.getByText('Farmers market')).toBeInTheDocument();
    expect(screen.getByText('City park bench')).toBeInTheDocument();
  });

  it('supports semantic emoji search, categories, selected chips, progressive disclosure, stable order, and zero nested scrolling', () => {
    const emojis = [
      '☕', '🎵', '📍', '🚀', '🌳', '🎨',
      '🍔', '⚽', '📚', '🎉', '💻', '🍕',
      '🚕', '🩺', '🏗️', '💳',
    ];
    const notes: Note[] = emojis.map((emoji, idx) =>
      makeNote(`emoji-${idx}`, {
        content: `Note ${idx}`,
        emoji,
      })
    );

    renderAnchor(notes);

    fireEvent.click(screen.getByTestId('nearby-more-filters-button'));
    const dialog = screen.getByTestId('nearby-filters-dialog');

    // Grid uses responsive CSS grid with NO nested scrolling
    const emojiList = within(dialog).getByTestId('emoji-filter-list');
    expect(emojiList).toHaveClass('grid');
    expect(emojiList).not.toHaveClass('overflow-x-auto');
    expect(emojiList).not.toHaveClass('overflow-y-auto');
    expect(emojiList).not.toHaveClass('max-h-36');

    // Progressive disclosure: 2 rows on desktop (12 items) + Show all (16)
    const initialButtons = within(emojiList).getAllByRole('button');
    expect(initialButtons).toHaveLength(12);
    expect(initialButtons[0]).not.toHaveAttribute('title');
    expect(initialButtons[0].textContent).toBe('📍1');
    const toggleBtn = within(dialog).getByTestId('toggle-emoji-grid-button');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(toggleBtn).toHaveTextContent('Show all (16)');

    // Expand to show all 16 and verify Show less
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(toggleBtn).toHaveTextContent('Show less');
    expect(within(emojiList).getAllByRole('button')).toHaveLength(16);

    // Collapse back to 12
    fireEvent.click(toggleBtn);
    expect(within(emojiList).getAllByRole('button')).toHaveLength(12);

    // Selecting a visible emoji later in the list keeps its grid order stable and displays a removable chip
    fireEvent.click(within(emojiList).getByRole('button', { name: /☕/ }));
    expect(within(dialog).getByTestId('emoji-selected-count')).toHaveTextContent('1 selected');
    const selectedChips = within(dialog).getByTestId('selected-emojis-list');
    expect(within(selectedChips).getByRole('button', { name: /☕/ })).toBeInTheDocument();
    // Order in the grid is NOT rearranged on selection (📍 stays first)
    expect(within(emojiList).getAllByRole('button')[0]).toHaveAttribute(
      'aria-label',
      expect.stringContaining('📍')
    );

    // Semantic search auto-expands results without modifying active filters and hides Show all
    const searchInput = within(dialog).getByTestId('emoji-search-input');
    fireEvent.change(searchInput, { target: { value: 'Programador' } });
    expect(within(dialog).queryByTestId('toggle-emoji-grid-button')).not.toBeInTheDocument();
    expect(within(emojiList).getByRole('button', { name: /💻/ })).toBeInTheDocument();
    expect(within(dialog).getByTestId('emoji-match-count')).toHaveTextContent('1 emoji');
    // Selected chip remains visible during search
    expect(within(within(dialog).getByTestId('selected-emojis-list')).getByRole('button', { name: /☕/ })).toBeInTheDocument();

    // Empty search state + clear search restores collapsed state
    fireEvent.change(searchInput, { target: { value: 'zzzznonexistent' } });
    expect(within(dialog).getByTestId('emoji-empty-state')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByTestId('clear-emoji-search-button'));
    expect(within(dialog).getByTestId('toggle-emoji-grid-button')).toHaveAttribute('aria-expanded', 'false');

    // Category filtering preserves selection and works with search
    const categoryBar = within(dialog).getByTestId('emoji-category-bar');
    fireEvent.click(within(categoryBar).getByRole('button', { name: 'Food' }));
    expect(within(emojiList).getByRole('button', { name: /🍕/ })).toBeInTheDocument();
    expect(within(emojiList).queryByRole('button', { name: /💻/ })).not.toBeInTheDocument();
    expect(within(dialog).getByTestId('emoji-selected-count')).toHaveTextContent('1 selected');

    // Clear all clears emoji selections without resetting unrelated filters
    fireEvent.click(within(dialog).getByRole('button', { name: 'Text' }));
    fireEvent.click(within(dialog).getByTestId('clear-all-emojis-button'));
    expect(within(dialog).queryByTestId('selected-emojis-list')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Text' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('exposes descriptive close button name on Filter notes dialog, preserves focus while open, and restores focus to Filters trigger on close', () => {
    const notes: Note[] = [makeNote('n1', { content: 'Sample note' })];
    renderAnchor(notes);

    const trigger = screen.getByTestId('nearby-more-filters-button');
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Filter notes' });
    const closeButton = within(dialog).getByRole('button', { name: 'Close filters' });
    expect(within(dialog).queryByRole('button', { name: 'Close group list' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(closeButton);

    // Interacting with a filter control while open should not steal focus back to closeButton
    const textBtn = within(dialog).getByRole('button', { name: 'Text' });
    textBtn.focus();
    fireEvent.click(textBtn);
    expect(document.activeElement).toBe(textBtn);

    // Closing the dialog returns focus to the Filters trigger
    closeButton.focus();
    fireEvent.click(closeButton);
    expect(screen.queryByRole('dialog', { name: 'Filter notes' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });
});

