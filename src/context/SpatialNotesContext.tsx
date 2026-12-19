import { useImportActivity } from '../hooks/useImportActivity';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { mapQueryWindow } from '../lib/mapWindow';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { isFirestoreQuotaBlocked, subscribeQuotaState } from '../lib/firestoreResilience';
import {
  createFirestoreSpatialAdapter,
  SpatialSessionStore,
} from '../lib/spatialStore';
import type {
  LatLng,
  SpatialMetricsSnapshot,
  SpatialScopeResult,
  TileBounds,
} from '../lib/spatialTypes';
import type { Note } from '../types';

export type SpatialScopeKey = 'map' | 'nearby' | 'ar' | 'embed';

const SPATIAL_IDLE_THRESHOLD_MS = 2 * 60_000;
const SPATIAL_CLUSTER_REFRESH_INTERVAL_MS = 90_000;

const IDLE_SCOPE: SpatialScopeResult = {
  notes: [],
  clusterCells: [],
  mode: 'idle',
  loading: false,
  isPartial: false,
  truncatedByBudget: false,
  error: null,
  offline: false,
  totalCoveredCells: 0,
  loadedCells: 0,
  failedCells: 0,
};

export interface SpatialNotesContextValue {
  enabled: boolean;
  mapScope: SpatialScopeResult;
  nearbyScope: SpatialScopeResult;
  arScope: SpatialScopeResult;
  embedScope: SpatialScopeResult;
  setMapViewport: (bounds: TileBounds | null, zoom: number) => void;
  setNearbyTarget: (origin: LatLng | null, radiusMeters: number) => void;
  setArTarget: (origin: LatLng | null) => void;
  setEmbedViewport: (bounds: TileBounds | null, zoom: number) => void;
  setEmbedRadiusTarget: (origin: LatLng | null, radiusMeters: number) => void;
  clearEmbedScope: () => void;
  loadMoreScope: (scopeKey: SpatialScopeKey) => Promise<SpatialScopeResult>;
  retryScope: (scopeKey: SpatialScopeKey) => Promise<SpatialScopeResult>;
  ensureNoteDetail: (noteId: string) => Promise<Note | null>;
  getCachedNote: (noteId: string) => Note | undefined;
  getMetricsSnapshot: () => SpatialMetricsSnapshot | null;
}

const SpatialNotesContext = createContext<SpatialNotesContextValue | null>(null);

