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
  DEFAULT_PUBLIC_QUERY_SKEW_BUFFER_MS,
} from '../notesQuery';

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
