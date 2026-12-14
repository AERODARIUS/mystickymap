import fs from 'node:fs';
import {
  FieldPath,
  FieldValue,
  Timestamp,
  type DocumentData,
  type Firestore,
} from 'firebase-admin/firestore';
import {
  COARSE_CLUSTER_ZOOM_CITY,
  COARSE_CLUSTER_ZOOM_REGIONAL,
  FIXED_SPATIAL_ZOOM,
  isValidCoordinate,
  latLngToTile,
  parseCellKey,
  tileToBounds,
} from '../../src/lib/spatialGrid';
import type { LatLng } from '../../src/lib/spatialTypes';

const COARSE_CLUSTER_ZOOMS = [
  COARSE_CLUSTER_ZOOM_REGIONAL,
  COARSE_CLUSTER_ZOOM_CITY,
] as const;

export const EXPECTED_FIRESTORE_DATABASE_ID =
  'ai-studio-fe373ee0-539f-469d-ab1f-5d550c2627d6';
export const MAX_CHANGES_PER_CELL = 100;
export const SPATIAL_PIN_EXCERPT_MAX_CHARS = 240;
export const MAX_MIGRATION_BATCH_SIZE = 300;
export const DEFAULT_MIGRATION_BATCH_SIZE = 250;

export interface MigrationCliOptions {
  dryRun: boolean;
  cursor?: string;
  checkpointFile?: string;
  batchSize: number;
  database?: string;
}

export interface SpatialMigrationConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

export interface BackfillReport {
  dryRun: boolean;
  databaseId: string;
  scanned: number;
  validPublic: number;
  skippedIneligible: number;
  malformedCoords: number;
  updatedCells: number;
  prunedStale: number;
  clusterCellsUpdated: number;
  mutationsCommitted: number;
  nextCursor: string | null;
  completed: boolean;
}

interface NoteIndexState {
  active: boolean;
  cellKey?: string;
  coarseKeys?: Record<string, string>;
  lat?: number;
  lng?: number;
  expiresAt?: Timestamp | null;
}

export function parseMigrationArgs(argv: string[]): MigrationCliOptions {
  const execute = argv.includes('--execute');
  const explicitDryRun = argv.includes('--dry-run');
  const dryRun = explicitDryRun ? true : !execute;

  let cursor: string | undefined;
  let checkpointFile: string | undefined;
  let database: string | undefined;
  let batchSize = DEFAULT_MIGRATION_BATCH_SIZE;

  for (const arg of argv) {
    if (arg.startsWith('--cursor=')) {
      cursor = arg.slice('--cursor='.length).trim() || undefined;
    } else if (arg.startsWith('--checkpoint-file=')) {
      checkpointFile = arg.slice('--checkpoint-file='.length).trim() || undefined;
    } else if (arg.startsWith('--database=')) {
      database = arg.slice('--database='.length).trim() || undefined;
    } else if (arg.startsWith('--batch-size=')) {
      const parsed = Number(arg.slice('--batch-size='.length).trim());
      if (Number.isFinite(parsed) && parsed > 0) {
        batchSize = Math.min(MAX_MIGRATION_BATCH_SIZE, Math.max(1, Math.floor(parsed)));
      }
    }
  }

  return {
    dryRun,
    cursor,
    checkpointFile,
    batchSize,
    database,
  };
}

export function validateMigrationDatabaseTarget(
  config: SpatialMigrationConfig,
  cliDatabaseArg?: string
): string {
  const configuredDb = config.firestoreDatabaseId?.trim();
  if (!configuredDb || configuredDb === '(default)') {
    throw new Error(
      `Refusing migration: firebase-applet-config.json must define firestoreDatabaseId="${EXPECTED_FIRESTORE_DATABASE_ID}", got "${configuredDb || '<missing>'}".`
    );
  }
  if (configuredDb !== EXPECTED_FIRESTORE_DATABASE_ID) {
    throw new Error(
      `Refusing migration: unexpected firestoreDatabaseId "${configuredDb}". Expected "${EXPECTED_FIRESTORE_DATABASE_ID}".`
    );
  }
  if (cliDatabaseArg && cliDatabaseArg !== configuredDb) {
    throw new Error(
      `Refusing migration: --database="${cliDatabaseArg}" does not match configured "${configuredDb}".`
    );
  }
  return configuredDb;
}

