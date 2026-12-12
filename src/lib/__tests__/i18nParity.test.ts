import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import {
  SUPPORTED_UI_LOCALES,
  resolveDefaultNoteLanguage,
  resolveNoteLanguageDisplay,
  resolveSupportedUiLocale,
} from '../language';

type TranslationNode = string | { [key: string]: TranslationNode };

function flattenTranslations(
  node: TranslationNode,
  prefix = ''
): Record<string, string> {
  const result: Record<string, string> = {};
  if (typeof node === 'string') {
    if (prefix) {
      result[prefix] = node;
    }
    return result;
  }

  for (const [key, value] of Object.entries(node)) {
    const nextKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      result[nextKey] = value;
    } else if (value && typeof value === 'object') {
      Object.assign(result, flattenTranslations(value, nextKey));
    }
  }
  return result;
}

function extractPlaceholders(value: string): string[] {
  const matches = value.match(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g) || [];
  return Array.from(
    new Set(matches.map((m) => m.replace(/^\{\{\s*|\s*\}\}$/g, '')))
  ).sort();
}

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__' || entry.name === 'node_modules') {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(fullPath, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

const TRANSLATION_EXEMPT_COMPONENTS = new Set([
  'Logo.tsx',
  'MapController.tsx',
  'MapOverlayErrorBoundary.tsx',
  'RichTextViewer.tsx',
]);

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('i18n translation parity, browser language resolution, and guardrails', () => {
  it('maintains identical flattened key sets across en, es, pt, and fr', () => {
    const enFlat = flattenTranslations(
      i18n.store.data.en.translation as TranslationNode
    );
    const enKeys = Object.keys(enFlat).sort();
    expect(enKeys.length).toBeGreaterThan(200);

    for (const locale of SUPPORTED_UI_LOCALES) {
      const localeTree = i18n.store.data[locale]?.translation as TranslationNode;
      expect(localeTree, `Missing translation bundle for ${locale}`).toBeDefined();
      const flat = flattenTranslations(localeTree);
      const keys = Object.keys(flat).sort();
      expect(keys, `Key parity mismatch for locale "${locale}"`).toEqual(enKeys);

      for (const key of enKeys) {
        expect(typeof flat[key]).toBe('string');
        expect(
          flat[key].trim().length,
          `Empty translation string at "${locale}.${key}"`
        ).toBeGreaterThan(0);
      }
    }
  });

  it('maintains identical {{variable}} placeholders across all supported locales', () => {
    const enFlat = flattenTranslations(
      i18n.store.data.en.translation as TranslationNode
    );

    for (const locale of SUPPORTED_UI_LOCALES) {
      if (locale === 'en') continue;
      const flat = flattenTranslations(
        i18n.store.data[locale].translation as TranslationNode
      );

      for (const [key, enValue] of Object.entries(enFlat)) {
        const expectedVars = extractPlaceholders(enValue);
        const actualVars = extractPlaceholders(flat[key]);
        expect(
          actualVars,
          `Placeholder mismatch at "${locale}.${key}"`
        ).toEqual(expectedVars);
      }
    }
  });

  it('resolves browser locales for UI language, default note language, and language display labels', () => {
    expect(resolveSupportedUiLocale('en-GB')).toBe('en');
    expect(resolveSupportedUiLocale('es-419')).toBe('es');
    expect(resolveSupportedUiLocale(['de-DE', 'pt-PT', 'en-US'])).toBe('pt');
    expect(resolveSupportedUiLocale(['fr_CA'])).toBe('fr');
    expect(resolveSupportedUiLocale(['ja-JP'])).toBe('en');

    expect(resolveDefaultNoteLanguage('es-AR')).toBe('es-ES');
    expect(resolveDefaultNoteLanguage('en-GB')).toBe('en-US');
    expect(resolveDefaultNoteLanguage('pt')).toBe('pt-BR');
    expect(resolveDefaultNoteLanguage('fr-CA')).toBe('fr-FR');
    expect(resolveDefaultNoteLanguage('de-AT')).toBe('de-DE');
    expect(resolveDefaultNoteLanguage(['nl-NL', 'es-UY'])).toBe('es-ES');
    expect(resolveDefaultNoteLanguage(['sv-SE'])).toBe('en-US');

    expect(resolveNoteLanguageDisplay('en-US')).toBe('English');
    expect(resolveNoteLanguageDisplay('es')).toBe('Español');
    expect(resolveNoteLanguageDisplay('', 'Unspecified')).toBe('Unspecified');
    expect(resolveNoteLanguageDisplay('uk-UA')).toBe('uk-UA');
  });

  it('syncs document.documentElement.lang when active language changes', async () => {
    await i18n.changeLanguage('es');
    expect(document.documentElement.lang).toBe('es');

    await i18n.changeLanguage('pt-BR');
    expect(document.documentElement.lang).toBe('pt');

    await i18n.changeLanguage('fr-FR');
    expect(document.documentElement.lang).toBe('fr');

    await i18n.changeLanguage('en');
    expect(document.documentElement.lang).toBe('en');
  });

  it('ensures all literal t(...) keys in src/ exist in every locale and components integrate i18n', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const files = walkSourceFiles(srcDir).filter(
      (f) => !f.endsWith(`${path.sep}i18n.ts`)
    );

    const localeMaps = SUPPORTED_UI_LOCALES.map((locale) => ({
      locale,
      keys: new Set(
        Object.keys(
          flattenTranslations(
            i18n.store.data[locale].translation as TranslationNode
          )
        )
      ),
    }));

    const callPattern = /(?:^|[^a-zA-Z0-9_$.])(?:i18n\.)?t\(\s*['"]([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)['"]/g;
    const missingRefs: string[] = [];

    for (const filePath of files) {
      const content = fs.readFileSync(filePath, 'utf8');
      let match: RegExpExecArray | null;
      while ((match = callPattern.exec(content)) !== null) {
        const key = match[1];
        for (const { locale, keys } of localeMaps) {
          const hasExact = keys.has(key);
          const hasPlural = keys.has(`${key}_one`) && keys.has(`${key}_other`);
          if (!hasExact && !hasPlural) {
            missingRefs.push(
              `${path.relative(process.cwd(), filePath)} -> ${locale}.${key}`
            );
          }
        }
      }
    }

    expect(missingRefs).toEqual([]);

    const componentsDir = path.join(srcDir, 'components');
    const componentFiles = fs
      .readdirSync(componentsDir)
      .filter((name) => name.endsWith('.tsx') && !TRANSLATION_EXEMPT_COMPONENTS.has(name));

    const missingI18nComponents = componentFiles.filter((name) => {
      const source = fs.readFileSync(path.join(componentsDir, name), 'utf8');
      return !/\b(useTranslation|i18n)\b/.test(source);
    });

    expect(missingI18nComponents).toEqual([]);
  });
});
