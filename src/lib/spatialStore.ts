import {
  and,
  collection,
  doc,
  documentId,
  Firestore,
  getDoc,
  getDocs,
  onSnapshot,
  or,
  query,
  Timestamp,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type { Note } from '../types';
import { isNoteExpired } from './expiration';
import {
  isFirestoreQuotaBlocked,
  isQuotaExhaustedError,
  notifyFirestoreQuotaExhausted,
  notifyFirestoreRecovered,
} from './firestoreResilience';
import {
  buildNoteDetailVersion,
  buildSpatialCellChangesQuery,
  buildSpatialCellMetaRef,
  buildSpatialCellPinsQuery,
  buildSpatialClusterCellsByKeysQuery,
  canUserAccessNote,
  DEFAULT_PUBLIC_QUERY_SKEW_BUFFER_MS,
  isNotePubliclyDiscoverable,
  SPATIAL_CHANGE_BATCH_LIMIT,
  SPATIAL_PIN_PAGE_SIZE,
  spatialPinToNote,
} from './notesQuery';
import {
  applyViewportCellHysteresis,
  DEFAULT_COARSE_CELL_LIMIT,
  DEFAULT_NEARBY_CELL_LIMIT,
  DEFAULT_VIEWPORT_CELL_LIMIT,
  FIXED_SPATIAL_ZOOM,
  getCellsForRadius,
  getCellsForViewport,
  getCoarseClusterCellsForViewport,
  isValidCoordinate,
  shouldUseCoarseClusters,
} from './spatialGrid';
import type {
  CellCacheEntry,
  LatLng,
  RecoveryReloadReason,
  SpatialCellChangeDoc,
  SpatialCellMetaDoc,
  SpatialClusterCellDoc,
  SpatialMetricsSnapshot,
  SpatialMode,
  SpatialNoteRecord,
  SpatialPinDoc,
  SpatialScopeResult,
  TileBounds,
  TileCoord,
} from './spatialTypes';

export const MAX_CONCURRENT_CELL_FETCHES = 4;
export const MAX_ACTIVE_CELL_LISTENERS = 36;
export const MAX_PAGES_PER_CELL = 5;
export const COARSE_CLUSTER_CACHE_TTL_MS = 60_000;

const CELL_META_ESTIMATED_BYTES = 180;
const CHANGE_RECORD_ESTIMATED_BYTES = 110;
const CLUSTER_CELL_ESTIMATED_BYTES = 220;

export interface PinsPageResult {
  pins: Array<{ id: string; data: SpatialPinDoc; cursor?: unknown }>;
  hasMore: boolean;
  lastCursor?: unknown;
}

export interface SpatialDataAdapter {
  getCellMeta(cellKey: string): Promise<SpatialCellMetaDoc | null>;
  subscribeCellMeta(
    cellKey: string,
    onMeta: (meta: SpatialCellMetaDoc | null) => void,
    onError: (error: unknown) => void
  ): () => void;
  fetchCellPinsPage(
    cellKey: string,
    options: {
      anchorMs: number;
      pageSize: number;
      cursor?: unknown;
    }
  ): Promise<PinsPageResult>;
  fetchCellChanges(
    cellKey: string,
    sinceRevision: number,
    maxChanges: number
  ): Promise<SpatialCellChangeDoc[]>;
  fetchPinDocsByIds(
    cellKey: string,
    noteIds: string[],
    anchorMs: number
  ): Promise<Array<{ id: string; data: SpatialPinDoc }>>;
  fetchClusterCells(coarseCellKeys: string[]): Promise<SpatialClusterCellDoc[]>;
  fetchFullNoteById(noteId: string): Promise<Note | null>;
}

function estimateJsonBytes(value: unknown): number {
  try {
    return JSON.stringify(value).length;
  } catch {
    return 256;
  }
}

function toMillis(ts: unknown): number | null {
  if (!ts) return null;
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (typeof ts === 'object') {
    const candidate = ts as { toMillis?: () => number; seconds?: number };
    if (typeof candidate.toMillis === 'function') {
      try {
        return candidate.toMillis();
      } catch {
        return null;
      }
    }
    if (typeof candidate.seconds === 'number') {
      return candidate.seconds * 1000;
    }
  }
  return null;
}

function isPermissionDenied(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  if (code === 'permission-denied') return true;
  const msg = (error as { message?: unknown }).message;
  return (
    typeof msg === 'string' &&
    (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions'))
  );
}

function isOfflineNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  if (code === 'unavailable' || code === 'failed-precondition') return true;
  const msg = String((error as { message?: unknown }).message || '').toLowerCase();
  return msg.includes('offline') || msg.includes('network') || msg.includes('unavailable');
}

export function createFirestoreSpatialAdapter(
  db: Firestore,
  onReportError?: (error: unknown, operation: 'get' | 'list', path: string) => void
): SpatialDataAdapter {
  return {
    async getCellMeta(cellKey: string): Promise<SpatialCellMetaDoc | null> {
      try {
        const snap = await getDoc(buildSpatialCellMetaRef(db, cellKey));
        if (!snap.exists()) return null;
        return snap.data() as SpatialCellMetaDoc;
      } catch (err) {
        if (!isPermissionDenied(err)) throw err;
        onReportError?.(err, 'get', `spatialCells/${cellKey}`);
        throw err;
      }
    },

    subscribeCellMeta(cellKey, onMeta, onError) {
      const ref = buildSpatialCellMetaRef(db, cellKey);
      return onSnapshot(
        ref,
        (snap) => {
          onMeta(snap.exists() ? (snap.data() as SpatialCellMetaDoc) : null);
        },
        (err) => {
          if (!isPermissionDenied(err)) {
            onError(err);
            return;
          }
          onReportError?.(err, 'get', `spatialCells/${cellKey}`);
          onError(err);
        }
      );
    },

    async fetchCellPinsPage(cellKey, options) {
      const q = buildSpatialCellPinsQuery(db, cellKey, {
        now: options.anchorMs,
        pageSize: options.pageSize,
        cursorDoc: options.cursor,
      });
      const snap = await getDocs(q);
      const pins = snap.docs.map((docSnap: QueryDocumentSnapshot) => ({
        id: docSnap.id,
        data: docSnap.data() as SpatialPinDoc,
        cursor: docSnap,
      }));
      return {
        pins,
        hasMore: snap.docs.length >= options.pageSize,
        lastCursor: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : undefined,
      };
    },

    async fetchCellChanges(cellKey, sinceRevision, maxChanges) {
      const q = buildSpatialCellChangesQuery(db, cellKey, sinceRevision, maxChanges);
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as SpatialCellChangeDoc);
    },

    async fetchPinDocsByIds(cellKey, noteIds, anchorMs) {
      if (noteIds.length === 0) return [];
      const results: Array<{ id: string; data: SpatialPinDoc }> = [];
      const nowTs = Timestamp.fromMillis(anchorMs);
      // Each ID contributes two disjunctions for the two expiration cases.
      for (let i = 0; i < noteIds.length; i += 15) {
        const chunk = noteIds.slice(i, i + 15);
        const snap = await getDocs(
          query(
            collection(db, 'spatialCells', cellKey, 'pins'),
            and(
              where(documentId(), 'in', chunk),
              where('privacy', '==', 'public'),
              where('moderationState', '==', 'visible'),
              or(where('expiresAt', '==', null), where('expiresAt', '>', nowTs))
            )
          )
        ).catch(async () => {
          // Fallback: include null expiresAt using OR filter or direct getDoc per ID when rules require
          const individual = await Promise.all(
            chunk.map(async (id) => {
              const s = await getDoc(doc(db, 'spatialCells', cellKey, 'pins', id));
              return s.exists() ? { id: s.id, data: s.data() as SpatialPinDoc } : null;
            })
          );
          return { docs: individual.filter(Boolean) } as unknown as {
            docs: Array<{ id: string; data: SpatialPinDoc }>;
          };
        });
        if ('forEach' in snap && typeof snap.docs?.[0]?.data === 'function') {
          for (const d of (snap as unknown as { docs: QueryDocumentSnapshot[] }).docs) {
            results.push({ id: d.id, data: d.data() as SpatialPinDoc });
          }
        } else {
          for (const entry of (snap as unknown as { docs: Array<{ id: string; data: SpatialPinDoc }> }).docs) {
            if (entry) results.push(entry);
          }
        }
      }
      return results;
    },

    async fetchClusterCells(coarseCellKeys) {
      if (coarseCellKeys.length === 0) return [];
      const out: SpatialClusterCellDoc[] = [];
      for (let i = 0; i < coarseCellKeys.length; i += 30) {
        const chunk = coarseCellKeys.slice(i, i + 30);
        const snap = await getDocs(buildSpatialClusterCellsByKeysQuery(db, chunk));
        for (const d of snap.docs) {
          out.push(d.data() as SpatialClusterCellDoc);
        }
      }
      return out;
    },

    async fetchFullNoteById(noteId) {
      const snap = await getDoc(doc(db, 'notes', noteId));
      if (!snap.exists()) return null;
      return { id: snap.id, ...snap.data() } as Note;
    },
  };
}

