# Spotheon Engineering & Localization Guardrails

Follow these rules on every change to Spotheon, especially when generating or modifying code in Google AI Studio.

## 1. Strict Multi-Language UI Policy (`en`, `es`, `pt`, `fr`)

- **Zero hardcoded UI copy**: Every user-visible string (headings, buttons, labels, placeholders, aria-labels, titles, empty states, validation errors, banners, and modal copy) **must** go through `react-i18next` (`useTranslation()` in React components or `i18n.t(...)` in shared helpers/non-hook modules).
- **Never mix languages**: Never write Spanish (or Portuguese/French) copy directly inside JSX, TypeScript helpers, or `defaultValue` fallbacks. Every `defaultValue` passed to `t(...)` or `i18n.t(...)` must be written in clean English matching `resources.en.translation`.
- **100% key and placeholder parity**: Any translation key added or updated in `src/i18n.ts` must exist in **all four** supported UI locales (`en`, `es`, `pt`, `fr`) with non-empty values and identical `{{variable}}` interpolation placeholders.
- **No `window.alert` / `window.confirm` / `window.open`**: Use localized inline status banners or modal components.
- **Keep `<html lang>` synchronized**: `src/i18n.ts` automatically keeps `document.documentElement.lang` synced with the active UI locale; never override this with a static language attribute outside `index.html`'s initial fallback.

## 2. Respecting the User's Browser Language

- **UI locale detection**: `src/i18n.ts` uses `i18next-browser-languagedetector` with `order: ['navigator']`, `supportedLngs: ['en', 'es', 'pt', 'fr']`, `load: 'languageOnly'`, `nonExplicitSupportedLngs: true`, and `fallbackLng: 'en'`. Do **not** hardcode `lng: 'es'` or `lng: 'en'` in `i18n.init(...)`.
- **Note creation & importer default language**: Whenever initializing a default note language (for example in `NoteCreator`, `CustomMapEditor`, or `AdminCsvImporter`), always call `resolveDefaultNoteLanguage()` from `src/lib/language.ts` rather than hardcoding `'es-ES'` or `'en-US'`.
- **Rendering note language labels**: Always format stored note language codes (`en-US`, `es-ES`, `es`, etc.) using `resolveNoteLanguageDisplay(code, t('filters.language_unspecified', 'Unspecified'))` from `src/lib/language.ts` instead of displaying raw codes or falling back to hardcoded Spanish/English literals.
- **Supported browser locale helper**: Use `resolveSupportedUiLocale()` from `src/lib/language.ts` for date/number/locale formatting helpers or default release/tour language selection.

## 3. Do Not Add AI Translation Features Unless Explicitly Requested

- Multi-language support and note language labels must remain deterministic client-side i18n (`i18next`, `react-i18next`, and `src/lib/language.ts`). Do not add LLM/Gemini translation API calls, chatbots, or auto-translation UI unless explicitly requested by the user.

## 4. Mandatory Verification Before Finishing Any Change

Whenever you touch `src/i18n.ts`, `src/lib/language.ts`, `src/components/*`, or `src/lib/*`:

1. Run `npm test` — `src/lib/__tests__/i18nParity.test.ts` enforces 100% key parity across `en`, `es`, `pt`, and `fr`, placeholder consistency, static translation key coverage, and browser-language resolution.
2. Run `npm run lint` (`eslint . && tsc --noEmit`) and `npm run build` to confirm there are zero TypeScript, lint, or bundle errors.
