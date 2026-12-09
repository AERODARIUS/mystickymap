import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { Timestamp } from 'firebase/firestore';
import i18n from '../../i18n';
import { AnchorView } from '../AnchorView';
import { GroupFilterProvider } from '../../context/GroupFilterContext';
import { Note } from '../../types';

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

const SAMPLE_NOTES: Note[] = [
  {
    id: 'n1',
    type: 'text',
    content: 'Sample nearby note',
    contentFormat: 'plain',
    location: { lat: -34.9011, lng: -56.1645 },
    authorId: 'author-1',
    authorName: 'Alice',
    privacy: 'public',
    createdAt: Timestamp.fromMillis(Date.now() - 60_000),
    color: '#0d9488',
    emoji: '📍',
    language: 'en-US',
  },
];

function renderWithLocale() {
  return render(
    <I18nextProvider i18n={i18n}>
      <GroupFilterProvider notes={SAMPLE_NOTES} myNotes={[]}>
        <AnchorView
          notes={SAMPLE_NOTES}
          myNotes={[]}
          userLocation={{ lat: -34.9011, lng: -56.1645 }}
          user={null}
          setEditingNote={vi.fn()}
          onFocusNote={vi.fn()}
          copyToClipboard={vi.fn()}
          copyStatus={null}
          onGenerateQRCode={vi.fn()}
          onShowComments={vi.fn()}
          onReportNote={vi.fn()}
        />
      </GroupFilterProvider>
    </I18nextProvider>
  );
}

beforeEach(async () => {
  window.localStorage.clear();
  await i18n.changeLanguage('en');
});

afterEach(() => {
  cleanup();
});

describe('Nearby Notes Filters dialog accessibility', () => {
  it.each([
    { lng: 'en', heading: 'Filter notes', closeLabel: 'Close filters', groupCloseLabel: 'Close group list' },
    { lng: 'es', heading: 'Filtrar notas', closeLabel: 'Cerrar filtros', groupCloseLabel: 'Cerrar lista del grupo' },
    { lng: 'pt', heading: 'Filtrar notas', closeLabel: 'Fechar filtros', groupCloseLabel: 'Fechar lista do grupo' },
    { lng: 'fr', heading: 'Filtrer les notes', closeLabel: 'Fermer les filtres', groupCloseLabel: 'Fermer la liste du groupe' },
  ])(
    'exposes localized close button label ($lng) and returns focus to Filters trigger on close',
    async ({ lng, heading, closeLabel, groupCloseLabel }) => {
      await i18n.changeLanguage(lng);
      renderWithLocale();

      const trigger = screen.getByTestId('nearby-more-filters-button');
      trigger.focus();
      fireEvent.click(trigger);

      const dialog = screen.getByRole('dialog', { name: heading });
      expect(within(dialog).getByRole('heading', { name: heading })).toBeInTheDocument();

      const closeButton = within(dialog).getByRole('button', { name: closeLabel });
      expect(closeButton).toBeInTheDocument();
      expect(within(dialog).queryByRole('button', { name: groupCloseLabel })).not.toBeInTheDocument();
      expect(document.activeElement).toBe(closeButton);

      fireEvent.click(closeButton);

      expect(screen.queryByRole('dialog', { name: heading })).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);
    }
  );
});