async function fetchServerTimeMs(): Promise<number | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const response = await fetch('/api/health', { cache: 'no-store' });
    try {
      const data = (await response.json()) as { serverTimeMs?: unknown };
      if (typeof data?.serverTimeMs === 'number' && Number.isFinite(data.serverTimeMs)) {
        return data.serverTimeMs;
      }
    } catch {
      // Ignore parse failure
    }
    const dateHeader = response.headers?.get?.('date');
    if (dateHeader) {
      const parsed = Date.parse(dateHeader);
      if (Number.isFinite(parsed)) return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function reportSpatialAdapterError(error: unknown, operation: 'get' | 'list', path: string): void {
  try {
    handleFirestoreError(
      error,
      operation === 'get' ? OperationType.GET : OperationType.LIST,
      path
    );
  } catch {
    // handleFirestoreError logs without triggering unhandled rejections
  }
}

export interface SpatialNotesProviderProps {
  enabled: boolean;
  mapActive?: boolean;
  onRadiusTarget?: (center: LatLng | null, radiusMeters: number) => void;
  userUid: string | null;
  isAdmin?: boolean;
  children: React.ReactNode;
}

export function SpatialNotesProvider({
  enabled,
  mapActive = true,
  onRadiusTarget,
  userUid,
  isAdmin = false,
  children,
}: SpatialNotesProviderProps) {
  const importing = useImportActivity();
  const storeRef = useRef<SpatialSessionStore | null>(null);
  const clockOffsetRef = useRef(0);
  const signaturesRef = useRef<Record<string, string>>({});
  const mapActiveRef = useRef(mapActive);
  const lastActivityAtRef = useRef<number>(0);
  useEffect(() => {
    mapActiveRef.current = mapActive;
    if (!mapActive) {
      delete signaturesRef.current.map;
      storeRef.current?.clearScope('map');
    } else {
      lastActivityAtRef.current = Date.now();
    }
  }, [mapActive]);
  const [scopes, setScopes] = useState<{
    map: SpatialScopeResult;
    nearby: SpatialScopeResult;
    ar: SpatialScopeResult;
    embed: SpatialScopeResult;
  }>({
    map: IDLE_SCOPE,
    nearby: IDLE_SCOPE,
    ar: IDLE_SCOPE,
    embed: IDLE_SCOPE,
  });

  useLayoutEffect(() => {
    signaturesRef.current = {};
    lastActivityAtRef.current = Date.now();
    const adapter = createFirestoreSpatialAdapter(db, reportSpatialAdapterError);
    const store = new SpatialSessionStore({
      adapter,
      getAlignedNowMs: () => Date.now() + clockOffsetRef.current,
      syncServerClock: async () => {
        const serverMs = await fetchServerTimeMs();
        if (serverMs !== null) {
          clockOffsetRef.current = serverMs - Date.now();
        }
        return serverMs;
      },
    });
    storeRef.current = store;

    const syncSnapshots = () => {
      setScopes({
        map: store.getScopeSnapshot('map'),
        nearby: store.getScopeSnapshot('nearby'),
        ar: store.getScopeSnapshot('ar'),
        embed: store.getScopeSnapshot('embed'),
      });
    };

    const unsubscribe = store.subscribe(syncSnapshots);
    const unsubscribeQuota = subscribeQuotaState(() => {
      if (!isFirestoreQuotaBlocked()) void store.resumeScopes();
    });
    const markUserActive = () => {
      lastActivityAtRef.current = Date.now();
    };
    const refreshAreas = (ignoreIdle = false) => {
      const isVisible = typeof document === 'undefined' || !document.hidden;
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      const isActiveUser =
        ignoreIdle || Date.now() - lastActivityAtRef.current < SPATIAL_IDLE_THRESHOLD_MS;

      if (
        mapActiveRef.current &&
        isVisible &&
        isOnline &&
        isActiveUser &&
        !isFirestoreQuotaBlocked() &&
        store.getScopeSnapshot('map').mode === 'clusters'
      ) {
        void store.retryScope('map');
      }
    };
    const timer = window.setInterval(() => refreshAreas(false), SPATIAL_CLUSTER_REFRESH_INTERVAL_MS);

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      store.handleOffline();
    }

    const onOffline = () => {
      store.handleOffline();
    };
    const onOnline = () => {
      markUserActive();
      void store.handleOnline().then(() => refreshAreas(true));
    };
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        markUserActive();
        void store.handleVisibilityResume().then(() => refreshAreas(true));
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('offline', onOffline);
      window.addEventListener('online', onOnline);
      window.addEventListener('pointerdown', markUserActive, { passive: true });
      window.addEventListener('keydown', markUserActive, { passive: true });
      window.addEventListener('wheel', markUserActive, { passive: true });
      window.addEventListener('touchstart', markUserActive, { passive: true });
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    void fetchServerTimeMs().then((serverMs) => {
      if (serverMs !== null) {
        clockOffsetRef.current = serverMs - Date.now();
      }
    });

    return () => {
      window.clearInterval(timer);
      unsubscribeQuota();
      unsubscribe();
      if (typeof window !== 'undefined') {
        window.removeEventListener('offline', onOffline);
        window.removeEventListener('online', onOnline);
        window.removeEventListener('pointerdown', markUserActive);
        window.removeEventListener('keydown', markUserActive);
        window.removeEventListener('wheel', markUserActive);
        window.removeEventListener('touchstart', markUserActive);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      store.destroy();
      if (storeRef.current === store) {
        storeRef.current = null;
      }
    };
  }, [enabled]);

  useLayoutEffect(() => {
    const store = storeRef.current;
    if (store?.setIdentity(userUid, isAdmin)) void store.resumeScopes();
  }, [enabled, userUid, isAdmin]);

  useLayoutEffect(() => {
    storeRef.current?.suspendForImport(importing);
  }, [importing, enabled]);

  const setMapViewport = useCallback(
    (bounds: TileBounds | null, zoom: number) => {
      lastActivityAtRef.current = Date.now();
      if (!mapActive || !storeRef.current || !bounds) return;
      if (!enabled && mapQueryWindow(null, bounds, zoom)) {
        if (signaturesRef.current.map) storeRef.current.clearScope('map');
        delete signaturesRef.current.map;
        return;
      }
      const sig = `${zoom.toFixed(2)}:${bounds.north.toFixed(5)}:${bounds.south.toFixed(5)}:${bounds.east.toFixed(5)}:${bounds.west.toFixed(5)}`;
      if (signaturesRef.current.map === sig) return;
      signaturesRef.current.map = sig;
      void storeRef.current.setMapViewport(bounds, zoom, { scopeKey: 'map', summariesOnly: !enabled });
    },
    [enabled, mapActive]
  );

  const setNearbyTarget = useCallback(
    (origin: LatLng | null, radiusMeters: number) => {
      lastActivityAtRef.current = Date.now();
      if (!enabled) return onRadiusTarget?.(origin, radiusMeters);
      if (!storeRef.current) return;
      const sig = origin
        ? `${origin.lat.toFixed(5)}:${origin.lng.toFixed(5)}:${Math.round(radiusMeters)}`
        : 'none';
      if (signaturesRef.current.nearby === sig) return;
      signaturesRef.current.nearby = sig;
      void storeRef.current.setRadiusTarget('nearby', origin, radiusMeters);
    },
    [enabled, onRadiusTarget]
  );

  const setArTarget = useCallback(
    (origin: LatLng | null) => {
      lastActivityAtRef.current = Date.now();
      if (!enabled) return onRadiusTarget?.(origin, 100);
      if (!storeRef.current) return;
      const sig = origin ? `${origin.lat.toFixed(5)}:${origin.lng.toFixed(5)}:100` : 'none';
      if (signaturesRef.current.ar === sig) return;
      signaturesRef.current.ar = sig;
      void storeRef.current.setRadiusTarget('ar', origin, 100);
    },
    [enabled, onRadiusTarget]
  );

  const setEmbedViewport = useCallback(
    (bounds: TileBounds | null, zoom: number) => {
      lastActivityAtRef.current = Date.now();
      if (!enabled || !storeRef.current || !bounds) return;
      const sig = `vp:${zoom.toFixed(2)}:${bounds.north.toFixed(5)}:${bounds.south.toFixed(5)}:${bounds.east.toFixed(5)}:${bounds.west.toFixed(5)}`;
      if (signaturesRef.current.embed === sig) return;
      signaturesRef.current.embed = sig;
      void storeRef.current.setMapViewport(bounds, zoom, { scopeKey: 'embed' });
    },
    [enabled]
  );

  const setEmbedRadiusTarget = useCallback(
    (origin: LatLng | null, radiusMeters: number) => {
      lastActivityAtRef.current = Date.now();
      if (!enabled || !storeRef.current) return;
      const sig = origin
        ? `rad:${origin.lat.toFixed(5)}:${origin.lng.toFixed(5)}:${Math.round(radiusMeters)}`
        : 'none';
      if (signaturesRef.current.embed === sig) return;
      signaturesRef.current.embed = sig;
      void storeRef.current.setRadiusTarget('embed', origin, radiusMeters);
    },
    [enabled]
  );

  const clearEmbedScope = useCallback(() => {
    delete signaturesRef.current.embed;
    storeRef.current?.clearScope('embed');
  }, []);

  const loadMoreScope = useCallback(async (scopeKey: SpatialScopeKey) => {
    if (!storeRef.current) return IDLE_SCOPE;
    return storeRef.current.loadMoreForScope(scopeKey);
  }, []);

  const retryScope = useCallback(async (scopeKey: SpatialScopeKey) => {
    if (!storeRef.current) return IDLE_SCOPE;
    return storeRef.current.retryScope(scopeKey);
  }, []);

  const ensureNoteDetail = useCallback(async (noteId: string) => {
    if (!storeRef.current) return null;
    return storeRef.current.ensureNoteDetail(noteId);
  }, []);

  const getCachedNote = useCallback((noteId: string) => {
    return storeRef.current?.getCachedNote(noteId);
  }, []);

  const getMetricsSnapshot = useCallback(() => {
    return storeRef.current?.getMetricsSnapshot() ?? null;
  }, []);

  const mapScope = scopes.map;
  const nearbyScope = enabled ? scopes.nearby : IDLE_SCOPE;
  const arScope = enabled ? scopes.ar : IDLE_SCOPE;
  const embedScope = enabled ? scopes.embed : IDLE_SCOPE;

  const value = useMemo<SpatialNotesContextValue>(
    () => ({
      enabled,
      mapScope,
      nearbyScope,
      arScope,
      embedScope,
      setMapViewport,
      setNearbyTarget,
      setArTarget,
      setEmbedViewport,
      setEmbedRadiusTarget,
      clearEmbedScope,
      loadMoreScope,
      retryScope,
      ensureNoteDetail,
      getCachedNote,
      getMetricsSnapshot,
    }),
    [
      enabled,
      mapScope,
      nearbyScope,
      arScope,
      embedScope,
      setMapViewport,
      setNearbyTarget,
      setArTarget,
      setEmbedViewport,
      setEmbedRadiusTarget,
      clearEmbedScope,
      loadMoreScope,
      retryScope,
      ensureNoteDetail,
      getCachedNote,
      getMetricsSnapshot,
    ]
  );

  return (
    <SpatialNotesContext.Provider value={value}>
      {children}
    </SpatialNotesContext.Provider>
  );
}

export function useSpatialNotesOptional(): SpatialNotesContextValue | null {
  return useContext(SpatialNotesContext);
}

export function useSpatialNotes(): SpatialNotesContextValue {
  const ctx = useContext(SpatialNotesContext);
  if (!ctx) {
    throw new Error('useSpatialNotes must be used within a SpatialNotesProvider');
  }
  return ctx;
}
