import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase/firestore';

const mockCollection = vi.fn();
const mockWhere = vi.fn();
const mockAnd = vi.fn();
const mockOr = vi.fn();
const mockOrderBy = vi.fn();
const mockQuery = vi.fn();

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore');
  return {
    ...actual,
    collection: (...args: unknown[]) => mockCollection(...args),
    where: (...args: unknown[]) => mockWhere(...args),
    and: (...args: unknown[]) => mockAnd(...args),
    or: (...args: unknown[]) => mockOr(...args),
    orderBy: (...args: unknown[]) => mockOrderBy(...args),
    query: (...args: unknown[]) => mockQuery(...args),
  };
});

import {
  buildPublicActiveNotesQuery,
  canUserAccessNote,
  DEFAULT_PUBLIC_QUERY_SKEW_BUFFER_MS,
  isNotePubliclyDiscoverable,
  partitionNotesForViewer,
} from '../notesQuery';
import { Note } from '../../types';

describe('buildPublicActiveNotesQuery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCollection.mockImplementation((_db: unknown, path: string) => ({ path }));
    mockWhere.mockImplementation((field: string, op: string, value: unknown) => ({
      type: 'where',
      field,
      op,
      value,
    }));
    mockAnd.mockImplementation((...clauses: unknown[]) => ({ type: 'and', clauses }));
    mockOr.mockImplementation((...clauses: unknown[]) => ({ type: 'or', clauses }));
    mockOrderBy.mockImplementation((field: string, dir: string) => ({ type: 'orderBy', field, dir }));
    mockQuery.mockImplementation((target: unknown, ...constraints: unknown[]) => ({
      target,
      constraints,
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('constrains privacy, moderationState, and active expiration with a default skew buffer', () => {
    const baseNow = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(baseNow);
    const fakeDb = {} as Parameters<typeof buildPublicActiveNotesQuery>[0];

    const built = buildPublicActiveNotesQuery(fakeDb) as unknown as {
      target: { path: string };
      constraints: Array<Record<string, unknown>>;
    };

    expect(built.target).toEqual({ path: 'notes' });
    expect(mockWhere).toHaveBeenCalledWith('privacy', '==', 'public');
    expect(mockWhere).toHaveBeenCalledWith('moderationState', '==', 'visible');
    expect(mockWhere).toHaveBeenCalledWith('expiresAt', '==', null);
    expect(mockWhere).toHaveBeenCalledWith(
      'expiresAt',
      '>',
      Timestamp.fromMillis(baseNow + DEFAULT_PUBLIC_QUERY_SKEW_BUFFER_MS)
    );
    expect(mockOrderBy).toHaveBeenCalledWith('createdAt', 'desc');
  });

  it('applies map limits on the server and splits a dateline crossing', () => {
    const db = {} as Parameters<typeof buildPublicActiveNotesQuery>[0];
    buildPublicActiveNotesQuery(db, Date.now(), { north: 10, south: 9, west: 179, east: -179 });
    expect(mockWhere).toHaveBeenCalledWith('location.lat', '>=', 9);
    expect(mockWhere).toHaveBeenCalledWith('location.lat', '<=', 10);
    expect(mockOr).toHaveBeenCalledWith(
      expect.objectContaining({ field: 'location.lng', op: '>=', value: 179 }),
      expect.objectContaining({ field: 'location.lng', op: '<=', value: -179 })
    );
  });

  it('uses an explicit anchor timestamp verbatim when provided', () => {
    const explicitAnchor = 1_750_000_000_000;
    const fakeDb = {} as Parameters<typeof buildPublicActiveNotesQuery>[0];

    buildPublicActiveNotesQuery(fakeDb, explicitAnchor);

    expect(mockWhere).toHaveBeenCalledWith(
      'expiresAt',
      '>',
      Timestamp.fromMillis(explicitAnchor)
    );
  });
});

describe('embed-exclusive note isolation', () => {
  const now = 1_700_000_000_000;
  const makeNote = (overrides: Partial<Note> = {}): Note => ({
    id: 'n-1',
    type: 'text',
    content: 'Test note',
    location: { lat: 0, lng: 0 },
    authorId: 'owner-1',
    authorName: 'Owner',
    privacy: 'public',
    moderationState: 'visible',
    expiresAt: null,
    createdAt: Timestamp.fromMillis(now - 5_000),
    ...overrides,
  });

  it('excludes publishToPublic === false notes from public discovery and non-owner access', () => {
    const embedOnly = makeNote({ id: 'embed-only', publishToPublic: false, customMapIds: ['map-1'] });
    const publicNote = makeNote({ id: 'public-note', publishToPublic: true });

    expect(isNotePubliclyDiscoverable(embedOnly, now)).toBe(false);
    expect(isNotePubliclyDiscoverable(publicNote, now)).toBe(true);

    expect(canUserAccessNote(embedOnly, null, now, false)).toBe(false);
    expect(canUserAccessNote(embedOnly, 'other-user', now, false)).toBe(false);
    expect(canUserAccessNote(embedOnly, 'owner-1', now, false)).toBe(true);
    expect(canUserAccessNote(embedOnly, null, now, true)).toBe(true);
  });

  it('keeps embed-exclusive notes out of activeNotes while keeping them in owner myNotes', () => {
    const embedOnly = makeNote({ id: 'embed-only', publishToPublic: false, customMapIds: ['map-1'] });
    const publicBoth = makeNote({ id: 'public-both', publishToPublic: true, customMapIds: ['map-1'] });

    const partitioned = partitionNotesForViewer([publicBoth, embedOnly], [embedOnly, publicBoth], 'owner-1', now);
    expect(partitioned.activeNotes.map((n) => n.id)).toEqual(['public-both']);
    expect(partitioned.myNotes.map((n) => n.id)).toEqual(['embed-only', 'public-both']);
  });
});
