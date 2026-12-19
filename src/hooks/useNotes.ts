import { useQuotaRecovery } from './useQuotaRecovery';
import { useImportActivity } from './useImportActivity';
import { useState, useEffect, useCallback, useRef } from 'react';
import { User } from 'firebase/auth';
import { onSnapshot } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { startTrace, type PerformanceTraceHandle } from '../services/performance';
import type { TileBounds } from '../lib/spatialTypes';
import { Note } from '../types';
import {
  buildOwnerNotesQuery,
  buildPublicActiveNotesQuery,
  partitionNotesForViewer,
} from '../lib/notesQuery';

import {
  isAuthError,
  isFirestoreQuotaBlocked,
  isPermissionDeniedError as isResiliencePermissionDenied,
  isQuotaExhaustedError,
  notifyFirestoreQuotaExhausted,
} from '../lib/firestoreResilience';

const QUERY_CLOCK_SKEW_BUFFER_MS = 30_000;
const SKEW_FALLBACK_STEPS_MS = [120_000, 900_000, 3_600_000, 86_400_000] as const;
const HEALTH_ENDPOINT = '/api/health';

function isPermissionDeniedError(error: unknown): boolean {
  return isResiliencePermissionDenied(error);
}

async function fetchServerTimeMs(): Promise<number | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const response = await fetch(HEALTH_ENDPOINT, { cache: 'no-store' });
    try {
      const data = (await response.json()) as { serverTimeMs?: unknown };
      if (typeof data?.serverTimeMs === 'number' && Number.isFinite(data.serverTimeMs)) {
        return data.serverTimeMs;
      }
    } catch {
      // Fallback to HTTP Date header when JSON is absent or unparseable
    }

    const dateHeader = response.headers?.get?.('date');
    if (dateHeader) {
      const parsed = Date.parse(dateHeader);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function reportFirestoreListError(error: unknown) {
  try {
    handleFirestoreError(error, OperationType.LIST, 'notes');
  } catch {
    // handleFirestoreError already logs to logger/console and throws;
    // catch here so async Firestore onSnapshot callbacks never trigger an Unhandled Promise Rejection.
  }
}

interface SkewRetryState {
  userId: string | null;
  serverSynced: boolean;
  attempt: number;
  minAnchorMs: number;
}

export interface UseNotesOptions {
  skipPublic?: boolean;
  // undefined = legacy non-map view, null = waiting for a safe map viewport.
  mapBounds?: TileBounds | null;
  pauseAll?: boolean;
  initialOwnerPageSize?: number;
}

const DEFAULT_SPATIAL_OWNER_PAGE_SIZE = 200;

export const useNotes = (
  user: User | null,
  isAuthReady: boolean,
  options: UseNotesOptions = {}
) => {
  const { mapBounds } = options;
  const skipPublic = Boolean(options.skipPublic || mapBounds === null);
  const pauseAll = useImportActivity() || Boolean(options.pauseAll);
  const initialOwnerPageSize =
    options.initialOwnerPageSize ??
    (skipPublic || mapBounds !== undefined ? DEFAULT_SPATIAL_OWNER_PAGE_SIZE : 0);

  const [notes, setNotes] = useState<Note[]>([]);
  const [myNotes, setMyNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [queryCycle, setQueryCycle] = useState(0);
  const userId = user?.uid ?? null;
  const paginationScopeKey = `${userId ?? 'anon'}:${initialOwnerPageSize}`;
  const [ownerPagination, setOwnerPagination] = useState<{
    scopeKey: string;
    limit: number;
  }>({ scopeKey: paginationScopeKey, limit: initialOwnerPageSize });
  const ownerLimit =
    ownerPagination.scopeKey === paginationScopeKey
      ? ownerPagination.limit
      : initialOwnerPageSize;
  const [hasMoreOwnerState, setHasMoreOwnerState] = useState<{
    uid: string;
    hasMore: boolean;
  } | null>(null);
  const hasMoreMyNotes = Boolean(
    userId && hasMoreOwnerState?.uid === userId && hasMoreOwnerState.hasMore
  );

  const publicDocsRef = useRef<Note[]>([]);
  const ownerDocsRef = useRef<Note[]>([]);
  const clockOffsetMsRef = useRef(0);
  const skewStateRef = useRef<SkewRetryState>({
    userId: null,
    serverSynced: false,
    attempt: 0,
    minAnchorMs: 0,
  });

  const getAlignedNowMs = useCallback(() => Date.now() + clockOffsetMsRef.current, []);

  const syncServerClock = useCallback(async () => {
    const serverTimeMs = await fetchServerTimeMs();
    if (serverTimeMs !== null) {
      clockOffsetMsRef.current = serverTimeMs - Date.now();
    }
    return serverTimeMs;
  }, []);

  const recomputePartition = useCallback(
    (evalMs: number = getAlignedNowMs()) => {
      const { activeNotes, myNotes: nextMyNotes } = partitionNotesForViewer(
        publicDocsRef.current,
        ownerDocsRef.current,
        userId,
        evalMs
      );
      setNotes(activeNotes);
      setMyNotes(nextMyNotes);
    },
    [userId, getAlignedNowMs]
  );

  const loadMoreMyNotes = useCallback(() => {
    setOwnerPagination((prev) => {
      const current = prev.scopeKey === paginationScopeKey ? prev.limit : initialOwnerPageSize;
      return {
        scopeKey: paginationScopeKey,
        limit:
          current > 0
            ? current + DEFAULT_SPATIAL_OWNER_PAGE_SIZE
            : DEFAULT_SPATIAL_OWNER_PAGE_SIZE,
      };
    });
  }, [paginationScopeKey, initialOwnerPageSize]);

  const refresh = useCallback(() => {
    skewStateRef.current = {
      userId,
      serverSynced: false,
      attempt: 0,
      minAnchorMs: 0,
    };
    recomputePartition(getAlignedNowMs());
    if (!skipPublic && !isFirestoreQuotaBlocked()) {
      setQueryCycle((c) => c + 1);
    }
    void syncServerClock();
  }, [userId, skipPublic, recomputePartition, getAlignedNowMs, syncServerClock]);

  // Pre-align clock offset with authoritative server UTC time on mount
  const recovery = useQuotaRecovery();
  useEffect(() => {
    void syncServerClock();
  }, [syncServerClock]);

  // Firestore keeps healthy listeners current while the tab is hidden.
  const publicListenerFailed = useRef(false);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (publicListenerFailed.current && !isFirestoreQuotaBlocked()) refresh();
        else recomputePartition(getAlignedNowMs());
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [refresh, recomputePartition, getAlignedNowMs]);

  const initialLoadTraceRef = useRef<PerformanceTraceHandle | null>(null);
  const hasRecordedInitialLoadRef = useRef(false);

  const publicReady = useRef(false);
  const ownerReady = useRef(false);
  const finishIfReady = useCallback(() => {
    if (!publicReady.current || !ownerReady.current) return;
    setLoading(false);
    if (!hasRecordedInitialLoadRef.current) {
      hasRecordedInitialLoadRef.current = true;
      initialLoadTraceRef.current?.stop({
        public_notes_count: publicDocsRef.current.length,
        owner_notes_count: ownerDocsRef.current.length,
      });
      initialLoadTraceRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!isAuthReady || pauseAll) return;

    let isActive = true;
    let retryingPublic = false;
    publicReady.current = skipPublic;

    if (!hasRecordedInitialLoadRef.current && !initialLoadTraceRef.current) {
      initialLoadTraceRef.current = startTrace('notes_initial_load', {
        authenticated: userId ? 'true' : 'false',
        spatial_mode: skipPublic ? 'true' : 'false',
      });
    }

    if (skewStateRef.current.userId !== userId) {
      skewStateRef.current = {
        userId,
        serverSynced: false,
        attempt: 0,
        minAnchorMs: 0,
      };
    }

    const anchorMs = Math.max(
      skewStateRef.current.minAnchorMs,
      getAlignedNowMs() + QUERY_CLOCK_SKEW_BUFFER_MS
    );

    const handlePublicError = async (error: unknown) => {
      try {
        if (!isActive) return;

        if (isQuotaExhaustedError(error)) {
          notifyFirestoreQuotaExhausted();
          reportFirestoreListError(error);
          // Preserve already-loaded public docs (recomputePartition still prunes expired notes)
          recomputePartition(getAlignedNowMs());
          publicReady.current = true;
          finishIfReady();
          return;
        }

        if (isPermissionDeniedError(error) && !retryingPublic) {
          const skewState = skewStateRef.current;

          if (!skewState.serverSynced) {
            retryingPublic = true;
            skewState.serverSynced = true;
            const serverTimeMs = await syncServerClock();
            if (!isActive) return;

            if (serverTimeMs !== null) {
              skewState.minAnchorMs = Math.max(
                anchorMs + 1,
                serverTimeMs + QUERY_CLOCK_SKEW_BUFFER_MS
              );
              setQueryCycle((c) => c + 1);
              return;
            }
          }

          if (skewState.attempt < SKEW_FALLBACK_STEPS_MS.length) {
            retryingPublic = true;
            const stepMs = SKEW_FALLBACK_STEPS_MS[skewState.attempt];
            skewState.attempt += 1;
            skewState.minAnchorMs = Math.max(
              anchorMs + 1,
              skewState.minAnchorMs + 1,
              getAlignedNowMs() + stepMs,
              Date.now() + stepMs
            );
            setQueryCycle((c) => c + 1);
            return;
          }
        }

        reportFirestoreListError(error);
        publicReady.current = true;
        finishIfReady();
      } catch (unexpected) {
        reportFirestoreListError(unexpected);
        publicReady.current = true;
        finishIfReady();
      }
    };

    publicListenerFailed.current = false;
    let unsubscribePublic: (() => void) | undefined;
    if (skipPublic || mapBounds === null) {
      publicDocsRef.current = [];
      publicReady.current = true;
      recomputePartition(getAlignedNowMs());
      finishIfReady();
    } else if (isFirestoreQuotaBlocked()) {
      publicListenerFailed.current = true;
      recomputePartition(getAlignedNowMs());
      publicReady.current = true;
      finishIfReady();
    } else {
      const publicQuery = buildPublicActiveNotesQuery(db, anchorMs, mapBounds);
      unsubscribePublic = onSnapshot(
        publicQuery,
        (snapshot) => {
          if (!isActive) return;
          skewStateRef.current.attempt = 0;
          skewStateRef.current.serverSynced = false;
          skewStateRef.current.minAnchorMs = 0;

          publicDocsRef.current = snapshot.docs.map((docSnap) => ({
            id: docSnap.id,
            ...docSnap.data(),
          })) as Note[];
          publicReady.current = true;
          recomputePartition(getAlignedNowMs());
          finishIfReady();
        },
        (error) => {
          if (!isActive) return;
          publicListenerFailed.current = true;
          void handlePublicError(error);
        }
      );
    }

    return () => {
      isActive = false;
      publicReady.current = false;
      unsubscribePublic?.();
    };
  }, [recovery, isAuthReady, pauseAll, skipPublic, mapBounds, userId, queryCycle, recomputePartition,
    getAlignedNowMs, syncServerClock, finishIfReady]);

  // Map pans must never reconnect the owner's subscription.
  useEffect(() => {
    if (!isAuthReady || pauseAll) return;
    let isActive = true;
    ownerReady.current = !userId;
    let unsubscribeOwner: (() => void) | undefined;
    if (userId) {
      if (isFirestoreQuotaBlocked()) {
        ownerReady.current = true;
        recomputePartition(getAlignedNowMs());
        finishIfReady();
        return () => {
          isActive = false;
          ownerReady.current = false;
          ownerDocsRef.current = [];
        };
      }
      const pageSizeArg = ownerLimit > 0 ? ownerLimit : undefined;
      const ownerQuery = buildOwnerNotesQuery(db, userId, pageSizeArg);
      unsubscribeOwner = onSnapshot(
        ownerQuery,
        (snapshot) => {
          if (!isActive) return;
          ownerDocsRef.current = snapshot.docs.map((docSnap) => ({
            id: docSnap.id,
            ...docSnap.data(),
          })) as Note[];
          setHasMoreOwnerState({
            uid: userId,
            hasMore: Boolean(pageSizeArg && snapshot.docs.length >= pageSizeArg),
          });
          ownerReady.current = true;
          recomputePartition(getAlignedNowMs());
          finishIfReady();
        },
        (error) => {
          if (!isActive) return;
          if (isQuotaExhaustedError(error)) {
            notifyFirestoreQuotaExhausted();
          }
          // Fail closed on private/owner notes if authentication or permission fails
          if (isAuthError(error) || isPermissionDeniedError(error)) {
            ownerDocsRef.current = [];
            recomputePartition(getAlignedNowMs());
          }
          reportFirestoreListError(error);
          ownerReady.current = true;
          finishIfReady();
        }
      );
    } else {
      ownerDocsRef.current = [];
      recomputePartition(getAlignedNowMs());
      finishIfReady();
    }

    return () => {
      isActive = false;
      ownerReady.current = false;
      ownerDocsRef.current = [];
      unsubscribeOwner?.();
    };
  }, [recovery, isAuthReady, pauseAll, userId, ownerLimit, recomputePartition, getAlignedNowMs, finishIfReady]);

  return { notes, myNotes, loading, refresh, hasMoreMyNotes, loadMoreMyNotes };
};