export interface SpatialSessionStoreOptions {
  adapter: SpatialDataAdapter;
  getAlignedNowMs?: () => number;
  syncServerClock?: () => Promise<number | null>;
  maxConcurrentFetches?: number;
  maxActiveListeners?: number;
  maxViewportCells?: number;
  maxNearbyCells?: number;
  maxPagesPerCell?: number;
  pinPageSize?: number;
}

interface ScopeTarget {
  mode: SpatialMode;
  desiredCellKeys: string[];
  desiredCoarseKeys: string[];
  truncatedByBudget: boolean;
  totalCoveredCells: number;
}

const createInitialMetrics = (): SpatialMetricsSnapshot => ({
  requests: 0,
  notesTransferred: 0,
  pinPayloadsTransferred: 0,
  detailPayloadsTransferred: 0,
  revisionChecks: 0,
  changedRecords: 0,
  activeListeners: 0,
  cacheHits: 0,
  estimatedBytes: 0,
  recoveryReloads: 0,
  recoveryReasons: {
    cursor_too_old: 0,
    race_during_initial_load: 0,
    offline_reconcile: 0,
    error_retry: 0,
  },
  clusterSummaryReads: 0,
  clusterSummaryCacheHits: 0,
  evictedUnverifiedRestrictedCount: 0,
});

export class SpatialSessionStore {
  private readonly adapter: SpatialDataAdapter;
  private readonly getAlignedNowMs: () => number;
  private readonly syncServerClock: () => Promise<number | null>;
  private readonly maxConcurrentFetches: number;
  private readonly maxActiveListeners: number;
  private readonly maxViewportCells: number;
  private readonly maxNearbyCells: number;
  private readonly maxPagesPerCell: number;
  private readonly pinPageSize: number;

  private authEpoch = 0;
  private viewerUid: string | null = null;
  private isAdmin = false;
  private isOffline = false;
  private importing = false;

  suspendForImport(value: boolean) {
    if (this.importing === value) return;
    this.importing = value;
    if (value) this.reconcileActiveCellListeners();
    else void this.resumeScopes();
  }
  private clockSkewOffsetMs = 0;

  private cells = new Map<string, CellCacheEntry>();
  private notesById = new Map<string, SpatialNoteRecord>();
  private detailCache = new Map<string, { version: string; note: Note }>();
  private tombstones = new Map<string, number>();
  private clusterRequests = new Map<string, Promise<void>>();
  private clusterCache = new Map<string, { doc: SpatialClusterCellDoc; cachedAt: number }>();

  private activeListeners = new Map<string, () => void>();
  private inFlightCells = new Map<string, Promise<void>>();
  private inFlightDetails = new Map<string, Promise<Note | null>>();
  private lastCursors = new Map<string, unknown>();

  private scopes = new Map<string, ScopeTarget>();
  private scopeErrors = new Map<string, string | null>();
  private lastViewportCenterTile: TileCoord | null = null;
  private lastViewportCellKeys = new Set<string>();

  private subscribers = new Set<() => void>();
  private metrics: SpatialMetricsSnapshot = createInitialMetrics();
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private queueActiveCount = 0;
  private pendingQueue: Array<() => Promise<void>> = [];

  constructor(options: SpatialSessionStoreOptions) {
    this.adapter = options.adapter;
    this.getAlignedNowMs = options.getAlignedNowMs ?? (() => Date.now());
    this.syncServerClock = options.syncServerClock ?? (async () => null);
    this.maxConcurrentFetches = options.maxConcurrentFetches ?? MAX_CONCURRENT_CELL_FETCHES;
    this.maxActiveListeners = options.maxActiveListeners ?? MAX_ACTIVE_CELL_LISTENERS;
    this.maxViewportCells = options.maxViewportCells ?? DEFAULT_VIEWPORT_CELL_LIMIT;
    this.maxNearbyCells = options.maxNearbyCells ?? DEFAULT_NEARBY_CELL_LIMIT;
    this.maxPagesPerCell = options.maxPagesPerCell ?? MAX_PAGES_PER_CELL;
    this.pinPageSize = options.pinPageSize ?? SPATIAL_PIN_PAGE_SIZE;
  }

  subscribe(listener: () => void): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  private emit(): void {
    this.scheduleNextExpiryTimer();
    for (const listener of this.subscribers) {
      listener();
    }
  }

  private nowMs(): number {
    return this.getAlignedNowMs();
  }

  private getAnchorMs(): number {
    return this.nowMs() + DEFAULT_PUBLIC_QUERY_SKEW_BUFFER_MS + this.clockSkewOffsetMs;
  }

  /**
   * Resets identity-sensitive caches & active subscriptions on logout or user UID switch.
   */
  setIdentity(uid: string | null, isAdmin: boolean = false): boolean {
    const normalizedUid = uid ?? null;
    if (this.viewerUid === normalizedUid && this.isAdmin === isAdmin) {
      return false;
    }

    this.viewerUid = normalizedUid;
    this.isAdmin = isAdmin;
    this.authEpoch += 1;

    this.clearAllStateForIdentityChange();
    this.emit();
    return true;
  }

  /** Restore only the current views after discarding the previous viewer's cache. */
  async resumeScopes(): Promise<void> {
    this.reconcileActiveCellListeners();
    await Promise.all(Array.from(this.scopes.keys(), key => this.retryScope(key)));
  }

