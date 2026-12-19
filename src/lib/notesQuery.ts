import {
  and,
  collection,
  doc,
  documentId,
  DocumentData,
  DocumentReference,
  Firestore,
  limit,
  or,
  orderBy,
  query,
  Query,
  startAfter,
  Timestamp,
  where,
} from 'firebase/firestore';
import { Note } from '../types';
import { isNoteExpired } from './expiration';
import { markdownToPlainText } from './richText';
import type { SpatialNoteRecord, SpatialPinDoc, TileBounds } from './spatialTypes';

export const DEFAULT_PUBLIC_QUERY_SKEW_BUFFER_MS = 30_000;
export const SPATIAL_PIN_EXCERPT_MAX_CHARS = 240;
export const SPATIAL_PIN_PAGE_SIZE = 200;
export const SPATIAL_CHANGE_BATCH_LIMIT = 100;

/**
 * Shared public query abstraction excluding expired and non-visible notes at the Firestore data-access layer.
 * Conceptually equivalent to:
 *   WHERE privacy = 'public' AND moderation_state = 'visible' AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)
 */
export function buildPublicActiveNotesQuery(
  firestore: Firestore,
  now?: number | Date,
  bounds?: TileBounds
): Query<DocumentData> {
  const nowMs =
    now === undefined
      ? Date.now() + DEFAULT_PUBLIC_QUERY_SKEW_BUFFER_MS
      : now instanceof Date
        ? now.getTime()
        : now;
  const nowTs = Timestamp.fromMillis(nowMs);

  return query(
    collection(firestore, 'notes'),
    and(
      where('privacy', '==', 'public'),
      where('moderationState', '==', 'visible'),
      or(where('expiresAt', '==', null), where('expiresAt', '>', nowTs)),
      ...(bounds ? [
        where('location.lat', '>=', bounds.south),
        where('location.lat', '<=', bounds.north),
        (bounds.west <= bounds.east ? and : or)(
          where('location.lng', '>=', bounds.west),
          where('location.lng', '<=', bounds.east)
        ),
      ] : [])
    ),
    // The viewer partition sorts by creation time after this geographic range scan.
    ...(bounds ? [orderBy('location.lat'), orderBy('location.lng'), orderBy('expiresAt')] :
      [orderBy('createdAt', 'desc')])
  );
}

/**
 * Shared owner-management query abstraction returning all notes authored by `ownerUid`,
 * including expired, unlisted, and private notes so the owner can view, edit, and renew them.
 */
export function buildOwnerNotesQuery(
  firestore: Firestore,
  ownerUid: string,
  pageSize?: number
): Query<DocumentData> {
  const baseConstraints = [
    where('authorId', '==', ownerUid),
    orderBy('createdAt', 'desc'),
    ...(typeof pageSize === 'number' && pageSize > 0 ? [limit(pageSize)] : []),
  ];
  return query(collection(firestore, 'notes'), ...baseConstraints);
}

export function buildSpatialCellMetaRef(
  firestore: Firestore,
  cellKey: string
): DocumentReference<DocumentData> {
  return doc(firestore, 'spatialCells', cellKey);
}

export function buildSpatialCellPinsQuery(
  firestore: Firestore,
  cellKey: string,
  options: {
    now?: number | Date;
    pageSize?: number;
    cursorDoc?: unknown;
  } = {}
): Query<DocumentData> {
  const nowMs =
    options.now === undefined
      ? Date.now() + DEFAULT_PUBLIC_QUERY_SKEW_BUFFER_MS
      : options.now instanceof Date
        ? options.now.getTime()
        : options.now;
  const nowTs = Timestamp.fromMillis(nowMs);
  const pageSize = options.pageSize ?? SPATIAL_PIN_PAGE_SIZE;

  const nonFilterConstraints = [
    orderBy('createdAt', 'desc'),
    orderBy('expiresAt', 'asc'),
    orderBy(documentId()),
    ...(options.cursorDoc ? [startAfter(options.cursorDoc)] : []),
    limit(pageSize),
  ];

  return query(
    collection(firestore, 'spatialCells', cellKey, 'pins'),
    and(
      where('privacy', '==', 'public'),
      where('moderationState', '==', 'visible'),
      or(where('expiresAt', '==', null), where('expiresAt', '>', nowTs))
    ),
    ...nonFilterConstraints
  );
}

export function buildSpatialCellChangesQuery(
  firestore: Firestore,
  cellKey: string,
  sinceRevision: number,
  maxChanges: number = SPATIAL_CHANGE_BATCH_LIMIT
): Query<DocumentData> {
  return query(
    collection(firestore, 'spatialCells', cellKey, 'changes'),
    where('seq', '>', sinceRevision),
    orderBy('seq', 'asc'),
    limit(maxChanges)
  );
}

export function buildSpatialClusterCellsByKeysQuery(
  firestore: Firestore,
  coarseCellKeys: string[]
): Query<DocumentData> {
  return query(
    collection(firestore, 'spatialClusterCells'),
    where(documentId(), 'in', coarseCellKeys)
  );
}

export function extractSpatialExcerpt(
  content: string | undefined,
  contentFormat: 'plain' | 'markdown' | undefined,
  maxChars: number = SPATIAL_PIN_EXCERPT_MAX_CHARS
): { excerpt: string; contentTruncated: boolean } {
  const raw = typeof content === 'string' ? content : '';
  const plain = markdownToPlainText(raw, contentFormat).replace(/\s+/g, ' ').trim();
  const contentTruncated =
    raw.length > maxChars ||
    plain.length > maxChars ||
    (contentFormat === 'markdown' && raw.trim() !== plain);
  const excerpt = plain.length > maxChars ? `${plain.slice(0, maxChars - 1)}…` : plain;
  return { excerpt, contentTruncated };
}