function getTimestampMillis(ts: unknown): number | null {
  if (!ts) return null;
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof ts === 'object') {
    const obj = ts as { toMillis?: () => number; seconds?: number };
    if (typeof obj.toMillis === 'function') return obj.toMillis();
    if (typeof obj.seconds === 'number') return obj.seconds * 1000;
  }
  return null;
}

export function hasMalformedCoordinates(data: DocumentData | undefined | null): boolean {
  if (!data) return false;
  if (data.publishToPublic === false || data.privacy !== 'public') return false;
  const mod = data.moderationState;
  if (mod && mod !== 'visible') return false;
  return !isValidCoordinate(data.location);
}

export function isNoteSpatialEligibleForMigration(
  data: DocumentData | undefined | null,
  nowMs: number = Date.now()
): boolean {
  if (!data) return false;
  if (data.publishToPublic === false) return false;
  if (data.privacy !== 'public') return false;
  const mod = data.moderationState;
  if (mod && mod !== 'visible') return false;
  if (!isValidCoordinate(data.location)) return false;

  if (data.expiresAt !== undefined && data.expiresAt !== null) {
    const expMs = getTimestampMillis(data.expiresAt);
    if (expMs === null || expMs <= nowMs) return false;
  }
  return true;
}

function decodeBasicHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function markdownToPlainTextMigration(content: string, contentFormat?: unknown): string {
  if (!content) return '';
  if (contentFormat !== 'markdown') return content;

  const escapedChars: string[] = [];
  let text = content
    .replace(/\r\n?/g, '\n')
    .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, (_m, ch: string) => {
      const idx = escapedChars.length;
      escapedChars.push(ch);
      return `\uE000ESC${idx}\uE001`;
    });

  text = text.replace(/ {2,}\n/g, '\n');
  text = text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/, '')
        .replace(/^(\s{0,3}>\s?)+/, '')
        .replace(/^\s{0,3}[-+*]\s+/, '')
        .replace(/^\s{0,3}\d{1,9}[.)]\s+/, '')
    )
    .join('\n');

  text = text.replace(/\*\*\*([\s\S]+?)\*\*\*/g, '$1');
  text = text.replace(/___([\s\S]+?)___/g, '$1');
  text = text.replace(/\*\*([\s\S]+?)\*\*/g, '$1');
  text = text.replace(/__([\s\S]+?)__/g, '$1');
  text = text.replace(/(^|[^\w*])\*([^*\n]+?)\*(?!\*)/g, '$1$2');
  text = text.replace(/(^|[^\w_])_([^_\n]+?)_(?!_)/g, '$1$2');
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/\uE000ESC(\d+)\uE001/g, (_m, idxStr: string) => {
    return escapedChars[Number(idxStr)] ?? '';
  });
  text = decodeBasicHtmlEntities(text);
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

