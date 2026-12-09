import { describe, expect, it, beforeEach } from 'vitest';
import {
  clearAllSelection,
  countUnicodeCodePoints,
  deselectSelectionValue,
  MAX_AUTHOR_SELECTIONS,
  MAX_EMOJI_SELECTIONS,
  MAX_GROUP_SELECTIONS,
  MAX_SEARCH_TERM_CODE_POINTS,
  normalizeSelectionState,
  selectAllSelection,
  selectSelectionValue,
  sliceUnicodeCodePoints,
  toggleSelectionValue,
  trimSelectionToLimit,
} from '../filterSelection';
import {
  buildGroupFilterPreferences,
  filterNotesByGroup,
  getGroupSelectionState,
  GROUP_FILTER_STORAGE_KEY,
  loadGroupFilterPreferences,
  matchesGroupFilter,
  trimOverflowingGroupPreferences,
} from '../groups';
import {
  applyNearbyNoteFilters,
  createDefaultNearbyFilters,
  getAuthorSelectionState,
  getEmojiSelectionState,
  loadSharedNoteFilters,
  NOTE_FILTERS_STORAGE_KEY,
  toggleAuthorInFilters,
  toggleEmojiInFilters,
  trimOverflowingAuthorFilters,
  trimOverflowingEmojiFilters,
  withAuthorSelection,
  withEmojiSelection,
} from '../noteFilters';
import { Timestamp } from 'firebase/firestore';
import type { Note } from '../../types';

const NOW = Date.now();

function makeNote(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    type: 'text',
    content: `Note ${id}`,
    contentFormat: 'plain',
    location: { lat: 40.4168, lng: -3.7038 },
    authorId: 'u1',
    authorName: 'Alice',
    privacy: 'public',
    createdAt: Timestamp.fromMillis(NOW - 10_000),
    color: '#0d9488',
    emoji: '📍',
    language: 'en-US',
    ...overrides,
  };
}

