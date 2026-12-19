import { useQuotaRecovery } from './useQuotaRecovery';
import { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import { collection, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import {
  isFirestoreQuotaBlocked,
  isQuotaExhaustedError,
  notifyFirestoreQuotaExhausted,
} from '../lib/firestoreResilience';
import { CustomMap } from '../types';

interface CustomMapsSnapshotState {
  scopeKey: string;
  maps: CustomMap[];
  loaded: boolean;
  error: string | null;
}

export function useCustomMaps(user: User | null, enabled: boolean = true) {
  const userId = user?.uid ?? null;
  const scopeKey = userId && enabled ? userId : 'inactive';

  const [state, setState] = useState<CustomMapsSnapshotState>({
    scopeKey: 'inactive',
    maps: [],
    loaded: false,
    error: null,
  });

  const recovery = useQuotaRecovery();
  useEffect(() => {
    if (!userId || !enabled) return;
    if (isFirestoreQuotaBlocked()) return;

    let cancelled = false;
    let unsubscribe = () => {};
    let fallbackTimer: number | null = null;

    try {
      const q = query(
        collection(db, 'customMaps'),
        where('ownerId', '==', userId),
        orderBy('updatedAt', 'desc')
      );

      unsubscribe = onSnapshot(
        q,
        (snapshot) => {
          if (cancelled) return;
          const items = snapshot.docs.map((docSnap) => ({
            id: docSnap.id,
            ...docSnap.data(),
          })) as CustomMap[];
          setState({
            scopeKey: userId,
            maps: items,
            loaded: true,
            error: null,
          });
        },
        (err) => {
          if (cancelled) return;
          if (isQuotaExhaustedError(err)) {
            notifyFirestoreQuotaExhausted();
          }
          setState({
            scopeKey: userId,
            maps: [],
            loaded: true,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      );
    } catch {
      fallbackTimer = window.setTimeout(() => {
        if (!cancelled) {
          setState({
            scopeKey: userId,
            maps: [],
            loaded: true,
            error: null,
          });
        }
      }, 0);
    }

    return () => {
      cancelled = true;
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
      unsubscribe();
    };
  }, [recovery, userId, enabled]);

  const isActive = Boolean(userId && enabled);
  const isSynced = state.scopeKey === scopeKey;

  return {
    maps: isActive && isSynced ? state.maps : [],
    loading: isActive ? !(isSynced && state.loaded) : false,
    error: isActive && isSynced ? state.error : null,
  };
}