function buildMigrationPinDocument(
  noteId: string,
  data: DocumentData,
  cellKey: string,
  revision: number
): Record<string, unknown> {
  const raw = typeof data.content === 'string' ? data.content : '';
  const plain = markdownToPlainTextMigration(raw, data.contentFormat)
    .replace(/\s+/g, ' ')
    .trim();
  const contentTruncated =
    raw.length > SPATIAL_PIN_EXCERPT_MAX_CHARS ||
    plain.length > SPATIAL_PIN_EXCERPT_MAX_CHARS ||
    (data.contentFormat === 'markdown' && raw.trim() !== plain);
  const excerpt =
    plain.length > SPATIAL_PIN_EXCERPT_MAX_CHARS
      ? `${plain.slice(0, SPATIAL_PIN_EXCERPT_MAX_CHARS - 1)}…`
      : plain;

  const doc: Record<string, unknown> = {
    noteId,
    cellKey,
    location: {
      lat: (data.location as LatLng).lat,
      lng: (data.location as LatLng).lng,
    },
    authorId: typeof data.authorId === 'string' ? data.authorId : '',
    authorName: typeof data.authorName === 'string' ? data.authorName : '',
    type: data.type === 'audio' ? 'audio' : 'text',
    excerpt,
    contentTruncated,
    privacy: 'public',
    moderationState: 'visible',
    createdAt: data.createdAt ?? Timestamp.now(),
    expiresAt: data.expiresAt ?? null,
    revision,
  };

  if (typeof data.color === 'string') doc.color = data.color;
  if (typeof data.emoji === 'string') doc.emoji = data.emoji;
  if (typeof data.language === 'string') doc.language = data.language;
  if (typeof data.group === 'string' && data.group.trim()) doc.group = data.group;
  if (data.contentFormat === 'plain' || data.contentFormat === 'markdown') {
    doc.contentFormat = data.contentFormat;
  }
  if (data.updatedAt) doc.updatedAt = data.updatedAt;

  return doc;
}

function formatChangeDocId(seq: number): string {
  return String(seq).padStart(12, '0');
}

