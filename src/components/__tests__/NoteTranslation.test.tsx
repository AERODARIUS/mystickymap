import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { NoteTranslation } from '../NoteTranslation';
import { RichTextViewer } from '../RichTextViewer';

const { translateNoteText } = vi.hoisted(() => ({
  translateNoteText: vi.fn<(
    text: string,
    sourceLanguage: string,
    targetLanguage: string
  ) => Promise<{ text: string }>>(),
}));

vi.mock('../../lib/noteTranslation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/noteTranslation')>()),
  translateNoteText,
}));

const translateButtonLabel = /^Translate to Spanish\b/i;

beforeEach(async () => {
  await i18n.changeLanguage('en');
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('es');
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US', 'fr-FR']);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  translateNoteText.mockReset();
});

describe('NoteTranslation', () => {
  it.each([
    { language: 'es-ES', content: 'Nos vemos mañana' },
    { language: undefined, content: 'Bonjour' },
    { language: '???', content: 'Bonjour' },
    { language: 'fr', content: ' \n ' },
  ])('skips notes without a distinct known language and readable text ($language)', (props) => {
    render(<NoteTranslation {...props} />);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(translateNoteText).not.toHaveBeenCalled();
  });

  it('translates on demand to the browser language and keeps the formatted original visible', async () => {
    const content = '## Bonjour **tout le monde**\n\nVoir [la carte](https://spotheon.app).';
    translateNoteText.mockResolvedValueOnce({ text: 'Hola a todos. Ver el mapa.' });

    render(
      <>
        <RichTextViewer content={content} contentFormat="markdown" />
        <NoteTranslation content={content} contentFormat="markdown" language="fr" />
      </>
    );

    expect(translateNoteText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: translateButtonLabel }));

    const translated = await screen.findByText('Hola a todos. Ver el mapa.');
    expect(translated.closest('[lang]')).toHaveAttribute('lang', 'es-x-mtfrom-fr');
    expect(translateNoteText.mock.calls[0]?.slice(0, 3)).toEqual([
      'Bonjour tout le monde\n\nVoir la carte.', 'fr', 'es',
    ]);
    expect(screen.getByText('Machine translation')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Bonjour tout le monde' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'la carte' })).toHaveAttribute('href', 'https://spotheon.app');

    fireEvent.click(screen.getByRole('button', { name: 'Hide translation' }));

    expect(screen.queryByText('Hola a todos. Ver el mapa.')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Bonjour tout le monde' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: translateButtonLabel }));
    expect(screen.getByText('Hola a todos. Ver el mapa.')).toBeInTheDocument();
    expect(translateNoteText).toHaveBeenCalledTimes(1);
  });

  it('announces a failed request and allows a retry', async () => {
    translateNoteText.mockRejectedValueOnce(new Error('service unavailable'));
    translateNoteText.mockResolvedValueOnce({ text: 'Hola' });
    render(<NoteTranslation content="Bonjour" language="fr" />);

    fireEvent.click(screen.getByRole('button', { name: translateButtonLabel }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(i18n.t('note_translation.error'));
    });
    fireEvent.click(screen.getByRole('button', { name: translateButtonLabel }));

    expect(await screen.findByText('Hola')).toBeInTheDocument();
    expect(translateNoteText).toHaveBeenCalledTimes(2);
  });

  it('ignores a late translation after the displayed note changes', async () => {
    let resolvePrevious!: (result: { text: string }) => void;
    const previous = new Promise<{ text: string }>((resolve) => {
      resolvePrevious = resolve;
    });
    translateNoteText.mockReturnValueOnce(previous);
    translateNoteText.mockResolvedValueOnce({ text: 'Cerrado' });
    const { rerender } = render(<NoteTranslation content="Ouvert" language="fr" />);

    fireEvent.click(screen.getByRole('button', { name: translateButtonLabel }));
    rerender(<NoteTranslation content="Fermé" language="fr" />);
    fireEvent.click(screen.getByRole('button', { name: translateButtonLabel }));
    expect(await screen.findByText('Cerrado')).toBeInTheDocument();

    await act(async () => {
      resolvePrevious({ text: 'Abierto' });
    });

    expect(screen.queryByText('Abierto')).not.toBeInTheDocument();
    expect(screen.getByText('Cerrado')).toBeInTheDocument();
  });
});