  private clearAllStateForIdentityChange(): void {
    for (const unsub of this.activeListeners.values()) {
      try {
        unsub();
      } catch {
        // Ignore teardown errors
      }
    }
    this.activeListeners.clear();
    this.inFlightCells.clear();
    this.inFlightDetails.clear();
    this.lastCursors.clear();
    this.pendingQueue = [];
    this.queueActiveCount = 0;

    this.cells.clear();
    this.notesById.clear();
    this.detailCache.clear();
    this.tombstones.clear();
    this.clusterCache.clear();
    this.clusterRequests.clear();
    this.scopeErrors.clear();
    this.metrics.activeListeners = 0;
  }

  clearScope(scopeKey: string): void {
    this.scopes.delete(scopeKey);
    this.scopeErrors.delete(scopeKey);
    this.reconcileActiveCellListeners();
    this.emit();
  }

  destroy(): void {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
    this.authEpoch += 1;
    this.scopes.clear();
    this.clearAllStateForIdentityChange();
    this.subscribers.clear();
  }

  async retryScope(scopeKey: string): Promise<SpatialScopeResult> {
    const target = this.scopes.get(scopeKey);
    if (!target) {
      return this.getScopeSnapshot(scopeKey);
    }
    if (isFirestoreQuotaBlocked()) {
      return this.getScopeSnapshot(scopeKey);
    }
    if (target.mode === 'clusters') {
      await this.ensureCoarseClusterCells(scopeKey, target.desiredCoarseKeys);
      this.emit();
      return this.getScopeSnapshot(scopeKey);
    }
    const toRetry = target.desiredCellKeys.filter((k) => {
      const entry = this.cells.get(k);
      return !entry || entry.status === 'failed' || entry.status === 'stale' || entry.status === 'missing';
    });
    if (toRetry.length > 0) {
      const epoch = this.authEpoch;
      await Promise.all(
        toRetry.map((key) => {
          const entry = this.cells.get(key);
          if (entry?.status === 'failed') {
            this.metrics.recoveryReloads += 1;
            this.metrics.recoveryReasons.error_retry += 1;
          }
          return this.enqueueCellSync(key, epoch, scopeKey);
        })
      );
      this.emit();
    }
    return this.getScopeSnapshot(scopeKey);
  }

  getMetricsSnapshot(): SpatialMetricsSnapshot {
    return {
      ...this.metrics,
      activeListeners: this.activeListeners.size,
      recoveryReasons: { ...this.metrics.recoveryReasons },
    };
  }

  resetMetrics(): void {
    const activeCount = this.activeListeners.size;
    this.metrics = createInitialMetrics();
    this.metrics.activeListeners = activeCount;
  }

  getCachedCellEntry(cellKey: string): CellCacheEntry | undefined {
    return this.cells.get(cellKey);
  }

  getAllCachedCellKeys(): string[] {
    return Array.from(this.cells.keys());
  }

  getCachedNote(noteId: string): SpatialNoteRecord | undefined {
    const note = this.notesById.get(noteId);
    if (!note) return undefined;
    if (isNoteExpired(note, this.nowMs())) return undefined;
    return note;
  }

  /**
   * Evicts cached notes/details whose ongoing authorization cannot be verified offline.
   */
  handleOffline(): void {
    if (this.isOffline) return;
    this.isOffline = true;

    let evicted = 0;
    for (const [id, note] of this.notesById.entries()) {
      const priv = note.sourcePrivacy ?? note.privacy;
      if (priv !== 'public' || isNoteExpired(note, this.nowMs()) || note.publishToPublic === false) {
        this.notesById.delete(id);
        evicted += 1;
      }
    }

    for (const [id, detail] of this.detailCache.entries()) {
      if (
        !isNotePubliclyDiscoverable(detail.note, this.nowMs()) ||
        detail.note.privacy !== 'public'
      ) {
        this.detailCache.delete(id);
        evicted += 1;
      }
    }

    this.metrics.evictedUnverifiedRestrictedCount += evicted;
    this.emit();
  }

  async handleOnline(): Promise<void> {
    if (!this.isOffline) return;
    this.isOffline = false;
    if (isFirestoreQuotaBlocked()) {
      this.emit();
      return;
    }
    this.reconcileActiveCellListeners();
    await this.resyncActiveCells('offline_reconcile');
  }

  async handleVisibilityResume(): Promise<void> {
    this.pruneExpiredNotesLocally();
    if (this.isOffline || isFirestoreQuotaBlocked()) return;
    await this.syncServerClock();
    if (this.isOffline || this.importing || isFirestoreQuotaBlocked()) return;
    this.reconcileActiveCellListeners();
    await this.resyncActiveCells();
  }

  /**
   * Prunes notes that passed `expiresAt` locally (even while the user is stationary).
   */
  pruneExpiredNotesLocally(nowMs: number = this.nowMs()): number {
    let removed = 0;
    for (const [id, note] of this.notesById.entries()) {
      if (isNoteExpired(note, nowMs)) {
        this.removeNoteFromCellMembership(id, note.spatialCellKey);
        this.notesById.delete(id);
        this.detailCache.delete(id);
        removed += 1;
      }
    }
    if (removed > 0) {
      this.emit();
    }
    return removed;
  }

  private scheduleNextExpiryTimer(): void {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }

    const now = this.nowMs();
    let nextExpiryMs = Infinity;
    for (const note of this.notesById.values()) {
      const exp = toMillis(note.expiresAt);
      if (exp !== null && exp > now && exp < nextExpiryMs) {
        nextExpiryMs = exp;
      }
    }

