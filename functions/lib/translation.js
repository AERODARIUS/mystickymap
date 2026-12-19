"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.translateNoteText = void 0;
const app_1 = require("firebase-admin/app");
const logger_1 = require("firebase-functions/logger");
const https_1 = require("firebase-functions/v2/https");
const MAX_NOTE_TEXT_LENGTH = 4000;
const PROVIDER_TIMEOUT_MS = 12000;
const LANGUAGE_TAG = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?$/i;
function validateLanguage(value) {
    if (typeof value === 'string' && LANGUAGE_TAG.test(value)) {
        return new Intl.Locale(value).baseName;
    }
    return undefined;
}
exports.translateNoteText = (0, https_1.onCall)({
    enforceAppCheck: process.env.FUNCTIONS_EMULATOR !== 'true',
    memory: '256MiB',
    minInstances: 0,
    maxInstances: 3,
    concurrency: 10,
    timeoutSeconds: 20,
}, async ({ data }) => {
    const input = data;
    const text = input?.text;
    const sourceLanguageCode = validateLanguage(input?.sourceLanguage);
    const targetLanguageCode = validateLanguage(input?.targetLanguage);
    if (typeof text !== 'string' || text.length > MAX_NOTE_TEXT_LENGTH || !text.trim()) {
        throw new https_1.HttpsError('invalid-argument', 'Provide non-empty note text within the supported length.');
    }
    if (!sourceLanguageCode || !targetLanguageCode || sourceLanguageCode === targetLanguageCode) {
        throw new https_1.HttpsError('invalid-argument', 'Provide two different valid language codes.');
    }
    const projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || (0, app_1.getApp)().options.projectId;
    if (!projectId) {
        (0, logger_1.warn)('Cloud Translation project is unavailable');
        throw new https_1.HttpsError('unavailable', 'Translation is currently unavailable.');
    }
    try {
        const { access_token } = await (0, app_1.applicationDefault)().getAccessToken();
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
            const result = await response.json();
            const translatedText = result.translations?.[0]?.translatedText;
            if (typeof translatedText === 'string' && translatedText.trim()) {
                return { text: translatedText };
            }
        }
        (0, logger_1.warn)('Cloud Translation returned no usable translation', { httpStatus: response.status });
    }
    catch {
        (0, logger_1.warn)('Cloud Translation request failed');
    }
    throw new https_1.HttpsError('unavailable', 'Translation is currently unavailable.');
});
//# sourceMappingURL=translation.js.map