import type { Timestamp } from 'firebase/firestore';
import type { ContentFormat, ModerationState, Note, NotePrivacy } from '../types';

export type CellLoadStatus =
  | 'missing'
  | 'loading'
  | 'complete'
  | 'stale'
  | 'partial'
  | 'failed';

export type RecoveryReloadReason =
  | 'cursor_too_old'
  | 'race_during_initial_load'
  | 'offline_reconcile'
  | 'error_retry';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface TileCoord {
  z: number;
  x: number;
  y: number;
  cellKey: string;
}

export interface TileBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface SpatialPinDoc {
  noteId: string;
  cellKey: string;
  location: LatLng;
  authorId: string;
  authorName: string;
  type: 'text' | 'audio';
  color?: string;
  emoji?: string;
  language?: string;
  group?: string;
  contentFormat?: ContentFormat;
  excerpt: string;
  contentTruncated: boolean;
  privacy: 'public';
  moderationState: 'visible';
  createdAt: Timestamp;
  updatedAt?: Timestamp;
  expiresAt?: Timestamp | null;
  revision?: number;
}

export interface SpatialCellMetaDoc {
  cellKey: string;
  z: number;
  x: number;
  y: number;
  revision: number;
  minChangeSeq: number;
  activeCount: number;
  nextExpiresAt?: Timestamp | null;
  updatedAt?: Timestamp;
}

export interface SpatialCellChangeDoc {
  seq: number;
  noteId: string;
  op: 'upsert' | 'delete';
  changedAt?: Timestamp;
}

export interface SpatialClusterCellDoc {
  buckets?: { facet: string; count: number; latSum: number; lngSum: number }[];
  cellKey: string;
  z: number;
  x: number;
  y: number;
  count: number;
  latSum: number;
  lngSum: number;
  centroid: LatLng;
  bounds: TileBounds;
  nextExpiresAt?: Timestamp | null;
  updatedAt?: Timestamp;
}

export interface SpatialNoteRecord extends Note {
  /** Marker projections omit long content; full details are loaded on demand by note ID + version. */
  isPartialBody?: boolean;
  spatialCellKey?: string;
  detailVersion?: string;
  sourcePrivacy?: NotePrivacy;
  sourceModerationState?: ModerationState;
}

export interface CellCacheEntry {
  cellKey: string;
  status: CellLoadStatus;
  revision: number;
  minChangeSeq: number;
  noteIds: Set<string>;
  lastLoadedAt: number;
  lastCheckedAt: number;
  error?: string | null;
  hasMorePages?: boolean;
  isListenerActive?: boolean;
}

export interface SpatialMetricsSnapshot {
  requests: number;
  notesTransferred: number;
  pinPayloadsTransferred: number;
  detailPayloadsTransferred: number;
  revisionChecks: number;
  changedRecords: number;
  activeListeners: number;
  cacheHits: number;
  estimatedBytes: number;
  recoveryReloads: number;
  recoveryReasons: Record<RecoveryReloadReason, number>;
  clusterSummaryReads: number;
  clusterSummaryCacheHits: number;
  evictedUnverifiedRestrictedCount: number;
}

export type SpatialMode = 'idle' | 'pins' | 'clusters';

export interface SpatialScopeResult {
  notes: SpatialNoteRecord[];
  clusterCells: SpatialClusterCellDoc[];
  mode: SpatialMode;
  loading: boolean;
  isPartial: boolean;
  truncatedByBudget: boolean;
  error: string | null;
  offline: boolean;
  totalCoveredCells: number;
  loadedCells: number;
  failedCells: number;
}