    if (!Number.isFinite(nextExpiryMs)) return;
    const delayMs = Math.max(25, Math.min(nextExpiryMs - now + 25, 2_147_483_647));
    this.expiryTimer = setTimeout(() => {
      this.expiryTimer = null;
      this.pruneExpiredNotesLocally();
    }, delayMs);
  }

  /**
   * Drives Map browsing from settled viewport bounds & zoom.
   * Switches cleanly between bounded coarse cluster summaries (wide zoom) and level-15 cells (street/city zoom).
   */
  async setMapViewport(
    bounds: TileBounds,
    zoom: number,
    options: { scopeKey?: string; summariesOnly?: boolean } = {}
  ): Promise<SpatialScopeResult> {
    const scopeKey = options.scopeKey ?? 'map';
    const rawSelection = options.summariesOnly || shouldUseCoarseClusters(zoom) ? null : getCellsForViewport(bounds, {
      zoom: FIXED_SPATIAL_ZOOM,
      maxCells: this.maxViewportCells,
    });

    if (!rawSelection || shouldUseCoarseClusters(zoom, rawSelection.estimatedVisibleCount, this.maxViewportCells)) {
      const coarse = getCoarseClusterCellsForViewport(bounds, zoom, DEFAULT_COARSE_CELL_LIMIT);
      const coarseKeys = coarse.cells.map((c) => c.cellKey);
      this.scopes.set(scopeKey, {
        mode: 'clusters',
        desiredCellKeys: [],
        desiredCoarseKeys: coarseKeys,
        truncatedByBudget: coarse.truncated,
        totalCoveredCells: coarseKeys.length,
      });
      this.lastViewportCenterTile = null;
      this.lastViewportCellKeys.clear();
      this.reconcileActiveCellListeners();
      await this.ensureCoarseClusterCells(scopeKey, coarseKeys);
      this.emit();
      return this.getScopeSnapshot(scopeKey);
    }

    const { targetCells, isLongJump } = applyViewportCellHysteresis(
      this.lastViewportCenterTile,
      this.lastViewportCellKeys,
      bounds,
      rawSelection,
      { maxCells: this.maxViewportCells }
    );

    if (isLongJump) {
      this.lastViewportCellKeys.clear();
    }

    const targetKeys = targetCells.map((c) => c.cellKey);
    this.lastViewportCenterTile = rawSelection.centerTile;
    this.lastViewportCellKeys = new Set(targetKeys);

    this.scopes.set(scopeKey, {
      mode: 'pins',
      desiredCellKeys: targetKeys,
      desiredCoarseKeys: [],
      truncatedByBudget: rawSelection.exceededMaxCells,
      totalCoveredCells: targetKeys.length,
    });

    this.reconcileActiveCellListeners();
    await this.ensurePinCells(scopeKey, targetKeys);
    this.emit();
    return this.getScopeSnapshot(scopeKey);
  }

  /**
   * Drives Nearby / AR / Radius views from effective center + radiusMeters (100m–10km).
   */
  async setRadiusTarget(
    scopeKey: string,
    center: LatLng | null,
    radiusMeters: number
  ): Promise<SpatialScopeResult> {
    if (!center || !isValidCoordinate(center)) {
      this.clearScope(scopeKey);
      return this.getScopeSnapshot(scopeKey);
    }

    const coverage = getCellsForRadius(center, radiusMeters, {
      zoom: FIXED_SPATIAL_ZOOM,
      maxCells: this.maxNearbyCells,
    });
    const keys = coverage.cells.map((c) => c.cellKey);

    this.scopes.set(scopeKey, {
      mode: 'pins',
      desiredCellKeys: keys,
      desiredCoarseKeys: [],
      truncatedByBudget: coverage.truncated,
      totalCoveredCells: coverage.totalEstimated,
    });

    this.reconcileActiveCellListeners();
    await this.ensurePinCells(scopeKey, keys);
    this.emit();
    return this.getScopeSnapshot(scopeKey);
  }

  /**
   * Pagination extension for dense cells (`partial` status).
   */
  async loadMoreForScope(scopeKey: string): Promise<SpatialScopeResult> {
    const target = this.scopes.get(scopeKey);
    if (!target || target.mode !== 'pins') {
      return this.getScopeSnapshot(scopeKey);
    }
    const partialKeys = target.desiredCellKeys.filter((k) => {
      const entry = this.cells.get(k);
      return entry?.status === 'partial' && entry.hasMorePages;
    });

    if (partialKeys.length === 0) {
      return this.getScopeSnapshot(scopeKey);
    }

    const epoch = this.authEpoch;
    await Promise.all(
      partialKeys.map((key) => this.runLimited(() => this.loadMorePinPages(key, epoch)))
    );
    this.emit();
    return this.getScopeSnapshot(scopeKey);
  }

  /**
   * Lazy-loads full note details on demand when a marker projection truncated long Markdown/body text,
   * caching by (noteId, detailVersion) and enforcing visibility/expiration on the server result.
   */
  async ensureNoteDetail(noteId: string): Promise<Note | null> {
    const cachedPin = this.notesById.get(noteId);
    const currentVersion = cachedPin?.detailVersion ?? 'v0';
    const detailEntry = this.detailCache.get(noteId);
    if (
      detailEntry &&
      detailEntry.version === currentVersion &&
      canUserAccessNote(detailEntry.note, this.viewerUid, this.nowMs(), this.isAdmin)
    ) {
      this.metrics.cacheHits += 1;
      return detailEntry.note;
    }

    if (cachedPin && !cachedPin.isPartialBody) {
      this.metrics.cacheHits += 1;
      return cachedPin;
    }

    if (isFirestoreQuotaBlocked()) {
      return cachedPin ?? null;
    }

    const existingFlight = this.inFlightDetails.get(noteId);
    if (existingFlight) {
      return existingFlight;
    }

    const epoch = this.authEpoch;
    const runFetch = async (): Promise<Note | null> => {
      try {
        this.metrics.requests += 1;
        const fullNote = await this.adapter.fetchFullNoteById(noteId);
        if (epoch !== this.authEpoch) return null;
        notifyFirestoreRecovered();

        if (
          !fullNote ||
          !canUserAccessNote(fullNote, this.viewerUid, this.nowMs(), this.isAdmin)
        ) {
          // Restricted/expired/deleted -> evict stale projection immediately
          if (cachedPin) {
            this.removeNoteFromCellMembership(noteId, cachedPin.spatialCellKey);
          }
          this.notesById.delete(noteId);
          this.detailCache.delete(noteId);
          this.tombstones.set(noteId, this.nowMs());
          this.emit();
          return null;
        }

        const merged: SpatialNoteRecord = {
          ...fullNote,
          isPartialBody: false,
          spatialCellKey: cachedPin?.spatialCellKey,
          detailVersion: buildNoteDetailVersion(fullNote),
          sourcePrivacy: fullNote.privacy,
          sourceModerationState: fullNote.moderationState,
        };

        this.metrics.notesTransferred += 1;
        this.metrics.detailPayloadsTransferred += 1;
        this.metrics.estimatedBytes += estimateJsonBytes(fullNote);

        this.detailCache.set(noteId, { version: merged.detailVersion || currentVersion, note: merged });
        if (this.notesById.has(noteId)) {
          this.notesById.set(noteId, merged);
        }
        this.emit();
        return merged;
      } catch (err) {
        if (isQuotaExhaustedError(err)) {
          notifyFirestoreQuotaExhausted();
          return cachedPin ?? null;
        }
        if (isPermissionDenied(err)) {
          if (cachedPin) {
            this.removeNoteFromCellMembership(noteId, cachedPin.spatialCellKey);
          }
          this.notesById.delete(noteId);
          this.detailCache.delete(noteId);
          this.tombstones.set(noteId, this.nowMs());
          this.emit();
          return null;
        }
        if (isOfflineNetworkError(err)) {
          this.handleOffline();
        }
        return cachedPin ?? null;
      }
    };

    const promise = runFetch().finally(() => {
      if (this.inFlightDetails.get(noteId) === promise) {
        this.inFlightDetails.delete(noteId);
      }
    });

    this.inFlightDetails.set(noteId, promise);
    return promise;
  }

  getScopeSnapshot(scopeKey: string): SpatialScopeResult {
    const target = this.scopes.get(scopeKey);
    if (!target) {
      return {
        notes: [],
        clusterCells: [],
        mode: 'idle',
        loading: false,
        isPartial: false,
        truncatedByBudget: false,
        error: null,
        offline: this.isOffline,
        totalCoveredCells: 0,
        loadedCells: 0,
        failedCells: 0,
      };
    }

    if (target.mode === 'clusters') {
      const clusters: SpatialClusterCellDoc[] = [];
      for (const key of target.desiredCoarseKeys) {
        const cached = this.clusterCache.get(key);
        if (cached && cached.doc.count > 0) {
          clusters.push(cached.doc);
        }
      }
      return {
        notes: [],
        clusterCells: clusters,
        mode: 'clusters',
        loading: target.desiredCoarseKeys.some(k => this.clusterRequests.has(k) && !this.clusterCache.has(k)),
        isPartial: target.truncatedByBudget,
        truncatedByBudget: target.truncatedByBudget,
        error: this.scopeErrors.get(scopeKey) ?? null,
        offline: this.isOffline,
        totalCoveredCells: target.totalCoveredCells,
        loadedCells: target.desiredCoarseKeys.filter((k) => this.clusterCache.has(k)).length,
        failedCells: this.scopeErrors.get(scopeKey) ? 1 : 0,
      };
    }

    const now = this.nowMs();
    const collectedNotes = new Map<string, SpatialNoteRecord>();
    let loading = false;
    let isPartial = target.truncatedByBudget;
    let loadedCells = 0;
    let failedCells = 0;

    for (const key of target.desiredCellKeys) {
      const entry = this.cells.get(key);
      if (!entry || entry.status === 'missing') {
        if (this.isOffline) {
          failedCells += 1;
          isPartial = true;
        } else {
          loading = true;
        }
        continue;
      }
      if (entry.status === 'loading') {
        loading = true;
      } else if (entry.status === 'failed') {
        failedCells += 1;
        isPartial = true;
      } else if (entry.status === 'partial') {
        loadedCells += 1;
        isPartial = true;
      } else if (entry.status === 'complete' || entry.status === 'stale') {
        loadedCells += 1;
      }

      for (const noteId of entry.noteIds) {
        const note = this.notesById.get(noteId);
        if (!note) continue;
        if (note.spatialCellKey && note.spatialCellKey !== key) continue;
        if (!isNotePubliclyDiscoverable(note, now)) continue;
        collectedNotes.set(noteId, note);
      }
    }

    return {
      notes: Array.from(collectedNotes.values()),
      clusterCells: [],
      mode: 'pins',
      loading,
      isPartial,
      truncatedByBudget: target.truncatedByBudget,
      error: this.scopeErrors.get(scopeKey) ?? null,
      offline: this.isOffline,
      totalCoveredCells: target.totalCoveredCells,
      loadedCells,
      failedCells,
    };
  }

  private getAllDesiredPinCellKeys(): Set<string> {
    const active = new Set<string>();
    if (this.importing) return active;
    for (const target of this.scopes.values()) {
      if (target.mode === 'pins') {
        for (const key of target.desiredCellKeys) {
          active.add(key);
        }
      }
    }
    return active;
  }

  private reconcileActiveCellListeners(): void {
    const desired = this.getAllDesiredPinCellKeys();

    // 1. Detach listeners for inactive cells while preserving their cached entries & notes in memory
    for (const [cellKey, unsub] of this.activeListeners.entries()) {
      if (!desired.has(cellKey)) {
        try {
          unsub();
        } catch {
          // Ignore teardown errors
        }
        this.activeListeners.delete(cellKey);
        const entry = this.cells.get(cellKey);
        if (entry) {
          entry.isListenerActive = false;
        }
      }
    }

    // 2. Attach listeners for active cells up to MAX_ACTIVE_CELL_LISTENERS
    if (this.isOffline || isFirestoreQuotaBlocked()) {
      this.metrics.activeListeners = this.activeListeners.size;
      return;
    }
    for (const cellKey of desired) {
      if (this.activeListeners.has(cellKey)) continue;
      if (this.activeListeners.size >= this.maxActiveListeners) break;

      const epoch = this.authEpoch;

      const unsub = this.adapter.subscribeCellMeta(
        cellKey,
        (meta) => {
          if (epoch !== this.authEpoch) return;
          notifyFirestoreRecovered();
          void this.handleCellMetaUpdate(cellKey, meta, epoch);
        },
        (error) => {
          if (epoch !== this.authEpoch) return;
          // Firestore errors terminate the listener. Retry on resume, never in a loop.
          this.activeListeners.get(cellKey)?.();
          this.activeListeners.delete(cellKey);
          const entry = this.cells.get(cellKey);
          if (entry) {
            entry.isListenerActive = false;
            entry.status = entry.noteIds.size > 0 ? 'stale' : 'failed';
            entry.error = error instanceof Error ? error.message : String(error);
          }
          if (isQuotaExhaustedError(error)) {
            notifyFirestoreQuotaExhausted();
          } else if (isOfflineNetworkError(error)) {
            this.handleOffline();
          }
          this.emit();
        }
      );

      this.activeListeners.set(cellKey, unsub);
      const entry = this.cells.get(cellKey);
      if (entry) {
        entry.isListenerActive = true;
      }
    }

    this.metrics.activeListeners = this.activeListeners.size;
  }

  private async ensureCoarseClusterCells(
    scopeKey: string,
    coarseKeys: string[]
  ): Promise<void> {
    if (coarseKeys.length === 0 || this.isOffline || this.importing || isFirestoreQuotaBlocked()) return;
    const pending = new Set<Promise<void>>();
    const now = this.nowMs();
    const toFetch: string[] = [];

    for (const key of coarseKeys) {
      const cached = this.clusterCache.get(key);
      if (cached && now - cached.cachedAt < COARSE_CLUSTER_CACHE_TTL_MS) {
        this.metrics.clusterSummaryCacheHits += 1;
      } else {
        const request = this.clusterRequests.get(key);
        if (request) pending.add(request);
        else toFetch.push(key);
      }
    }

    const epoch = this.authEpoch;
    const current = this.scopes.get(scopeKey);
    if (toFetch.length) {
      const request = this.fetchSummaries(toFetch, epoch).finally(() => {
        for (const key of toFetch) {
          if (this.clusterRequests.get(key) === request) this.clusterRequests.delete(key);
        }
      });
      for (const key of toFetch) this.clusterRequests.set(key, request);
      pending.add(request);
    }
    try {
      await Promise.all(pending);
      if (this.scopes.get(scopeKey) === current) this.scopeErrors.delete(scopeKey);
    } catch (error) {
      if (this.authEpoch !== epoch || this.scopes.get(scopeKey) !== current) return;
      this.scopeErrors.set(scopeKey, String(error));
      if (isQuotaExhaustedError(error)) {
        notifyFirestoreQuotaExhausted();
      } else if (isOfflineNetworkError(error)) {
        this.handleOffline();
      }
    }
  }

  private async fetchSummaries(toFetch: string[], epoch: number): Promise<void> {
    this.metrics.requests += Math.ceil(toFetch.length / 30);
    const fetched = await this.adapter.fetchClusterCells(toFetch);
    if (epoch !== this.authEpoch) return;
    notifyFirestoreRecovered();

    const foundMap = new Map<string, SpatialClusterCellDoc>();
    for (const doc of fetched) {
      foundMap.set(doc.cellKey, doc);
      this.metrics.clusterSummaryReads += 1;
      this.metrics.estimatedBytes += CLUSTER_CELL_ESTIMATED_BYTES;
    }

    const fetchTime = this.nowMs();
    for (const key of toFetch) {
      const doc = foundMap.get(key);
      if (doc) {
        this.clusterCache.set(key, { doc, cachedAt: fetchTime });
      } else {
        // Cache empty summary so revisiting empty wide areas avoids redundant reads until TTL
        this.clusterCache.set(key, {
          doc: {
            cellKey: key,
            z: 8,
            x: 0,
            y: 0,
            count: 0,
            latSum: 0,
            lngSum: 0,
            centroid: { lat: 0, lng: 0 },
            bounds: { north: 0, south: 0, east: 0, west: 0 },
          },
          cachedAt: fetchTime,
        });
      }
    }
    // Bound session memory even when exploring many empty areas.
    if (this.clusterCache.size > 1024) {
      const protectedKeys = new Set([...this.scopes.values()].flatMap(s => s.desiredCoarseKeys));
      for (const key of this.clusterCache.keys()) {
        if (!protectedKeys.has(key)) this.clusterCache.delete(key);
        if (this.clusterCache.size <= 896) break;
      }
    }
  }

  private async ensurePinCells(scopeKey: string, cellKeys: string[]): Promise<void> {
    if (cellKeys.length === 0) return;
    if (this.isOffline || this.importing || isFirestoreQuotaBlocked()) return;
    const epoch = this.authEpoch;

    const tasks: Array<Promise<void>> = [];
    for (const cellKey of cellKeys) {
      const existing = this.cells.get(cellKey);
      if (existing && (existing.status === 'complete' || existing.status === 'partial')) {
        // Cached hit! If an active listener covers this cell, live revision updates handle diffs with zero extra read.
        // If listener cap prevented attaching a listener, perform one lightweight meta check.
        this.metrics.cacheHits += 1;
        if (!this.activeListeners.has(cellKey)) {
          tasks.push(
            (async () => {
              if (epoch !== this.authEpoch || isFirestoreQuotaBlocked()) return;
              try {
                const meta = await this.runLimited(async () => {
                  if (epoch !== this.authEpoch) return null;
                  this.metrics.requests += 1;
                  return this.adapter.getCellMeta(cellKey);
                });
                if (epoch !== this.authEpoch) return;
                notifyFirestoreRecovered();
                await this.handleCellMetaUpdate(cellKey, meta, epoch);
              } catch (err) {
                if (isQuotaExhaustedError(err)) {
                  notifyFirestoreQuotaExhausted();
                  this.scopeErrors.set(scopeKey, err instanceof Error ? err.message : String(err));
                } else if (isOfflineNetworkError(err)) {
                  this.handleOffline();
                }
              }
            })()
          );
        }
        continue;
      }

      if (this.inFlightCells.has(cellKey)) {
        tasks.push(this.inFlightCells.get(cellKey)!);
        continue;
      }

      tasks.push(this.enqueueCellSync(cellKey, epoch, scopeKey));
    }

    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }

  private enqueueCellSync(
    cellKey: string,
    epoch: number,
    scopeKey?: string
  ): Promise<void> {
    if (isFirestoreQuotaBlocked()) return Promise.resolve();
    const existing = this.inFlightCells.get(cellKey);
    if (existing) return existing;

    const promise = this.runLimited(async () => {
      if (epoch !== this.authEpoch || isFirestoreQuotaBlocked()) return;
      try {
        await this.syncCellFromMeta(cellKey, epoch);
        notifyFirestoreRecovered();
        if (scopeKey) {
          this.scopeErrors.set(scopeKey, null);
        }
      } catch (err) {
        if (epoch !== this.authEpoch) return;
        const message = err instanceof Error ? err.message : String(err);
        if (scopeKey) {
          this.scopeErrors.set(scopeKey, message);
        }
        const entry = this.cells.get(cellKey);
        if (entry) {
          entry.status = entry.noteIds.size > 0 ? 'stale' : 'failed';
          entry.error = message;
        }
        if (isQuotaExhaustedError(err)) {
          notifyFirestoreQuotaExhausted();
        } else if (isOfflineNetworkError(err)) {
          this.handleOffline();
        }
      }
    }).finally(() => {
      if (this.inFlightCells.get(cellKey) === promise) {
        this.inFlightCells.delete(cellKey);
      }
    });

    this.inFlightCells.set(cellKey, promise);
    return promise;
  }

  private async runLimited<T>(fn: () => Promise<T>): Promise<T> {
    if (this.queueActiveCount >= this.maxConcurrentFetches) {
      await new Promise<void>((resolve) => {
        this.pendingQueue.push(async () => {
          resolve();
        });
      });
    }
    this.queueActiveCount += 1;
    try {
      return await fn();
    } finally {
      this.queueActiveCount -= 1;
      const next = this.pendingQueue.shift();
      if (next) {
        void next();
      }
    }
  }

  private async resyncActiveCells(recoveryReason?: RecoveryReloadReason): Promise<void> {
    if (isFirestoreQuotaBlocked()) return;
    // A live metadata listener already receives changes during background tabs.
    const activeKeys = Array.from(this.getAllDesiredPinCellKeys()).filter(
      key => recoveryReason || !this.activeListeners.has(key)
    );
    if (activeKeys.length === 0) return;

    const epoch = this.authEpoch;
    await Promise.all(
      activeKeys.map(async (key) => {
        if (epoch !== this.authEpoch || isFirestoreQuotaBlocked()) return;
        const entry = this.cells.get(key);
        try {
          const meta = await this.runLimited(async () => {
            if (epoch !== this.authEpoch) return undefined;
            this.metrics.requests += 1;
            this.metrics.revisionChecks += 1;
            this.metrics.estimatedBytes += CELL_META_ESTIMATED_BYTES;
            return this.adapter.getCellMeta(key);
          });
          if (epoch !== this.authEpoch || meta === undefined) return;
          notifyFirestoreRecovered();
          if (recoveryReason && entry && meta && meta.revision !== entry.revision) {
            // Delta or reconciliation handles recovery
          }
          await this.handleCellMetaUpdate(key, meta, epoch);
        } catch (err) {
          if (isQuotaExhaustedError(err)) {
            notifyFirestoreQuotaExhausted();
          } else if (isOfflineNetworkError(err)) {
            this.handleOffline();
          }
        }
      })
    );
    this.emit();
  }

  private async handleCellMetaUpdate(
    cellKey: string,
    meta: SpatialCellMetaDoc | null,
    epoch: number
  ): Promise<void> {
    if (epoch !== this.authEpoch) return;

    this.metrics.revisionChecks += 1;
    this.metrics.estimatedBytes += CELL_META_ESTIMATED_BYTES;

    const serverRevision = meta?.revision ?? 0;
    const minChangeSeq = meta?.minChangeSeq ?? 1;
    const existing = this.cells.get(cellKey);

    if (!existing || existing.status === 'missing' || existing.status === 'failed') {
      // Cold start or retrying previously failed cell
      if (existing?.status === 'failed') {
        this.metrics.recoveryReloads += 1;
        this.metrics.recoveryReasons.error_retry += 1;
      }
      await this.enqueueCellSyncWithMeta(cellKey, meta, epoch);
      return;
    }

    if (existing.status === 'loading') {
      // Initial sync is already running; it checks revAfter at the end for race-safe handoff.
      return;
    }

    existing.lastCheckedAt = this.nowMs();

    // Unchanged revision -> zero payload downloads!
    if (serverRevision === existing.revision) {
      if (existing.status === 'stale') {
        existing.status = existing.hasMorePages ? 'partial' : 'complete';
      }
      this.emit();
      return;
    }

    // Revision moved forward! Apply bounded change feed if cursor is still within retained window.
    if (
      serverRevision > existing.revision &&
      existing.revision >= minChangeSeq - 1 &&
      serverRevision - existing.revision <= SPATIAL_CHANGE_BATCH_LIMIT
    ) {
      await this.applyDeltaChanges(cellKey, existing, serverRevision, epoch);
      this.emit();
      return;
    }

    // Cursor too old or revision jumped backward -> reconcile ONLY this single cell
    this.metrics.recoveryReloads += 1;
    this.metrics.recoveryReasons.cursor_too_old += 1;
    await this.enqueueCellSyncWithMeta(cellKey, meta, epoch);
  }

  private async syncCellFromMeta(cellKey: string, epoch: number): Promise<void> {
    if (epoch !== this.authEpoch) return;
    this.metrics.requests += 1;
    this.metrics.revisionChecks += 1;
    this.metrics.estimatedBytes += CELL_META_ESTIMATED_BYTES;

    const meta = await this.adapter.getCellMeta(cellKey);
    if (epoch !== this.authEpoch) return;

    await this.loadCellInitialPins(cellKey, meta, epoch);
  }

  private async enqueueCellSyncWithMeta(
    cellKey: string,
    meta: SpatialCellMetaDoc | null,
    epoch: number
  ): Promise<void> {
    const existingFlight = this.inFlightCells.get(cellKey);
    if (existingFlight) return existingFlight;

    const promise = this.runLimited(async () => {
      await this.loadCellInitialPins(cellKey, meta, epoch);
    }).finally(() => {
      if (this.inFlightCells.get(cellKey) === promise) {
        this.inFlightCells.delete(cellKey);
      }
    });
    this.inFlightCells.set(cellKey, promise);
    return promise;
  }

  private async loadCellInitialPins(
    cellKey: string,
    meta: SpatialCellMetaDoc | null,
    epoch: number
  ): Promise<void> {
    if (epoch !== this.authEpoch) return;
    const revBefore = meta?.revision ?? 0;
    const minChangeSeqBefore = meta?.minChangeSeq ?? 1;
    const prevEntry = this.cells.get(cellKey);
    const previousIds = new Set(prevEntry?.noteIds ?? []);

    const loadingEntry: CellCacheEntry = {
      cellKey,
      status: 'loading',
      revision: prevEntry?.revision ?? 0,
      minChangeSeq: minChangeSeqBefore,
      noteIds: prevEntry?.noteIds ?? new Set(),
      lastLoadedAt: prevEntry?.lastLoadedAt ?? 0,
      lastCheckedAt: this.nowMs(),
      hasMorePages: false,
      isListenerActive: this.activeListeners.has(cellKey),
    };
    this.cells.set(cellKey, loadingEntry);

    // Fast path for verified empty cells: zero pin queries!
    if (!meta || (meta.activeCount === 0 && revBefore >= 0)) {
      for (const oldId of previousIds) {
        this.evictNoteIfOwnedByCell(oldId, cellKey);
      }
      loadingEntry.status = 'complete';
      loadingEntry.revision = revBefore;
      loadingEntry.minChangeSeq = minChangeSeqBefore;
      loadingEntry.noteIds = new Set();
      loadingEntry.lastLoadedAt = this.nowMs();
      loadingEntry.hasMorePages = false;
      this.lastCursors.delete(cellKey);
      this.emit();
      return;
    }

    const nextIds = new Set<string>();
    let cursor: unknown = undefined;
    let hasMore = false;
    let pageCount = 0;

    try {
      while (pageCount < this.maxPagesPerCell) {
        if (epoch !== this.authEpoch) return;
        this.metrics.requests += 1;
        const page = await this.fetchPinsPageWithSkewRetry(cellKey, cursor);
        if (epoch !== this.authEpoch) return;

        for (const item of page.pins) {
          const pinNote = spatialPinToNote(item.id, item.data);
          this.metrics.notesTransferred += 1;
          this.metrics.pinPayloadsTransferred += 1;
          this.metrics.estimatedBytes += estimateJsonBytes(item.data);

          if (this.shouldAcceptNoteIntoCell(pinNote, cellKey)) {
            this.upsertNoteForCell(pinNote, cellKey);
            nextIds.add(pinNote.id);
          }
        }

        pageCount += 1;
        hasMore = page.hasMore;
        cursor = page.lastCursor;
        if (!hasMore || !cursor) break;
      }

      if (hasMore && cursor) {
        this.lastCursors.set(cellKey, cursor);
      } else {
        this.lastCursors.delete(cellKey);
      }

      // Remove stale notes previously cached in this cell that are no longer present
      for (const oldId of previousIds) {
        if (!nextIds.has(oldId)) {
          this.evictNoteIfOwnedByCell(oldId, cellKey);
        }
      }

      loadingEntry.noteIds = nextIds;
      loadingEntry.hasMorePages = hasMore;
      loadingEntry.revision = revBefore;
      loadingEntry.minChangeSeq = minChangeSeqBefore;

      // Race-safe initial snapshot & cursor handoff: verify revision didn't advance while paging
      this.metrics.requests += 1;
      this.metrics.revisionChecks += 1;
      this.metrics.estimatedBytes += CELL_META_ESTIMATED_BYTES;
      const metaAfter = await this.adapter.getCellMeta(cellKey);
      if (epoch !== this.authEpoch) return;

      const revAfter = metaAfter?.revision ?? revBefore;
      const minSeqAfter = metaAfter?.minChangeSeq ?? minChangeSeqBefore;
      loadingEntry.minChangeSeq = minSeqAfter;

      if (revAfter > revBefore) {
        this.metrics.recoveryReloads += 1;
        this.metrics.recoveryReasons.race_during_initial_load += 1;
        if (revBefore >= minSeqAfter - 1 && revAfter - revBefore <= SPATIAL_CHANGE_BATCH_LIMIT) {
          await this.applyDeltaChanges(cellKey, loadingEntry, revAfter, epoch);
        } else {
          // Very high churn during cold load -> reconcile remaining delta via reload
          loadingEntry.revision = revAfter;
        }
      }

      loadingEntry.status = hasMore ? 'partial' : 'complete';
      loadingEntry.lastLoadedAt = this.nowMs();
      loadingEntry.error = null;
      this.emit();
    } catch (err) {
      if (epoch !== this.authEpoch) return;
      loadingEntry.status = loadingEntry.noteIds.size > 0 ? 'stale' : 'failed';
      loadingEntry.error = err instanceof Error ? err.message : String(err);
      if (isOfflineNetworkError(err)) {
        this.handleOffline();
      }
      this.emit();
      throw err;
    }
  }

  private async loadMorePinPages(cellKey: string, epoch: number): Promise<void> {
    if (epoch !== this.authEpoch) return;
    const entry = this.cells.get(cellKey);
    const cursor = this.lastCursors.get(cellKey);
    if (!entry || !entry.hasMorePages || !cursor) return;

    this.metrics.requests += 1;
    const page = await this.fetchPinsPageWithSkewRetry(cellKey, cursor);
    if (epoch !== this.authEpoch) return;

    for (const item of page.pins) {
      const pinNote = spatialPinToNote(item.id, item.data);
      this.metrics.notesTransferred += 1;
      this.metrics.pinPayloadsTransferred += 1;
      this.metrics.estimatedBytes += estimateJsonBytes(item.data);
      if (this.shouldAcceptNoteIntoCell(pinNote, cellKey)) {
        this.upsertNoteForCell(pinNote, cellKey);
        entry.noteIds.add(pinNote.id);
      }
    }

    entry.hasMorePages = page.hasMore;
    if (page.hasMore && page.lastCursor) {
      this.lastCursors.set(cellKey, page.lastCursor);
      entry.status = 'partial';
    } else {
      this.lastCursors.delete(cellKey);
      entry.status = 'complete';
    }
    entry.lastLoadedAt = this.nowMs();
  }

  private async fetchPinsPageWithSkewRetry(
    cellKey: string,
    cursor?: unknown
  ): Promise<PinsPageResult> {
    try {
      return await this.adapter.fetchCellPinsPage(cellKey, {
        anchorMs: this.getAnchorMs(),
        pageSize: this.pinPageSize,
        cursor,
      });
    } catch (err) {
      if (!isPermissionDenied(err)) throw err;
      const serverMs = await this.syncServerClock();
      if (serverMs !== null) {
        this.clockSkewOffsetMs = Math.max(
          this.clockSkewOffsetMs,
          serverMs - this.nowMs() + DEFAULT_PUBLIC_QUERY_SKEW_BUFFER_MS
        );
      } else {
        this.clockSkewOffsetMs += 120_000;
      }
      return this.adapter.fetchCellPinsPage(cellKey, {
        anchorMs: this.getAnchorMs(),
        pageSize: this.pinPageSize,
        cursor,
      });
    }
  }

  private async applyDeltaChanges(
    cellKey: string,
    entry: CellCacheEntry,
    targetRevision: number,
    epoch: number
  ): Promise<void> {
    this.metrics.requests += 1;
    const changes = await this.adapter.fetchCellChanges(
      cellKey,
      entry.revision,
      SPATIAL_CHANGE_BATCH_LIMIT
    );
    if (epoch !== this.authEpoch) return;

    if (changes.length === 0) {
      entry.revision = targetRevision;
      entry.lastLoadedAt = this.nowMs();
      return;
    }

    // Reduce changes by noteId in sequence order to compute net delta ops
    const sorted = [...changes].sort((a, b) => a.seq - b.seq);
    const netOpByNote = new Map<string, { op: 'upsert' | 'delete'; seq: number; changedAtMs: number }>();

    for (const ch of sorted) {
      this.metrics.changedRecords += 1;
      this.metrics.estimatedBytes += CHANGE_RECORD_ESTIMATED_BYTES;
      netOpByNote.set(ch.noteId, {
        op: ch.op,
        seq: ch.seq,
        changedAtMs: toMillis(ch.changedAt) ?? this.nowMs(),
      });
    }

    const upsertIds: string[] = [];
    for (const [noteId, info] of netOpByNote.entries()) {
      if (info.op === 'delete') {
        entry.noteIds.delete(noteId);
        this.tombstones.set(noteId, info.changedAtMs);
        this.evictNoteIfOwnedByCell(noteId, cellKey);
      } else {
        this.tombstones.delete(noteId);
        upsertIds.push(noteId);
      }
    }

    if (upsertIds.length > 0) {
      this.metrics.requests += Math.ceil(upsertIds.length / 30);
      const pins = await this.adapter.fetchPinDocsByIds(
        cellKey,
        upsertIds,
        this.getAnchorMs()
      );
      if (epoch !== this.authEpoch) return;

      const returnedIds = new Set<string>();
      for (const item of pins) {
        returnedIds.add(item.id);
        const pinNote = spatialPinToNote(item.id, item.data);
        this.metrics.notesTransferred += 1;
        this.metrics.pinPayloadsTransferred += 1;
        this.metrics.estimatedBytes += estimateJsonBytes(item.data);

        if (this.shouldAcceptNoteIntoCell(pinNote, cellKey)) {
          this.upsertNoteForCell(pinNote, cellKey);
          entry.noteIds.add(pinNote.id);
        }
      }

      // If an upserted pin disappeared or expired before read, remove it cleanly
      for (const id of upsertIds) {
        if (!returnedIds.has(id)) {
          entry.noteIds.delete(id);
          this.evictNoteIfOwnedByCell(id, cellKey);
        }
      }
    }

    entry.revision = Math.max(
      targetRevision,
      sorted[sorted.length - 1]?.seq ?? targetRevision
    );
    entry.lastLoadedAt = this.nowMs();
  }

  private shouldAcceptNoteIntoCell(note: SpatialNoteRecord, cellKey: string): boolean {
    if (!isNotePubliclyDiscoverable(note, this.nowMs())) return false;

    // Never allow an older pin payload to resurrect a note deleted/hidden/moved more recently
    const tombstoneMs = this.tombstones.get(note.id);
    const updatedMs = toMillis(note.updatedAt) ?? toMillis(note.createdAt) ?? 0;
    if (tombstoneMs !== undefined && updatedMs > 0 && updatedMs <= tombstoneMs) {
      return false;
    }

    // If note already lives in a DIFFERENT cell with a newer or equal update timestamp, don't overwrite
    const current = this.notesById.get(note.id);
    if (current && current.spatialCellKey && current.spatialCellKey !== cellKey) {
      const currentUpdated = toMillis(current.updatedAt) ?? toMillis(current.createdAt) ?? 0;
      if (currentUpdated > updatedMs) {
        return false;
      }
    }

    return true;
  }

  private upsertNoteForCell(pinNote: SpatialNoteRecord, cellKey: string): void {
    const existing = this.notesById.get(pinNote.id);
    // If note moved from another cached cell, detach membership from the old cell cleanly
    if (existing?.spatialCellKey && existing.spatialCellKey !== cellKey) {
      this.removeNoteFromCellMembership(pinNote.id, existing.spatialCellKey);
    }

    const detail = this.detailCache.get(pinNote.id);
    if (detail && detail.version === pinNote.detailVersion) {
      this.notesById.set(pinNote.id, {
        ...detail.note,
        spatialCellKey: cellKey,
        isPartialBody: false,
      });
      return;
    }

    if (detail && detail.version !== pinNote.detailVersion) {
      this.detailCache.delete(pinNote.id);
    }

    this.notesById.set(pinNote.id, {
      ...pinNote,
      spatialCellKey: cellKey,
    });
  }

  private removeNoteFromCellMembership(noteId: string, cellKey?: string): void {
    if (!cellKey) return;
    const entry = this.cells.get(cellKey);
    if (entry) {
      entry.noteIds.delete(noteId);
    }
  }

  private evictNoteIfOwnedByCell(noteId: string, cellKey: string): void {
    const current = this.notesById.get(noteId);
    if (!current) return;
    if (!current.spatialCellKey || current.spatialCellKey === cellKey) {
      this.notesById.delete(noteId);
      this.detailCache.delete(noteId);
    }
  }
}
