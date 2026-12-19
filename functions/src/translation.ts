import { applicationDefault, getApp } from 'firebase-admin/app';
import { warn } from 'firebase-functions/logger';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

const MAX_NOTE_TEXT_LENGTH = 4_000;
const PROVIDER_TIMEOUT_MS = 12_000;
const LANGUAGE_TAG = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?$/i;

function validateLanguage(value: unknown): string | undefined {
  if (typeof value === 'string' && LANGUAGE_TAG.test(value)) {
    return new Intl.Locale(value).baseName;
  }
  return undefined;
}

export const translateNoteText = onCall<unknown>(
  {
    enforceAppCheck: process.env.FUNCTIONS_EMULATOR !== 'true',
    memory: '256MiB',
    minInstances: 0,
    maxInstances: 3,
    concurrency: 10,
    timeoutSeconds: 20,
  },
  async ({ data }) => {
    const input = data as { text?: unknown; sourceLanguage?: unknown; targetLanguage?: unknown } | null;
    const text = input?.text;
    const sourceLanguageCode = validateLanguage(input?.sourceLanguage);
    const targetLanguageCode = validateLanguage(input?.targetLanguage);

    if (typeof text !== 'string' || text.length > MAX_NOTE_TEXT_LENGTH || !text.trim()) {
      throw new HttpsError('invalid-argument', 'Provide non-empty note text within the supported length.');
    }
    if (!sourceLanguageCode || !targetLanguageCode || sourceLanguageCode === targetLanguageCode) {
      throw new HttpsError('invalid-argument', 'Provide two different valid language codes.');
    }

    const projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || getApp().options.projectId;
    if (!projectId) {
      warn('Cloud Translation project is unavailable');
      throw new HttpsError('unavailable', 'Translation is currently unavailable.');
    }

    try {
      const { access_token } = await applicationDefault().getAccessToken();
      const parent = `projects/${encodeURIComponent(projectId)}/locations/global`;
      const response = await fetch(`https://translation.googleapis.com/v3/${parent}:translateText`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ contents: [text], sourceLanguageCode, targetLanguageCode, mimeType: 'text/plain' }),
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });

      if (response.ok) {
        const result = await response.json() as { translations?: Array<{ translatedText?: unknown }> };
        const translatedText = result.translations?.[0]?.translatedText;
        if (typeof translatedText === 'string' && translatedText.trim()) {
          return { text: translatedText };
        }
      }
      warn('Cloud Translation returned no usable translation', { httpStatus: response.status });
    } catch {
      warn('Cloud Translation request failed');
    }

    throw new HttpsError('unavailable', 'Translation is currently unavailable.');
  }
);