export async function syncSingleNoteProjectionAdmin(
  db: Firestore,
  noteId: string,
  nowMs: number = Date.now()
): Promise<{
  mutated: boolean;
  touchedFineCells: string[];
  touchedClusterCells: string[];
  prunedFromActive: boolean;
}> {
  const noteRef = db.collection('notes').doc(noteId);
  const indexRef = db.collection('spatialNoteIndex').doc(noteId);
  const touchedFineCells = new Set<string>();
  const touchedClusterCells = new Set<string>();
  let mutated = false;
  let prunedFromActive = false;

  await db.runTransaction(async (tx) => {
    const [noteSnap, indexSnap] = await Promise.all([tx.get(noteRef), tx.get(indexRef)]);
    const noteData = noteSnap.exists ? noteSnap.data() : undefined;
    const prevIndex = indexSnap.exists
      ? (indexSnap.data() as NoteIndexState)
      : { active: false };

    const nextActive = isNoteSpatialEligibleForMigration(noteData, nowMs);
    const prevActive = Boolean(prevIndex.active && prevIndex.cellKey);

    if (!prevActive && !nextActive) {
      return;
    }

    const nextLoc = nextActive ? (noteData!.location as LatLng) : null;
    const nextTile = nextLoc ? latLngToTile(nextLoc, FIXED_SPATIAL_ZOOM) : null;
    const nextCellKey = nextTile?.cellKey;
    const prevCellKey = prevActive ? prevIndex.cellKey : undefined;

    // Idempotent check: if already active in the same cell with matching coordinates/pin,
    // verify pin existence once so re-runs skip already-backfilled notes cleanly.
    if (
      prevActive &&
      nextActive &&
      prevCellKey === nextCellKey &&
      prevIndex.lat === nextLoc?.lat &&
      prevIndex.lng === nextLoc?.lng
    ) {
      const existingPinSnap = await tx.get(
        db.collection('spatialCells').doc(nextCellKey!).collection('pins').doc(noteId)
      );
      if (existingPinSnap.exists) {
        return;
      }
    }

    mutated = true;
    if (prevActive && !nextActive) {
      prunedFromActive = true;
    }

    const nextCoarseTiles = nextLoc
      ? COARSE_CLUSTER_ZOOMS.map((z) => latLngToTile(nextLoc, z))
      : [];
    const nextCoarseMap: Record<string, string> = {};
    for (const ct of nextCoarseTiles) {
      nextCoarseMap[String(ct.z)] = ct.cellKey;
    }

    const prevCoarseMap = prevActive ? prevIndex.coarseKeys || {} : {};
    const coarseKeyList = Array.from(
      new Set<string>([...Object.values(prevCoarseMap), ...Object.values(nextCoarseMap)])
    );
    const fineKeyList = Array.from(
      new Set<string>([...(prevCellKey ? [prevCellKey] : []), ...(nextCellKey ? [nextCellKey] : [])])
    );

    const [fineSnaps, coarseSnaps] = await Promise.all([
      Promise.all(fineKeyList.map((key) => tx.get(db.collection('spatialCells').doc(key)))),
      Promise.all(
        coarseKeyList.map((key) => tx.get(db.collection('spatialClusterCells').doc(key)))
      ),
    ]);

    const fineMetaByKey = new Map<string, DocumentData | null>();
    fineKeyList.forEach((key, idx) => {
      fineMetaByKey.set(key, fineSnaps[idx].exists ? fineSnaps[idx].data() ?? null : null);
    });

    const coarseByKey = new Map<string, DocumentData | null>();
    coarseKeyList.forEach((key, idx) => {
      coarseByKey.set(key, coarseSnaps[idx].exists ? coarseSnaps[idx].data() ?? null : null);
    });

    const serverNow = FieldValue.serverTimestamp();

    if (prevActive && prevCellKey && (!nextActive || prevCellKey !== nextCellKey)) {
      const prevMeta = fineMetaByKey.get(prevCellKey) ?? {};
      const parsedPrev = parseCellKey(prevCellKey)!;
      const nextRev = Number(prevMeta?.revision || 0) + 1;
      const currentActive = Math.max(0, Number(prevMeta?.activeCount || 0) - 1);
      const prevMinSeq = Math.max(1, Number(prevMeta?.minChangeSeq || 1));
      const nextMinSeq = Math.max(prevMinSeq, nextRev - MAX_CHANGES_PER_CELL + 1);

      const prevCellRef = db.collection('spatialCells').doc(prevCellKey);
      tx.set(
        prevCellRef,
        {
          cellKey: prevCellKey,
          z: parsedPrev.z,
          x: parsedPrev.x,
          y: parsedPrev.y,
          revision: nextRev,
          minChangeSeq: nextMinSeq,
          activeCount: currentActive,
          updatedAt: serverNow,
        },
        { merge: true }
      );
      tx.delete(prevCellRef.collection('pins').doc(noteId));
      tx.set(prevCellRef.collection('changes').doc(formatChangeDocId(nextRev)), {
        seq: nextRev,
        noteId,
        op: 'delete',
        changedAt: serverNow,
      });
      touchedFineCells.add(prevCellKey);
    }

    if (nextActive && nextTile && nextCellKey && noteData) {
      const cellMeta = fineMetaByKey.get(nextCellKey) ?? {};
      const nextRev = Number(cellMeta?.revision || 0) + 1;
      const addedToCell = !prevActive || prevCellKey !== nextCellKey;
      const nextActiveCount = Math.max(
        1,
        Number(cellMeta?.activeCount || 0) + (addedToCell ? 1 : 0)
      );
      const prevMinSeq = Math.max(1, Number(cellMeta?.minChangeSeq || 1));
      const nextMinSeq = Math.max(prevMinSeq, nextRev - MAX_CHANGES_PER_CELL + 1);

      const cellRef = db.collection('spatialCells').doc(nextCellKey);
      tx.set(
        cellRef,
        {
          cellKey: nextCellKey,
          z: nextTile.z,
          x: nextTile.x,
          y: nextTile.y,
          revision: nextRev,
          minChangeSeq: nextMinSeq,
          activeCount: nextActiveCount,
          updatedAt: serverNow,
        },
        { merge: true }
      );
      tx.set(
        cellRef.collection('pins').doc(noteId),
        buildMigrationPinDocument(noteId, noteData, nextCellKey, nextRev)
      );
      tx.set(cellRef.collection('changes').doc(formatChangeDocId(nextRev)), {
        seq: nextRev,
        noteId,
        op: 'upsert',
        changedAt: serverNow,
      });
      touchedFineCells.add(nextCellKey);
    }

    for (const coarseZoom of COARSE_CLUSTER_ZOOMS) {
      const zKey = String(coarseZoom);
      const prevCoarseKey = prevActive ? prevCoarseMap[zKey] : undefined;
      const nextCoarseKey = nextActive ? nextCoarseMap[zKey] : undefined;
      const prevLat = typeof prevIndex.lat === 'number' ? prevIndex.lat : 0;
      const prevLng = typeof prevIndex.lng === 'number' ? prevIndex.lng : 0;

      if (prevCoarseKey && prevCoarseKey !== nextCoarseKey) {
        const existingCoarse = coarseByKey.get(prevCoarseKey) ?? {};
        const nextCount = Math.max(0, Number(existingCoarse?.count || 0) - 1);
        const ref = db.collection('spatialClusterCells').doc(prevCoarseKey);
        if (nextCount === 0) {
          tx.delete(ref);
        } else {
          const nextLatSum = Number(existingCoarse?.latSum || 0) - prevLat;
          const nextLngSum = Number(existingCoarse?.lngSum || 0) - prevLng;
          const parsed = parseCellKey(prevCoarseKey)!;
          tx.set(ref, {
            cellKey: prevCoarseKey,
            z: parsed.z,
            x: parsed.x,
            y: parsed.y,
            count: nextCount,
            latSum: nextLatSum,
            lngSum: nextLngSum,
            centroid: {
              lat: nextLatSum / nextCount,
              lng: nextLngSum / nextCount,
            },
            bounds: tileToBounds(parsed.x, parsed.y, parsed.z),
            updatedAt: serverNow,
          });
        }
        touchedClusterCells.add(prevCoarseKey);
      }

      if (nextCoarseKey && nextLoc) {
        const existingCoarse = coarseByKey.get(nextCoarseKey) ?? {};
        const sameBucket = prevCoarseKey === nextCoarseKey;
        const deltaCount = sameBucket ? 0 : 1;
        const deltaLat = sameBucket ? nextLoc.lat - prevLat : nextLoc.lat;
        const deltaLng = sameBucket ? nextLoc.lng - prevLng : nextLoc.lng;
        const nextCount = Math.max(1, Number(existingCoarse?.count || 0) + deltaCount);
        const nextLatSum = Number(existingCoarse?.latSum || 0) + deltaLat;
        const nextLngSum = Number(existingCoarse?.lngSum || 0) + deltaLng;
        const parsed = parseCellKey(nextCoarseKey)!;

        tx.set(db.collection('spatialClusterCells').doc(nextCoarseKey), {
          cellKey: nextCoarseKey,
          z: parsed.z,
          x: parsed.x,
          y: parsed.y,
          count: nextCount,
          latSum: nextLatSum,
          lngSum: nextLngSum,
          centroid: {
            lat: nextLatSum / nextCount,
            lng: nextLngSum / nextCount,
          },
          bounds: tileToBounds(parsed.x, parsed.y, parsed.z),
          updatedAt: serverNow,
        });
        touchedClusterCells.add(nextCoarseKey);
      }
    }

    if (nextActive && nextCellKey && nextLoc) {
      tx.set(indexRef, {
        active: true,
        cellKey: nextCellKey,
        coarseKeys: nextCoarseMap,
        lat: nextLoc.lat,
        lng: nextLoc.lng,
        expiresAt: noteData?.expiresAt ?? null,
        updatedAt: serverNow,
      });
    } else {
      tx.set(indexRef, {
        active: false,
        updatedAt: serverNow,
      });
    }
  });

  return {
    mutated,
    touchedFineCells: Array.from(touchedFineCells),
    touchedClusterCells: Array.from(touchedClusterCells),
    prunedFromActive,
  };
}