describe('filterSelection limits, Unicode helpers, and 4-mode transitions', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('exposes the documented centralized limits', () => {
    expect(MAX_GROUP_SELECTIONS).toBe(10);
    expect(MAX_EMOJI_SELECTIONS).toBe(20);
    expect(MAX_AUTHOR_SELECTIONS).toBe(10);
    expect(MAX_SEARCH_TERM_CODE_POINTS).toBe(100);
  });

  it('counts and slices Unicode code points without splitting surrogate pairs or ZWJ sequences', () => {
    const family = '👨‍👩‍👧‍👦'; // 7 code points, 11 UTF-16 code units
    expect(countUnicodeCodePoints(family)).toBe(7);

    const repeated = '🚀'.repeat(105);
    expect(countUnicodeCodePoints(repeated)).toBe(105);
    const sliced = sliceUnicodeCodePoints(repeated, MAX_SEARCH_TERM_CODE_POINTS);
    expect(countUnicodeCodePoints(sliced)).toBe(100);
    // No lone surrogates
    expect(() => encodeURIComponent(sliced)).not.toThrow();
  });

  it('executes every Section 5.3 state transition cleanly', () => {
    // All -> Deselect A -> Exclude A
    const t1 = deselectSelectionValue({ mode: 'all' }, 'a', {
      limit: 10,
      emptyBehavior: 'none',
    });
    expect(t1.changed).toBe(true);
    expect(t1.state).toEqual({ mode: 'exclude', values: ['a'] });

    // Exclude A -> Deselect B -> Exclude A and B
    const t2 = deselectSelectionValue(t1.state, 'b', {
      limit: 10,
      emptyBehavior: 'none',
    });
    expect(t2.state).toEqual({ mode: 'exclude', values: ['a', 'b'] });

    // Exclude A and B -> Select A -> Exclude B
    const t3 = selectSelectionValue(t2.state, 'a', 10);
    expect(t3.state).toEqual({ mode: 'exclude', values: ['b'] });

    // Exclude B -> Select B -> All
    const t4 = selectSelectionValue(t3.state, 'b', 10);
    expect(t4.state).toEqual({ mode: 'all' });

    // None -> Select A -> Include A
    const t5 = selectSelectionValue({ mode: 'none' }, 'a', 10);
    expect(t5.state).toEqual({ mode: 'include', values: ['a'] });

    // Include A -> Select B -> Include A and B
    const t6 = selectSelectionValue(t5.state, 'b', 10);
    expect(t6.state).toEqual({ mode: 'include', values: ['a', 'b'] });

    // Include A -> Deselect A -> None (groups) or All (unrestricted facets)
    const t7Groups = deselectSelectionValue({ mode: 'include', values: ['a'] }, 'a', {
      limit: 10,
      emptyBehavior: 'none',
    });
    expect(t7Groups.state).toEqual({ mode: 'none' });

    const t7Emojis = deselectSelectionValue({ mode: 'include', values: ['☕'] }, '☕', {
      limit: 20,
      emptyBehavior: 'all',
    });
    expect(t7Emojis.state).toEqual({ mode: 'all' });

    // Select all & Clear all from any state
    expect(selectAllSelection()).toEqual({ mode: 'all' });
    expect(clearAllSelection('none')).toEqual({ mode: 'none' });
    expect(clearAllSelection('all')).toEqual({ mode: 'all' });
  });

  it('handles 500 available groups: Select all then deselect Empleos stores only 1 exclusion and matches new groups automatically', () => {
    const prefsAfterDeselect = buildGroupFilterPreferences(
      deselectSelectionValue({ mode: 'all' }, 'empleos', {
        limit: MAX_GROUP_SELECTIONS,
        emptyBehavior: 'none',
      }).state,
      true
    );

    expect(getGroupSelectionState(prefsAfterDeselect)).toEqual({
      mode: 'exclude',
      values: ['empleos'],
    });
    expect(prefsAfterDeselect.excludedGroupKeys).toEqual(['empleos']);
    expect(prefsAfterDeselect.selectedGroupKeys).toEqual([]);

    const matchingNotes = [
      makeNote('1', { group: 'Empleos' }),
      makeNote('2', { group: 'Group 499' }),
      makeNote('3', { group: 'Brand New Future Group 501' }),
      makeNote('4', { group: undefined }),
    ];

    const filtered = filterNotesByGroup(matchingNotes, prefsAfterDeselect);
    expect(filtered.map((n) => n.id)).toEqual(['2', '3', '4']);
  });

  it('distinguishes all Group + Ungrouped combinations without consuming one of the 10 group slots', () => {
    const notes = [
      makeNote('1', { group: 'Events' }),
      makeNote('2', { group: 'Food' }),
      makeNote('3', { group: undefined }),
    ];

    // 1. All groups, including Ungrouped
    expect(filterNotesByGroup(notes, buildGroupFilterPreferences({ mode: 'all' }, true)).map((n) => n.id)).toEqual(['1', '2', '3']);
    // 2. All groups, excluding Ungrouped
    expect(filterNotesByGroup(notes, buildGroupFilterPreferences({ mode: 'all' }, false)).map((n) => n.id)).toEqual(['1', '2']);
    // 3. Only Ungrouped
    expect(filterNotesByGroup(notes, buildGroupFilterPreferences({ mode: 'none' }, true)).map((n) => n.id)).toEqual(['3']);
    // 4a. Specific groups including Ungrouped
    expect(
      filterNotesByGroup(
        notes,
        buildGroupFilterPreferences({ mode: 'include', values: ['events'] }, true)
      ).map((n) => n.id)
    ).toEqual(['1', '3']);
    // 4b. Specific groups excluding Ungrouped (even with 10 named groups selected!)
    const tenGroups = Array.from({ length: 10 }, (_, i) => `group-${i}`);
    const tenPlusUngrouped = buildGroupFilterPreferences(
      { mode: 'include', values: tenGroups },
      true
    );
    expect(getGroupSelectionState(tenPlusUngrouped)).toEqual({
      mode: 'include',
      values: tenGroups,
    });
    expect(matchesGroupFilter({ group: undefined }, tenPlusUngrouped)).toBe(true);
    // 5. All groups except specific exclusions
    expect(
      filterNotesByGroup(
        notes,
        buildGroupFilterPreferences({ mode: 'exclude', values: ['food'] }, false)
      ).map((n) => n.id)
    ).toEqual(['1']);
    // 6. No groups selected
    expect(
      filterNotesByGroup(notes, buildGroupFilterPreferences({ mode: 'none' }, false))
    ).toEqual([]);
  });

  it('enforces explicit selection limits in both include and exclude modes while allowing removals', () => {
    const tenValues = Array.from({ length: 10 }, (_, i) => `g${i}`);

    // Include mode limit (10)
    const add11thInclude = toggleSelectionValue(
      { mode: 'include', values: tenValues },
      'g10',
      { limit: MAX_GROUP_SELECTIONS, emptyBehavior: 'none', allMeansChecked: true }
    );
    expect(add11thInclude.changed).toBe(false);
    expect(add11thInclude.limitReached).toBe(true);
    expect(add11thInclude.limitMode).toBe('include');

    // Removing an existing value in include mode still succeeds at limit
    const removeFrom10Include = toggleSelectionValue(
      { mode: 'include', values: tenValues },
      'g0',
      { limit: MAX_GROUP_SELECTIONS, emptyBehavior: 'none', allMeansChecked: true }
    );
    expect(removeFrom10Include.changed).toBe(true);
    expect(removeFrom10Include.state).toEqual({
      mode: 'include',
      values: tenValues.slice(1),
    });

    // Exclude mode limit (10)
    const add11thExclude = toggleSelectionValue(
      { mode: 'exclude', values: tenValues },
      'g10',
      { limit: MAX_GROUP_SELECTIONS, emptyBehavior: 'none', allMeansChecked: true }
    );
    expect(add11thExclude.changed).toBe(false);
    expect(add11thExclude.limitReached).toBe(true);
    expect(add11thExclude.limitMode).toBe('exclude');

    // Re-enabling an excluded value still succeeds at limit
    const removeFrom10Exclude = toggleSelectionValue(
      { mode: 'exclude', values: tenValues },
      'g0',
      { limit: MAX_GROUP_SELECTIONS, emptyBehavior: 'none', allMeansChecked: true }
    );
    expect(removeFrom10Exclude.changed).toBe(true);
    expect(removeFrom10Exclude.state).toEqual({
      mode: 'exclude',
      values: tenValues.slice(1),
    });
  });

  it('applies 4-mode selection and limits to Authors (10) and Emojis (20) while keeping empty search unrestricted', () => {
    let filters = createDefaultNearbyFilters('nearby');
    expect(getAuthorSelectionState(filters)).toEqual({ mode: 'all' });
    expect(getEmojiSelectionState(filters)).toEqual({ mode: 'all' });

    // Exclude an author
    filters = withAuthorSelection(filters, { mode: 'exclude', values: ['id:u1'] });
    const nAlice = makeNote('1', { authorId: 'u1', authorName: 'Alice' });
    const nBob = makeNote('2', { authorId: 'u2', authorName: 'Bob' });
    expect(applyNearbyNoteFilters([nAlice, nBob], filters).map((n) => n.id)).toEqual(['2']);

    // Deselecting the only included author returns to unrestricted ('all'), NOT 'none'
    const includedOnce = toggleAuthorInFilters(createDefaultNearbyFilters('nearby'), 'id:u1');
    expect(getAuthorSelectionState(includedOnce.filters)).toEqual({
      mode: 'include',
      values: ['id:u1'],
    });
    const clearedAuthor = toggleAuthorInFilters(includedOnce.filters, 'id:u1');
    expect(getAuthorSelectionState(clearedAuthor.filters)).toEqual({ mode: 'all' });
    expect(applyNearbyNoteFilters([nAlice, nBob], clearedAuthor.filters).map((n) => n.id)).toEqual([
      '1',
      '2',
    ]);

    // 20-emoji limit enforcement
    const twentyEmojis = Array.from({ length: 20 }, (_, i) => String.fromCodePoint(0x1f600 + i));
    const atLimitEmojis = withEmojiSelection(filters, { mode: 'include', values: twentyEmojis });
    const add21st = toggleEmojiInFilters(atLimitEmojis, '🚀');
    expect(add21st.changed).toBe(false);
    expect(add21st.limitReached).toBe(true);

    // Explicitly clearing via Clear all mode='none' matches zero notes
    const noneEmojis = withEmojiSelection(filters, { mode: 'none' });
    expect(applyNearbyNoteFilters([nAlice, nBob], noneEmojis)).toEqual([]);
  });

  it('loads legacy localStorage preferences exceeding limits without silent truncation and supports explicit trimming', () => {
    const twelveGroups = Array.from({ length: 12 }, (_, i) => `legacy-group-${i}`);
    window.localStorage.setItem(
      GROUP_FILTER_STORAGE_KEY,
      JSON.stringify({
        mode: 'custom',
        selectedGroupKeys: twelveGroups,
        includeUngrouped: true,
      })
    );

    const twentyTwoEmojis = Array.from({ length: 22 }, (_, i) => String.fromCodePoint(0x1f300 + i));
    const elevenAuthors = Array.from({ length: 11 }, (_, i) => `name:author-${i}`);
    window.localStorage.setItem(
      NOTE_FILTERS_STORAGE_KEY,
      JSON.stringify({
        emojis: twentyTwoEmojis,
        authors: elevenAuthors,
      })
    );

    const loadedGroups = loadGroupFilterPreferences();
    expect(loadedGroups.selectedGroupKeys).toHaveLength(12);
    const trimmedGroups = trimOverflowingGroupPreferences(loadedGroups);
    expect(trimmedGroups.selectedGroupKeys).toHaveLength(MAX_GROUP_SELECTIONS);

    const loadedNotes = loadSharedNoteFilters();
    expect(loadedNotes.emojis).toHaveLength(22);
    expect(loadedNotes.authors).toHaveLength(11);
    expect(trimOverflowingEmojiFilters(loadedNotes).emojis).toHaveLength(MAX_EMOJI_SELECTIONS);
    expect(trimOverflowingAuthorFilters(loadedNotes).authors).toHaveLength(MAX_AUTHOR_SELECTIONS);
    expect(normalizeSelectionState({ mode: 'exclude', values: [] })).toEqual({ mode: 'all' });
    expect(trimSelectionToLimit({ mode: 'include', values: twelveGroups }, 10)).toEqual({
      mode: 'include',
      values: twelveGroups.slice(0, 10),
    });
  });
});
