import { describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import { Note } from '../../types';
import {
  applyNearbyNoteFilters,
  countActiveExtraFilters,
  createDefaultNearbyFilters,
  extractNoteFilterFacets,
  NO_EMOJI_FILTER_KEY,
  sortNearbyNotes,
  UNSPECIFIED_LANGUAGE_KEY,
} from '../noteFilters';

const NOW_MS = Date.UTC(2026, 5, 15, 12, 0, 0); // 2026-06-15T12:00:00Z

function makeNote(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    type: 'text',
    content: `Note ${id}`,
    contentFormat: 'plain',
    location: { lat: -34.9011, lng: -56.1645 },
    authorId: 'user-1',
    authorName: 'Alice',
    privacy: 'public',
    createdAt: Timestamp.fromMillis(NOW_MS - 2 * 60 * 60 * 1000), // 2h ago
    color: '#0d9488',
    emoji: '📍',
    language: 'en-US',
    ...overrides,
  };
}

describe('noteFilters utilities', () => {
  it('extracts facets accurately across all note fields', () => {
    const notes: Note[] = [
      makeNote('n1', {
        authorId: 'u1',
        authorName: 'Alice',
        privacy: 'public',
        language: 'en-US',
        color: '#0D9488',
        emoji: '☕',
        type: 'text',
        contentFormat: 'markdown',
        updatedAt: Timestamp.fromMillis(NOW_MS - 10 * 60 * 1000),
        expiresAt: Timestamp.fromMillis(NOW_MS + 86_400_000),
      }),
      makeNote('n2', {
        authorId: 'u2',
        authorName: 'Bob',
        privacy: 'private',
        language: undefined,
        color: undefined,
        emoji: '',
        type: 'audio',
        contentFormat: undefined,
        expiresAt: Timestamp.fromMillis(NOW_MS - 1000), // expired
        moderationState: 'pending_review',
      }),
    ];

    const facets = extractNoteFilterFacets(notes, NOW_MS, 'en-US');

    expect(facets.authors.map((a) => a.label)).toEqual(['Alice', 'Bob']);
    expect(facets.privacies.map((p) => p.value)).toEqual(['public', 'private']);
    expect(facets.languages.map((l) => l.value)).toEqual(['en-US', UNSPECIFIED_LANGUAGE_KEY]);
    expect(facets.colors.map((c) => c.value)).toContain('#0d9488');
    expect(facets.colors.map((c) => c.value)).toContain('#10b981');
    expect(facets.emojis.map((e) => e.value)).toEqual(['☕', NO_EMOJI_FILTER_KEY]);
    expect(facets.types).toEqual({ text: 1, audio: 1 });
    expect(facets.formats).toEqual({ markdown: 1, plain: 1 });
    expect(facets.editedCounts).toEqual({ edited: 1, unedited: 1 });
    expect(facets.expirationCounts).toEqual({
      active: 1,
      expired: 1,
      withExpiration: 2,
      noExpiration: 0,
    });
    expect(facets.moderationStates.map((m) => m.value)).toEqual(['visible', 'pending_review']);
  });

  it('filters by search (content, author, group), ownership, author, privacy, language, type, format, color, and emoji', () => {
    const notes: Note[] = [
      makeNote('match', {
        content: '**Espresso** spot',
        contentFormat: 'markdown',
        group: 'Cafes',
        authorId: 'me',
        authorName: 'Me',
        privacy: 'unlisted',
        language: 'es-ES',
        type: 'text',
        color: '#3b82f6',
        emoji: '☕',
      }),
      makeNote('other-1', {
        content: 'Park bench',
        authorId: 'other',
        authorName: 'Carlos',
        privacy: 'public',
        language: 'en-US',
        type: 'audio',
        color: '#ef4444',
        emoji: '🌳',
      }),
      makeNote('other-2', {
        content: 'Quiet library',
        authorId: 'me',
        authorName: 'Me',
        privacy: 'private',
        language: undefined,
        color: undefined,
        emoji: '',
      }),
    ];

    // Search matches group name and strips markdown syntax
    expect(
      applyNearbyNoteFilters(notes, { ...createDefaultNearbyFilters(), searchTerm: 'cafes' }).map((n) => n.id)
    ).toEqual(['match']);
    expect(
      applyNearbyNoteFilters(notes, { ...createDefaultNearbyFilters(), searchTerm: 'espresso' }).map((n) => n.id)
    ).toEqual(['match']);

    // onlyMine
    expect(
      applyNearbyNoteFilters(
        notes,
        { ...createDefaultNearbyFilters(), onlyMine: true },
        { viewerUid: 'me' }
      ).map((n) => n.id)
    ).toEqual(['match', 'other-2']);

    // authors
    expect(
      applyNearbyNoteFilters(notes, { ...createDefaultNearbyFilters(), authors: ['id:other'] }).map((n) => n.id)
    ).toEqual(['other-1']);

    // privacy
    expect(
      applyNearbyNoteFilters(notes, { ...createDefaultNearbyFilters(), privacies: ['unlisted', 'private'] }).map(
        (n) => n.id
      )
    ).toEqual(['match', 'other-2']);

    // language including unspecified
    expect(
      applyNearbyNoteFilters(notes, {
        ...createDefaultNearbyFilters(),
        languages: [UNSPECIFIED_LANGUAGE_KEY],
      }).map((n) => n.id)
    ).toEqual(['other-2']);

    // noteType & contentFormat
    expect(
      applyNearbyNoteFilters(notes, { ...createDefaultNearbyFilters(), noteType: 'audio' }).map((n) => n.id)
    ).toEqual(['other-1']);
    expect(
      applyNearbyNoteFilters(notes, { ...createDefaultNearbyFilters(), contentFormat: 'markdown' }).map(
        (n) => n.id
      )
    ).toEqual(['match']);

    // color & emoji
    expect(
      applyNearbyNoteFilters(notes, { ...createDefaultNearbyFilters(), colors: ['#3b82f6'] }).map((n) => n.id)
    ).toEqual(['match']);
    expect(
      applyNearbyNoteFilters(notes, {
        ...createDefaultNearbyFilters(),
        emojis: [NO_EMOJI_FILTER_KEY],
      }).map((n) => n.id)
    ).toEqual(['other-2']);
  });

  it('filters by createdAt presets, custom date range, edited status, expiration status, and moderation state', () => {
    const dayMs = 24 * 60 * 60 * 1000;
    const recent = makeNote('recent', {
      createdAt: Timestamp.fromMillis(NOW_MS - 3 * 60 * 60 * 1000), // 3h ago
      updatedAt: Timestamp.fromMillis(NOW_MS - 1 * 60 * 60 * 1000), // edited
      expiresAt: null,
    });
    const weekOld = makeNote('week-old', {
      createdAt: Timestamp.fromMillis(NOW_MS - 5 * dayMs),
      updatedAt: Timestamp.fromMillis(NOW_MS - 5 * dayMs + 1000), // within 5s -> unedited
      expiresAt: Timestamp.fromMillis(NOW_MS + 10 * dayMs),
    });
    const oldExpired = makeNote('old-expired', {
      createdAt: Timestamp.fromDate(new Date(2025, 2, 10, 14, 0, 0)),
      expiresAt: Timestamp.fromMillis(NOW_MS - 1000),
      moderationState: 'removed',
    });

    const notes = [recent, weekOld, oldExpired];

    expect(
      applyNearbyNoteFilters(
        notes,
        { ...createDefaultNearbyFilters(), datePreset: '24h' },
        { now: NOW_MS }
      ).map((n) => n.id)
    ).toEqual(['recent']);

    expect(
      applyNearbyNoteFilters(
        notes,
        { ...createDefaultNearbyFilters(), datePreset: '7d' },
        { now: NOW_MS }
      ).map((n) => n.id)
    ).toEqual(['recent', 'week-old']);

    expect(
      applyNearbyNoteFilters(
        notes,
        {
          ...createDefaultNearbyFilters(),
          datePreset: 'custom',
          dateFrom: '2025-03-10',
          dateTo: '2025-03-10',
        },
        { now: NOW_MS }
      ).map((n) => n.id)
    ).toEqual(['old-expired']);

    expect(
      applyNearbyNoteFilters(notes, { ...createDefaultNearbyFilters(), edited: 'edited' }).map(
        (n) => n.id
      )
    ).toEqual(['recent']);

    expect(
      applyNearbyNoteFilters(
        notes,
        { ...createDefaultNearbyFilters(), expirationStatus: 'expired' },
        { now: NOW_MS }
      ).map((n) => n.id)
    ).toEqual(['old-expired']);

    expect(
      applyNearbyNoteFilters(
        notes,
        { ...createDefaultNearbyFilters(), expirationStatus: 'no_expiration' },
        { now: NOW_MS }
      ).map((n) => n.id)
    ).toEqual(['recent']);

    expect(
      applyNearbyNoteFilters(notes, {
        ...createDefaultNearbyFilters(),
        moderationStates: ['removed'],
      }).map((n) => n.id)
    ).toEqual(['old-expired']);
  });

  it('sorts notes by nearest, newest, oldest, and recently updated, and counts active filters', () => {
    const a = {
      ...makeNote('a', {
        authorName: 'Zed',
        createdAt: Timestamp.fromMillis(1000),
        updatedAt: Timestamp.fromMillis(9000),
      }),
      distance: 100,
    };
    const b = {
      ...makeNote('b', {
        authorName: 'Amy',
        createdAt: Timestamp.fromMillis(5000),
        updatedAt: Timestamp.fromMillis(5000),
      }),
      distance: 300,
    };

    expect(sortNearbyNotes([b, a], 'nearest').map((n) => n.id)).toEqual(['a', 'b']);
    expect(sortNearbyNotes([a, b], 'newest').map((n) => n.id)).toEqual(['b', 'a']);
    expect(sortNearbyNotes([b, a], 'oldest').map((n) => n.id)).toEqual(['a', 'b']);
    expect(sortNearbyNotes([b, a], 'updated').map((n) => n.id)).toEqual(['a', 'b']);

    const filters = {
      ...createDefaultNearbyFilters(),
      onlyMine: true,
      privacies: ['private', 'unlisted'] as Array<'private' | 'unlisted'>,
      colors: ['#3b82f6'],
      datePreset: '7d' as const,
      edited: 'edited' as const,
    };
    expect(countActiveExtraFilters(filters)).toBe(6);
  });
});