export async function backfillSpatialCells(
  db: Firestore,
  options: {
    databaseId: string;
    dryRun?: boolean;
    cursor?: string;
    checkpointFile?: string;
    batchSize?: number;
    nowMs?: number;
    logger?: {
      info: (msg: string) => void;
      warn: (msg: string) => void;
    };
  }
): Promise<BackfillReport> {
  const dryRun = options.dryRun !== false;
  const batchSize = Math.min(
    MAX_MIGRATION_BATCH_SIZE,
    Math.max(1, options.batchSize ?? DEFAULT_MIGRATION_BATCH_SIZE)
  );
  const nowMs = options.nowMs ?? Date.now();
  const log = options.logger ?? {
    info: (m: string) => console.log(m),
    warn: (m: string) => console.warn(m),
  };

  let resumeCursor = options.cursor;
  if (!resumeCursor && options.checkpointFile && fs.existsSync(options.checkpointFile)) {
    try {
      const saved = JSON.parse(fs.readFileSync(options.checkpointFile, 'utf8')) as {
        nextCursor?: string | null;
      };
      if (typeof saved.nextCursor === 'string' && saved.nextCursor) {
        resumeCursor = saved.nextCursor;
      }
    } catch (err) {
      log.warn(`Could not read checkpoint file ${options.checkpointFile}: ${String(err)}`);
    }
  }

  let scanned = 0;
  let validPublic = 0;
  let skippedIneligible = 0;
  let malformedCoords = 0;
  let prunedStale = 0;
  let mutationsCommitted = 0;
  let nextCursor: string | null = resumeCursor ?? null;
  const touchedFineCells = new Set<string>();
  const touchedClusterCells = new Set<string>();

  // Phase 1: Cursor-paginated scan of `notes`
  while (true) {
    let q = db
      .collection('notes')
      .orderBy(FieldPath.documentId())
      .limit(batchSize);
    if (nextCursor) {
      q = q.startAfter(nextCursor);
    }

    const snap = await q.get();
    if (snap.empty) {
      nextCursor = null;
      break;
    }

    for (const docSnap of snap.docs) {
      scanned += 1;
      const data = docSnap.data();

      if (hasMalformedCoordinates(data)) {
        malformedCoords += 1;
        log.warn(`Skipping note "${docSnap.id}" with malformed coordinates.`);
        if (!dryRun) {
          const res = await syncSingleNoteProjectionAdmin(db, docSnap.id, nowMs);
          if (res.mutated) mutationsCommitted += 1;
          if (res.prunedFromActive) prunedStale += 1;
          res.touchedFineCells.forEach((c) => touchedFineCells.add(c));
          res.touchedClusterCells.forEach((c) => touchedClusterCells.add(c));
        }
        continue;
      }

      if (!isNoteSpatialEligibleForMigration(data, nowMs)) {
        skippedIneligible += 1;
        if (dryRun) {
          const idxSnap = await db.collection('spatialNoteIndex').doc(docSnap.id).get();
          if (idxSnap.exists && idxSnap.data()?.active === true) {
            prunedStale += 1;
            const prevCell = idxSnap.data()?.cellKey;
            if (typeof prevCell === 'string') touchedFineCells.add(prevCell);
          }
        } else {
          const res = await syncSingleNoteProjectionAdmin(db, docSnap.id, nowMs);
          if (res.mutated) mutationsCommitted += 1;
          if (res.prunedFromActive) prunedStale += 1;
          res.touchedFineCells.forEach((c) => touchedFineCells.add(c));
          res.touchedClusterCells.forEach((c) => touchedClusterCells.add(c));
        }
        continue;
      }

      validPublic += 1;
      const loc = data.location as LatLng;
      const tile = latLngToTile(loc, FIXED_SPATIAL_ZOOM);

      if (dryRun) {
        const idxSnap = await db.collection('spatialNoteIndex').doc(docSnap.id).get();
        const prevIdx = idxSnap.exists ? (idxSnap.data() as NoteIndexState) : { active: false };
        if (
          !prevIdx.active ||
          prevIdx.cellKey !== tile.cellKey ||
          prevIdx.lat !== loc.lat ||
          prevIdx.lng !== loc.lng
        ) {
          touchedFineCells.add(tile.cellKey);
          if (prevIdx.cellKey && prevIdx.cellKey !== tile.cellKey) {
            touchedFineCells.add(prevIdx.cellKey);
          }
          for (const z of COARSE_CLUSTER_ZOOMS) {
            touchedClusterCells.add(latLngToTile(loc, z).cellKey);
          }
        }
      } else {
        const res = await syncSingleNoteProjectionAdmin(db, docSnap.id, nowMs);
        if (res.mutated) mutationsCommitted += 1;
        res.touchedFineCells.forEach((c) => touchedFineCells.add(c));
        res.touchedClusterCells.forEach((c) => touchedClusterCells.add(c));
      }
    }

    nextCursor = snap.docs[snap.docs.length - 1].id;
    if (!dryRun && options.checkpointFile) {
      fs.writeFileSync(
        options.checkpointFile,
        JSON.stringify({ nextCursor, updatedAt: new Date().toISOString() }, null, 2)
      );
    }

    if (snap.size < batchSize) {
      nextCursor = null;
      break;
    }
  }

  // Phase 2: Reconcile orphan `spatialNoteIndex` entries whose source `notes/{id}` doc was deleted
  let indexCursor: string | null = null;
  while (true) {
    let idxQuery = db
      .collection('spatialNoteIndex')
      .orderBy(FieldPath.documentId())
      .limit(batchSize);
    if (indexCursor) {
      idxQuery = idxQuery.startAfter(indexCursor);
    }

    const idxSnap = await idxQuery.get();
    if (idxSnap.empty) break;

    for (const entrySnap of idxSnap.docs) {
      const entry = entrySnap.data() as NoteIndexState;
      if (!entry.active) continue;

      const sourceNoteSnap = await db.collection('notes').doc(entrySnap.id).get();
      const stillEligible =
        sourceNoteSnap.exists &&
        isNoteSpatialEligibleForMigration(sourceNoteSnap.data(), nowMs);

      if (!stillEligible) {
        if (dryRun) {
          prunedStale += 1;
          if (entry.cellKey) touchedFineCells.add(entry.cellKey);
          if (entry.coarseKeys) {
            Object.values(entry.coarseKeys).forEach((k) => touchedClusterCells.add(k));
          }
        } else {
          const res = await syncSingleNoteProjectionAdmin(db, entrySnap.id, nowMs);
          if (res.mutated) mutationsCommitted += 1;
          if (res.prunedFromActive) prunedStale += 1;
          res.touchedFineCells.forEach((c) => touchedFineCells.add(c));
          res.touchedClusterCells.forEach((c) => touchedClusterCells.add(c));
        }
      }
    }

    indexCursor = idxSnap.docs[idxSnap.docs.length - 1].id;
    if (idxSnap.size < batchSize) break;
  }

  if (!dryRun && options.checkpointFile && fs.existsSync(options.checkpointFile)) {
    fs.writeFileSync(
      options.checkpointFile,
      JSON.stringify({ nextCursor: null, completed: true, updatedAt: new Date().toISOString() }, null, 2)
    );
  }

  const report: BackfillReport = {
    dryRun,
    databaseId: options.databaseId,
    scanned,
    validPublic,
    skippedIneligible,
    malformedCoords,
    updatedCells: touchedFineCells.size,
    prunedStale,
    clusterCellsUpdated: touchedClusterCells.size,
    mutationsCommitted,
    nextCursor,
    completed: nextCursor === null,
  };

  log.info(`Spatial migration report: ${JSON.stringify(report)}`);
  return report;
}