export function spatialPinToNote(
  id: string,
  pin: Partial<SpatialPinDoc>
): SpatialNoteRecord {
  const excerpt = typeof pin.excerpt === 'string' ? pin.excerpt : '';
  const truncated = Boolean(pin.contentTruncated);
  return {
    id: pin.noteId || id,
    type: pin.type === 'audio' ? 'audio' : 'text',
    content: excerpt,
    contentFormat: truncated ? 'plain' : pin.contentFormat || 'plain',
    location: pin.location || { lat: 0, lng: 0 },
    authorId: pin.authorId || '',
    authorName: pin.authorName || '',
    privacy: 'public',
    moderationState: 'visible',
    publishToPublic: true,
    color: pin.color,
    emoji: pin.emoji,
    language: pin.language,
    group: pin.group,
    createdAt: pin.createdAt as Timestamp,
    updatedAt: pin.updatedAt,
    expiresAt: pin.expiresAt ?? null,
    spatialCellKey: pin.cellKey,
    // Audio URLs are only present in the canonical note.
    isPartialBody: truncated || pin.type === 'audio',
    detailVersion: buildNoteDetailVersion(pin),
  };
}

export function buildNoteDetailVersion(note: {
  updatedAt?: unknown;
  createdAt?: unknown;
  revision?: unknown;
}): string {
  const updated = note.updatedAt as { toMillis?: () => number; seconds?: number } | undefined;
  const created = note.createdAt as { toMillis?: () => number; seconds?: number } | undefined;
  const updatedMs =
    updated && typeof updated.toMillis === 'function'
      ? updated.toMillis()
      : updated && typeof updated.seconds === 'number'
        ? updated.seconds * 1000
        : 0;
  const createdMs =
    created && typeof created.toMillis === 'function'
      ? created.toMillis()
      : created && typeof created.seconds === 'number'
        ? created.seconds * 1000
        : 0;
  const rev = typeof note.revision === 'number' ? note.revision : 0;
  return `${updatedMs}:${createdMs}:${rev}`;
}

/**
 * Returns true when a note is eligible for public discovery surfaces (Map, AR, public Nearby).
 */
export function isNotePubliclyDiscoverable(
  note: Note,
  now: number | Date = Date.now()
): boolean {
  if (note.publishToPublic === false) return false;
  if (note.privacy !== 'public') return false;
  if (note.moderationState === 'removed' || note.moderationState === 'pending_review') {
    return false;
  }
  return !isNoteExpired(note, now);
}

/**
 * Access check for direct note retrieval (e.g., ?noteId= URLs and QR scans).
 * Owners and admins retain access to their expired, private, embed-only, and moderated notes;
 * all other viewers are blocked from private, embed-exclusive, moderated, or expired notes.
 */
export function canUserAccessNote(
  note: Note,
  viewerUid?: string | null,
  now: number | Date = Date.now(),
  isAdmin: boolean = false
): boolean {
  if (isAdmin) return true;
  if (viewerUid && note.authorId === viewerUid) return true;

  if (note.publishToPublic === false) {
    return false;
  }
  if (note.privacy !== 'public' && note.privacy !== 'unlisted') {
    return false;
  }
  if (note.moderationState === 'removed' || note.moderationState === 'pending_review') {
    return false;
  }
  return !isNoteExpired(note, now);
}

function getCreatedAtMillis(note: Note): number {
  const ts = note.createdAt as unknown;
  if (!ts || typeof ts !== 'object') return 0;
  if ('toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  if ('seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
    return (ts as { seconds: number }).seconds * 1000;
  }
  return 0;
}

/**
 * Merges public active query results and owner management query results into:
 * - `activeNotes`: active discovery notes (public active + owner's non-expired public/unlisted/private Spotheon notes),
 *    strictly excluding all expired and embed-exclusive (`publishToPublic === false`) notes
 * - `myNotes`: all notes authored by `viewerUid` (active + expired + private + unlisted + embed-exclusive) for owner management
 */
export function partitionNotesForViewer(
  publicDocs: Note[],
  ownerDocs: Note[],
  viewerUid?: string | null,
  now: number | Date = Date.now()
): { activeNotes: Note[]; myNotes: Note[] } {
  const activeMap = new Map<string, Note>();
  const myNotesMap = new Map<string, Note>();

  for (const note of publicDocs) {
    if (isNotePubliclyDiscoverable(note, now)) {
      activeMap.set(note.id, note);
    }
  }

  if (viewerUid) {
    for (const note of ownerDocs) {
      if (note.authorId !== viewerUid) continue;
      myNotesMap.set(note.id, note);

      // Embed-exclusive notes never appear on the main public Spotheon map, AR, or public Nearby discovery
      if (note.publishToPublic === false) {
        activeMap.delete(note.id);
        continue;
      }

      // Owner's non-expired Spotheon notes stay visible on their own map/nearby views
      // (including private/unlisted), while expired notes are excluded from public views.
      if (!isNoteExpired(note, now)) {
        activeMap.set(note.id, note);
      } else {
        activeMap.delete(note.id);
      }
    }
  }

  const byCreatedDesc = (a: Note, b: Note) => getCreatedAtMillis(b) - getCreatedAtMillis(a);

  return {
    activeNotes: Array.from(activeMap.values()).sort(byCreatedDesc),
    myNotes: Array.from(myNotesMap.values()).sort(byCreatedDesc),
  };
}
