"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.SPATIAL_PIN_EXCERPT_MAX_CHARS = exports.MAX_CHANGES_PER_CELL = void 0;
exports.markdownToPlainTextServer = markdownToPlainTextServer;
exports.buildSpatialExcerptServer = buildSpatialExcerptServer;
exports.isNoteSpatialPubliclyEligible = isNoteSpatialPubliclyEligible;
exports.buildSpatialPinDocument = buildSpatialPinDocument;
exports.syncNoteSpatialProjection = syncNoteSpatialProjection;
exports.reconcileSingleSpatialCell = reconcileSingleSpatialCell;
const firestore_1 = require("firebase-admin/firestore");
const logger = __importStar(require("firebase-functions/logger"));
const spatialGrid_js_1 = require("./spatialGrid.js");
exports.MAX_CHANGES_PER_CELL = 100;
exports.SPATIAL_PIN_EXCERPT_MAX_CHARS = 240;
function decodeBasicHtmlEntities(text) {
    return text
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&');
}
function markdownToPlainTextServer(content, contentFormat) {
    if (!content)
        return '';
    if (contentFormat !== 'markdown')
        return content;
    const escapedChars = [];
    let text = content
        .replace(/\r\n?/g, '\n')
        .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, (_m, ch) => {
        const idx = escapedChars.length;
        escapedChars.push(ch);
        return `\uE000ESC${idx}\uE001`;
    });
    text = text.replace(/ {2,}\n/g, '\n');
    text = text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
    text = text
        .split('\n')
        .map((line) => line
        .replace(/^\s{0,3}#{1,6}\s+/, '')
        .replace(/^(\s{0,3}>\s?)+/, '')
        .replace(/^\s{0,3}[-+*]\s+/, '')
        .replace(/^\s{0,3}\d{1,9}[.)]\s+/, ''))
        .join('\n');
    text = text.replace(/\*\*\*([\s\S]+?)\*\*\*/g, '$1');
    text = text.replace(/___([\s\S]+?)___/g, '$1');
    text = text.replace(/\*\*([\s\S]+?)\*\*/g, '$1');
    text = text.replace(/__([\s\S]+?)__/g, '$1');
    text = text.replace(/(^|[^\w*])\*([^*\n]+?)\*(?!\*)/g, '$1$2');
    text = text.replace(/(^|[^\w_])_([^_\n]+?)_(?!_)/g, '$1$2');
    text = text.replace(/`([^`]+)`/g, '$1');
    text = text.replace(/\uE000ESC(\d+)\uE001/g, (_m, idxStr) => {
        return escapedChars[Number(idxStr)] ?? '';
    });
    text = decodeBasicHtmlEntities(text);
    return text.replace(/\n{3,}/g, '\n\n').trim();
}
function buildSpatialExcerptServer(content, contentFormat) {
    const raw = typeof content === 'string' ? content : '';
    const plain = markdownToPlainTextServer(raw, contentFormat).replace(/\s+/g, ' ').trim();
    const contentTruncated = raw.length > exports.SPATIAL_PIN_EXCERPT_MAX_CHARS ||
        plain.length > exports.SPATIAL_PIN_EXCERPT_MAX_CHARS ||
        (contentFormat === 'markdown' && raw.trim() !== plain);
    const excerpt = plain.length > exports.SPATIAL_PIN_EXCERPT_MAX_CHARS
        ? `${plain.slice(0, exports.SPATIAL_PIN_EXCERPT_MAX_CHARS - 1)}…`
        : plain;
    return { excerpt, contentTruncated };
}
function getTimestampMillis(ts) {
    if (!ts)
        return null;
    if (ts instanceof firestore_1.Timestamp)
        return ts.toMillis();
    if (typeof ts === 'object') {
        const obj = ts;
        if (typeof obj.toMillis === 'function')
            return obj.toMillis();
        if (typeof obj.seconds === 'number')
            return obj.seconds * 1000;
    }
    return null;
}
function isNoteSpatialPubliclyEligible(data, nowMs = Date.now()) {
    if (!data)
        return false;
    if (data.publishToPublic === false)
        return false;
    if (data.privacy !== 'public')
        return false;
    const mod = data.moderationState;
    if (mod && mod !== 'visible')
        return false;
    if (!(0, spatialGrid_js_1.isValidCoordinate)(data.location))
        return false;
    if (data.expiresAt !== undefined && data.expiresAt !== null) {
        const expMs = getTimestampMillis(data.expiresAt);
        if (expMs === null || expMs <= nowMs)
            return false;
    }
    return true;
}
function buildSpatialPinDocument(noteId, data, cellKey, revision) {
    const { excerpt, contentTruncated } = buildSpatialExcerptServer(data.content, data.contentFormat);
    const doc = {
        noteId,
        cellKey,
        location: {
            lat: data.location.lat,
            lng: data.location.lng,
        },
        authorId: typeof data.authorId === 'string' ? data.authorId : '',
        authorName: typeof data.authorName === 'string' ? data.authorName : '',
        type: data.type === 'audio' ? 'audio' : 'text',
        excerpt,
        contentTruncated,
        privacy: 'public',
        moderationState: 'visible',
        createdAt: data.createdAt ?? firestore_1.Timestamp.now(),
        expiresAt: data.expiresAt ?? null,
        revision,
    };
    if (typeof data.color === 'string')
        doc.color = data.color;
    if (typeof data.emoji === 'string')
        doc.emoji = data.emoji;
    if (typeof data.language === 'string')
        doc.language = data.language;
    if (typeof data.group === 'string' && data.group.trim())
        doc.group = data.group;
    if (data.contentFormat === 'plain' || data.contentFormat === 'markdown') {
        doc.contentFormat = data.contentFormat;
    }
    if (data.updatedAt)
        doc.updatedAt = data.updatedAt;
    return doc;
}
function formatChangeDocId(seq) {
    return String(seq).padStart(12, '0');
}
async function pruneOldChanges(db, cellKey, minChangeSeq) {
    if (minChangeSeq <= 1)
        return;
    const oldSnap = await db
        .collection('spatialCells')
        .doc(cellKey)
        .collection('changes')
        .where('seq', '<', minChangeSeq)
        .limit(100)
        .get();
    if (oldSnap.empty)
        return;
    const batch = db.batch();
    for (const docSnap of oldSnap.docs) {
        batch.delete(docSnap.ref);
    }
    await batch.commit();
}
/**
 * Synchronizes a single note's canonical state into:
 * - spatialCells/{cellKey} + pins/{noteId} + changes/{seq}
 * - spatialClusterCells/{coarseKey} (z8 & z11)
 * - spatialNoteIndex/{noteId} (idempotent state ledger)
 *
 * Uses a single Firestore transaction reading the authoritative `notes/{noteId}`
 * and `spatialNoteIndex/{noteId}` so duplicate, delayed, or out-of-order trigger
 * deliveries never double-count summaries or resurrect removed notes.
 */
async function syncNoteSpatialProjection(db, noteId, nowMs = Date.now()) {
    const noteRef = db.collection('notes').doc(noteId);
    const indexRef = db.collection('spatialNoteIndex').doc(noteId);
    const touchedCells = new Set();
    const prunedCells = [];
    await db.runTransaction(async (tx) => {
        const [noteSnap, indexSnap] = await Promise.all([tx.get(noteRef), tx.get(indexRef)]);
        const noteData = noteSnap.exists ? noteSnap.data() : undefined;
        const prevIndex = indexSnap.exists ? indexSnap.data() : { active: false };
        const nextActive = isNoteSpatialPubliclyEligible(noteData, nowMs);
        const prevActive = Boolean(prevIndex.active && prevIndex.cellKey);
        if (!prevActive && !nextActive) {
            return;
        }
        const nextLoc = nextActive ? noteData.location : null;
        const nextTile = nextLoc ? (0, spatialGrid_js_1.latLngToTile)(nextLoc, spatialGrid_js_1.FIXED_SPATIAL_ZOOM) : null;
        const nextCellKey = nextTile?.cellKey;
        const prevCellKey = prevActive ? prevIndex.cellKey : undefined;
        const nextCoarseTiles = nextLoc
            ? spatialGrid_js_1.COARSE_CLUSTER_ZOOMS.map((z) => (0, spatialGrid_js_1.latLngToTile)(nextLoc, z))
            : [];
        const nextCoarseMap = {};
        for (const ct of nextCoarseTiles) {
            nextCoarseMap[String(ct.z)] = ct.cellKey;
        }
        const prevCoarseMap = prevActive ? prevIndex.coarseKeys || {} : {};
        const coarseKeysToRead = new Set([
            ...Object.values(prevCoarseMap),
            ...Object.values(nextCoarseMap),
        ]);
        const fineKeysToRead = new Set();
        if (prevCellKey)
            fineKeysToRead.add(prevCellKey);
        if (nextCellKey)
            fineKeysToRead.add(nextCellKey);
        const fineKeyList = Array.from(fineKeysToRead);
        const coarseKeyList = Array.from(coarseKeysToRead);
        const [fineSnaps, coarseSnaps] = await Promise.all([
            Promise.all(fineKeyList.map((key) => tx.get(db.collection('spatialCells').doc(key)))),
            Promise.all(coarseKeyList.map((key) => tx.get(db.collection('spatialClusterCells').doc(key)))),
        ]);
        const fineMetaByKey = new Map();
        fineKeyList.forEach((key, idx) => {
            fineMetaByKey.set(key, fineSnaps[idx].exists ? fineSnaps[idx].data() ?? null : null);
        });
        const coarseByKey = new Map();
        coarseKeyList.forEach((key, idx) => {
            coarseByKey.set(key, coarseSnaps[idx].exists ? coarseSnaps[idx].data() ?? null : null);
        });
        const serverNow = firestore_1.FieldValue.serverTimestamp();
        // Case 1: Removed from previous fine cell (deleted, moved, expired, unpublished, or moderated)
        if (prevActive && prevCellKey && (!nextActive || prevCellKey !== nextCellKey)) {
            const prevMeta = fineMetaByKey.get(prevCellKey) ?? {};
            const parsedPrev = (0, spatialGrid_js_1.parseCellKey)(prevCellKey);
            const nextRev = Number(prevMeta?.revision || 0) + 1;
            const currentActive = Math.max(0, Number(prevMeta?.activeCount || 0) - 1);
            const prevMinSeq = Math.max(1, Number(prevMeta?.minChangeSeq || 1));
            const nextMinSeq = Math.max(prevMinSeq, nextRev - exports.MAX_CHANGES_PER_CELL + 1);
            const prevCellRef = db.collection('spatialCells').doc(prevCellKey);
            tx.set(prevCellRef, {
                cellKey: prevCellKey,
                z: parsedPrev.z,
                x: parsedPrev.x,
                y: parsedPrev.y,
                revision: nextRev,
                minChangeSeq: nextMinSeq,
                activeCount: currentActive,
                updatedAt: serverNow,
            }, { merge: true });
            tx.delete(prevCellRef.collection('pins').doc(noteId));
            tx.set(prevCellRef.collection('changes').doc(formatChangeDocId(nextRev)), {
                seq: nextRev,
                noteId,
                op: 'delete',
                changedAt: serverNow,
            });
            touchedCells.add(prevCellKey);
            if (nextMinSeq > prevMinSeq) {
                prunedCells.push({ cellKey: prevCellKey, minChangeSeq: nextMinSeq });
            }
        }
        // Case 2: Added or updated in target fine cell
        if (nextActive && nextTile && nextCellKey && noteData) {
            const cellMeta = fineMetaByKey.get(nextCellKey) ?? {};
            const nextRev = Number(cellMeta?.revision || 0) + 1;
            const addedToCell = !prevActive || prevCellKey !== nextCellKey;
            const nextActiveCount = Math.max(1, Number(cellMeta?.activeCount || 0) + (addedToCell ? 1 : 0));
            const prevMinSeq = Math.max(1, Number(cellMeta?.minChangeSeq || 1));
            const nextMinSeq = Math.max(prevMinSeq, nextRev - exports.MAX_CHANGES_PER_CELL + 1);
            const cellRef = db.collection('spatialCells').doc(nextCellKey);
            tx.set(cellRef, {
                cellKey: nextCellKey,
                z: nextTile.z,
                x: nextTile.x,
                y: nextTile.y,
                revision: nextRev,
                minChangeSeq: nextMinSeq,
                activeCount: nextActiveCount,
                updatedAt: serverNow,
            }, { merge: true });
            tx.set(cellRef.collection('pins').doc(noteId), buildSpatialPinDocument(noteId, noteData, nextCellKey, nextRev));
            tx.set(cellRef.collection('changes').doc(formatChangeDocId(nextRev)), {
                seq: nextRev,
                noteId,
                op: 'upsert',
                changedAt: serverNow,
            });
            touchedCells.add(nextCellKey);
            if (nextMinSeq > prevMinSeq) {
                prunedCells.push({ cellKey: nextCellKey, minChangeSeq: nextMinSeq });
            }
        }
        // Update coarse cluster cells (z8 & z11) idempotently using deltas from prevIndex
        for (const coarseZoom of spatialGrid_js_1.COARSE_CLUSTER_ZOOMS) {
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
                }
                else {
                    const nextLatSum = Number(existingCoarse?.latSum || 0) - prevLat;
                    const nextLngSum = Number(existingCoarse?.lngSum || 0) - prevLng;
                    const parsed = (0, spatialGrid_js_1.parseCellKey)(prevCoarseKey);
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
                        bounds: (0, spatialGrid_js_1.tileToBounds)(parsed.x, parsed.y, parsed.z),
                        updatedAt: serverNow,
                    });
                }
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
                const parsed = (0, spatialGrid_js_1.parseCellKey)(nextCoarseKey);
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
                    bounds: (0, spatialGrid_js_1.tileToBounds)(parsed.x, parsed.y, parsed.z),
                    updatedAt: serverNow,
                });
            }
        }
        // Update idempotent note tracking ledger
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
        }
        else {
            tx.set(indexRef, {
                active: false,
                updatedAt: serverNow,
            });
        }
    });
    if (prunedCells.length > 0) {
        await Promise.all(prunedCells.map(({ cellKey, minChangeSeq }) => pruneOldChanges(db, cellKey, minChangeSeq).catch((err) => {
            logger.warn('Failed to prune old spatial cell changes', {
                cellKey,
                minChangeSeq,
                error: String(err),
            });
        })));
    }
    return {
        touchedCells: Array.from(touchedCells),
        prunedCells,
    };
}
/**
 * Admin reconciliation helper for a single z15 cell: heals any drift in
 * `pins` or `activeCount` from canonical `notes` and bumps `minChangeSeq`
 * so connected visitors cleanly resync just that cell.
 */
async function reconcileSingleSpatialCell(db, cellKey, nowMs = Date.now()) {
    const parsed = (0, spatialGrid_js_1.parseCellKey)(cellKey);
    if (!parsed || parsed.z !== spatialGrid_js_1.FIXED_SPATIAL_ZOOM) {
        throw new Error(`Invalid z15 cellKey: ${cellKey}`);
    }
    const bounds = (0, spatialGrid_js_1.tileToBounds)(parsed.x, parsed.y, parsed.z);
    const candidateNotesSnap = await db
        .collection('notes')
        .where('location.lat', '>=', bounds.south)
        .where('location.lat', '<=', bounds.north)
        .get();
    const expectedById = new Map();
    for (const docSnap of candidateNotesSnap.docs) {
        const data = docSnap.data();
        if (!isNoteSpatialPubliclyEligible(data, nowMs))
            continue;
        const tile = (0, spatialGrid_js_1.latLngToTile)(data.location, spatialGrid_js_1.FIXED_SPATIAL_ZOOM);
        if (tile.cellKey === cellKey) {
            expectedById.set(docSnap.id, data);
        }
    }
    const cellRef = db.collection('spatialCells').doc(cellKey);
    const [cellSnap, pinsSnap] = await Promise.all([
        cellRef.get(),
        cellRef.collection('pins').get(),
    ]);
    const currentRevision = Number(cellSnap.data()?.revision || 0);
    const nextRevision = currentRevision + 1;
    const serverNow = firestore_1.FieldValue.serverTimestamp();
    const existingPinIds = new Set(pinsSnap.docs.map((d) => d.id));
    const ops = [];
    let addedPins = 0;
    let removedPins = 0;
    for (const existingDoc of pinsSnap.docs) {
        if (!expectedById.has(existingDoc.id)) {
            removedPins += 1;
            ops.push((batch) => {
                batch.delete(existingDoc.ref);
            });
        }
    }
    for (const [noteId, data] of expectedById.entries()) {
        if (!existingPinIds.has(noteId)) {
            addedPins += 1;
        }
        const payload = buildSpatialPinDocument(noteId, data, cellKey, nextRevision);
        ops.push((batch) => {
            batch.set(cellRef.collection('pins').doc(noteId), payload);
        });
    }
    ops.push((batch) => {
        batch.set(cellRef, {
            cellKey,
            z: parsed.z,
            x: parsed.x,
            y: parsed.y,
            revision: nextRevision,
            minChangeSeq: nextRevision,
            activeCount: expectedById.size,
            updatedAt: serverNow,
        }, { merge: true });
    });
    const BATCH_LIMIT = 400;
    for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
        const batch = db.batch();
        for (const apply of ops.slice(i, i + BATCH_LIMIT)) {
            apply(batch);
        }
        await batch.commit();
    }
    return {
        cellKey,
        activeCount: expectedById.size,
        addedPins,
        removedPins,
    };
}
//# sourceMappingURL=spatial.js.map