import { describe, expect, it } from 'vitest';
import {
  filterAndSortEmojis,
  getEmojiCategories,
  getEmojiLabel,
  getPopulatedEmojiCategories,
} from '../emojiCatalog';
import { NO_EMOJI_FILTER_KEY } from '../noteFilters';

const CATALOG_SAMPLE = [
  '💻', '🖥️', '⚛️', '🤖',
  '🚕', '🚚', '🚌',
  '🍕', '🍳', '🥐', '🍽️', '☕',
  '💳', '🧮', '📊', '💰',
  '🏗️', '🔧', '🛠️',
  '🏥', '🩺', '💊',
  '🛍️', '💼', '🧹', '🎨',
].map((value, idx) => ({ value, label: value, count: 30 - idx }));

describe('emojiCatalog semantic search and categories', () => {
  it('matches all expected prompt semantic search examples', () => {
    const queryValues = (query: string) =>
      filterAndSortEmojis(CATALOG_SAMPLE, {
        query,
        category: 'all',
        locale: 'en',
      }).map((e) => e.value);

    expect(queryValues('Software')).toEqual(expect.arrayContaining(['💻', '🖥️', '⚛️', '🤖']));
    expect(queryValues('Transport')).toEqual(expect.arrayContaining(['🚕', '🚚', '🚌']));
    expect(queryValues('Food')).toEqual(expect.arrayContaining(['🍕', '🍳', '🥐', '🍽️']));
    expect(queryValues('Finance')).toEqual(expect.arrayContaining(['💳', '🧮', '📊', '💰']));
    expect(queryValues('Construction')).toEqual(expect.arrayContaining(['🏗️', '🔧', '🛠️']));
    expect(queryValues('Healthcare')).toEqual(expect.arrayContaining(['🏥', '🩺', '💊']));
    expect(queryValues('Gastronomía')).toEqual(expect.arrayContaining(['🍳', '🍽️', '🍕']));
    expect(queryValues('Programador')).toEqual(expect.arrayContaining(['💻', '⚛️']));
  });

  it('supports accent-insensitive, case-insensitive, abbreviation, multi-word, and direct emoji queries', () => {
    // Accent-insensitive & case-insensitive
    const gastroUnaccented = filterAndSortEmojis(CATALOG_SAMPLE, {
      query: 'gastronomia',
      category: 'all',
      locale: 'en',
    }).map((e) => e.value);
    expect(gastroUnaccented).toEqual(expect.arrayContaining(['🍳', '🍽️', '🍕']));

    // Abbreviations
    expect(
      filterAndSortEmojis(CATALOG_SAMPLE, { query: 'dev', category: 'all', locale: 'en' }).map((e) => e.value)
    ).toEqual(expect.arrayContaining(['💻', '🖥️', '⚛️']));
    expect(
      filterAndSortEmojis(CATALOG_SAMPLE, { query: 'med', category: 'all', locale: 'en' }).map((e) => e.value)
    ).toEqual(expect.arrayContaining(['🏥', '🩺', '💊']));

    // Multi-word query
    const multiWord = filterAndSortEmojis(CATALOG_SAMPLE, {
      query: 'food delivery',
      category: 'all',
      locale: 'en',
    }).map((e) => e.value);
    expect(multiWord).toContain('🍕');

    // Direct emoji search (including variation selector differences)
    expect(
      filterAndSortEmojis(CATALOG_SAMPLE, { query: '🍽', category: 'all', locale: 'en' }).map((e) => e.value)
    ).toEqual(['🍽️']);
  });

  it('combines categories with search and supports multi-category emojis', () => {
    // 🍳 belongs to food and jobs
    expect(getEmojiCategories('🍳')).toEqual(expect.arrayContaining(['food', 'jobs']));

    const jobsOnly = filterAndSortEmojis(CATALOG_SAMPLE, {
      query: '',
      category: 'jobs',
      locale: 'en',
    }).map((e) => e.value);
    expect(jobsOnly).toContain('🍳');
    expect(jobsOnly).toContain('💻');
    expect(jobsOnly).not.toContain('🍕');

    const populated = getPopulatedEmojiCategories(CATALOG_SAMPLE, 'es');
    expect(populated[0]).toMatchObject({ id: 'all', label: 'Todos' });
    expect(populated.some((c) => c.id === 'food' && c.label === 'Comida')).toBe(true);
  });

  it('provides localized labels and safe fallback for unknown emojis', () => {
    expect(getEmojiLabel('🚕', 'en')).toContain('Taxi');
    expect(getEmojiLabel('🧹', 'es')).toBe('Limpieza');
    expect(getEmojiLabel('🧹', 'pt')).toBe('Limpeza');
    expect(getEmojiLabel('🧹', 'fr')).toBe('Nettoyage');
    expect(getEmojiLabel(NO_EMOJI_FILTER_KEY, 'es')).toBe('Sin emoji');
    expect(getEmojiLabel('🦄', 'en')).toBe('🦄');
  });
});
