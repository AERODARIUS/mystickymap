import { getFunctions, httpsCallable } from 'firebase/functions';

export function getNoteLanguageTag(value?: string): string | undefined {
  if (!value?.trim()) return undefined;

  try {
    const locale = new Intl.Locale(value.trim().replace(/_/g, '-'));
    return ['und', 'mul', 'zxx'].includes(locale.language) ? undefined : locale.baseName;
  } catch {
    return undefined;
  }
}

function getTranslationLanguage(tag: string): string {
  const locale = new Intl.Locale(tag);
  if (locale.language === 'zh') {
    return locale.maximize().script === 'Hant' ? 'zh-TW' : 'zh-CN';
  }
  return locale.language;
}

export function getNoteTranslationLanguages(noteLanguage?: string) {
  if (typeof navigator === 'undefined') return undefined;

  const sourceTag = getNoteLanguageTag(noteLanguage);
  const targetTag = getNoteLanguageTag(navigator.language || navigator.languages?.[0]);
  if (!sourceTag || !targetTag) return undefined;

  const sourceLanguage = getTranslationLanguage(sourceTag);
  const targetLanguage = getTranslationLanguage(targetTag);
  if (sourceLanguage === targetLanguage) return undefined;

  return { sourceLanguage, targetLanguage };
}

interface TranslationRequest {
  text: string;
  sourceLanguage: string;
  targetLanguage: string;
}

export async function translateNoteText(text: string, sourceLanguage: string, targetLanguage: string) {
  const translate = httpsCallable<TranslationRequest, { text: string }>(
    getFunctions(),
    'translateNoteText',
    { timeout: 25_000 },
  );
  const { data } = await translate({ text, sourceLanguage, targetLanguage });
  if (typeof data?.text !== 'string' || !data.text.trim()) {
    throw new Error('Empty note translation');
  }
  return data;
}
