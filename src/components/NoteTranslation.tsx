import { useId, useState } from 'react';
import { Languages } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getNoteLanguageTag, getNoteTranslationLanguages, translateNoteText } from '../lib/noteTranslation';
import { markdownToPlainText } from '../lib/richText';
import type { ContentFormat, NotePrivacy } from '../types';
import { RichTextViewer, type RichTextViewerProps } from './RichTextViewer';

export function NoteContent({
  language,
  noteId,
  privacy,
  ...viewer
}: RichTextViewerProps & {
  language?: string;
  noteId?: string;
  privacy?: NotePrivacy | string;
}) {
  return (
    <>
      <RichTextViewer {...viewer} lang={getNoteLanguageTag(language)} />
      <NoteTranslation
        noteId={noteId}
        privacy={privacy}
        content={viewer.content}
        contentFormat={viewer.contentFormat}
        language={language}
        tone={viewer.tone}
      />
    </>
  );
}

interface NoteTranslationProps {
  noteId?: string;
  privacy?: NotePrivacy | string;
  content: string;
  contentFormat?: ContentFormat;
  language?: string;
  tone?: 'light' | 'dark';
}

interface TranslationControlProps {
  noteId?: string;
  privacy?: NotePrivacy | string;
  text: string;
  sourceLanguage: string;
  targetLanguage: string;
  tone?: NoteTranslationProps['tone'];
}

export function NoteTranslation({
  noteId,
  privacy,
  content,
  contentFormat,
  language,
  tone,
}: NoteTranslationProps) {
  const languages = getNoteTranslationLanguages(language);
  if (!languages || !content.trim()) return null;

  const text = markdownToPlainText(content, contentFormat).trim();
  if (!text) return null;

  // Reset the result and any in-flight UI state when a view switches notes or languages.
  return (
    <TranslationControl
      key={JSON.stringify([languages.sourceLanguage, languages.targetLanguage, noteId ?? '', text])}
      noteId={noteId}
      privacy={privacy}
      text={text}
      tone={tone}
      {...languages}
    />
  );
}

function TranslationControl({
  noteId,
  privacy,
  text,
  sourceLanguage,
  targetLanguage,
  tone,
}: TranslationControlProps) {
  const { t, i18n } = useTranslation();
  const panelId = useId();
  const [translatedText, setTranslatedText] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const languageName = new Intl.DisplayNames([i18n?.resolvedLanguage || i18n?.language || 'en'], { type: 'language' })
    .of(targetLanguage) || targetLanguage;

  const handleTranslate = async () => {
    if (status === 'loading') return;
    if (translatedText) {
      setExpanded(!expanded);
      return;
    }

    setStatus('loading');
    try {
      const result =
        noteId !== undefined || privacy !== undefined
          ? await translateNoteText(text, sourceLanguage, targetLanguage, { noteId, privacy })
          : await translateNoteText(text, sourceLanguage, targetLanguage);
      setTranslatedText(result.text);
      setExpanded(true);
      setStatus('idle');
    } catch {
      setStatus('error');
    }
  };

  return (
    <div className={`mt-1 text-sm font-normal ${tone === 'dark' ? 'text-white' : 'text-stone-700'}`}>
      <button
        type="button"
        className={`inline-flex min-h-8 min-w-8 items-center gap-1.5 rounded-md px-1.5 text-xs font-semibold underline-offset-2 hover:underline aria-disabled:opacity-70 ${tone === 'dark' ? 'text-white' : 'text-teal-800'}`}
        aria-controls={panelId}
        aria-expanded={expanded}
        aria-disabled={status === 'loading'}
        onClick={() => void handleTranslate()}
      >
        <Languages className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {expanded ? t('note_translation.hide') : t('note_translation.translate', { language: languageName })}
      </button>
      {status === 'loading' && <span className="ml-1 text-xs">{t('note_translation.loading')}</span>}
      <div role="status" className={status === 'error' ? 'mb-1 text-xs' : 'sr-only'}>
        {status === 'error' ? t('note_translation.error') : expanded ? t('note_translation.ready') : ''}
      </div>
      <div id={panelId} hidden={!expanded} className="mt-1.5 border-s-2 border-current ps-3">
        {expanded && (
          <>
            <p className="text-xs font-semibold">{t('note_translation.machine')}</p>
            <p lang={`${targetLanguage}-x-mtfrom-${sourceLanguage}`} dir="auto" className="my-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {translatedText}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <a href="https://translate.google.com/" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center rounded-sm bg-white p-1">
                <img
                  src="/assets/google-translate-attribution.png"
                  alt={t('note_translation.attribution')}
                  width={176}
                  height={16}
                />
              </a>
              <a href="https://docs.cloud.google.com/translate/attribution#disclaimer" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center underline">
                {t('note_translation.disclaimer')}
              </a>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
