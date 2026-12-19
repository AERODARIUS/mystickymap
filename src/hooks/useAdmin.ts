import { useState, useEffect, useRef } from 'react';
import type { User } from 'firebase/auth';
import { useQuotaRecovery } from './useQuotaRecovery';
import { doc, getDocFromServer } from 'firebase/firestore';
import { db } from '../firebase';
import {
  classifyFirestoreError,
  type FirestoreFailureCategory,
  isFirestoreQuotaBlocked,
  notifyFirestoreQuotaExhausted,
  probeQuotaRecovery,
} from '../lib/firestoreResilience';

export type RoleResolutionStatus = 'guest' | 'loading' | 'resolved' | 'error';

interface AdminResolutionState {
  uid: string;
  isAdmin: boolean;
  status: Exclude<RoleResolutionStatus, 'guest' | 'loading'>;
  failure?: FirestoreFailureCategory;
}

export const useAdmin = (user: User | null) => {
  const recovery = useQuotaRecovery();
  const currentUid = user?.uid ?? null;
  const [resolution, setResolution] = useState<AdminResolutionState | null>(null);
  const manualRetryBypassUidRef = useRef<string | null>(null);

  // Discard the previous session even when the same UID signs back in.
  if (resolution && resolution.uid !== currentUid) {
    setResolution(null);
  }
  const [lastRecovery, setLastRecovery] = useState(recovery);
  if (lastRecovery !== recovery) {
    setLastRecovery(recovery);
    if (resolution?.failure === 'quota') setResolution(null);
  }
  const needsCheck = Boolean(currentUid && resolution?.uid !== currentUid);

  useEffect(() => {
    if (!currentUid || !needsCheck) {
      return;
    }

    const bypassQuotaCooldown = manualRetryBypassUidRef.current === currentUid;
    manualRetryBypassUidRef.current = null;

    if (!bypassQuotaCooldown && isFirestoreQuotaBlocked()) {
      const timer = window.setTimeout(() => {
        setResolution({
          uid: currentUid,
          isAdmin: false,
          status: 'error',
          failure: 'quota',
        });
      }, 0);
      return () => window.clearTimeout(timer);
    }

    let cancelled = false;

    const checkAdmin = async () => {
      try {
        // Only admins/{uid} is authoritative in rules. A profile can be user-created.
        const readRole = async () => {
          const snap = await getDocFromServer(doc(db, 'admins', currentUid));
          if (cancelled || snap.metadata?.fromCache || snap.metadata?.hasPendingWrites) {
            throw new Error('Unverified role response');
          }
          return snap.exists();
        };
        let verified: boolean | undefined;
        if (bypassQuotaCooldown && isFirestoreQuotaBlocked()) {
          const recovered = await probeQuotaRecovery(async () => { verified = await readRole(); });
          if (cancelled) return;
          if (!recovered) throw { code: 'resource-exhausted' };
        }
        const isAdmin = verified ?? await readRole();
        if (!cancelled) setResolution({ uid: currentUid, isAdmin, status: 'resolved' });
      } catch (error) {
        if (cancelled) return;
        console.error('Error checking admin status:', error);
        const failure = classifyFirestoreError(error);
        if (failure === 'quota') {
          notifyFirestoreQuotaExhausted();
        }
        setResolution({
          uid: currentUid,
          isAdmin: false,
          status: 'error',
          failure,
        });
      }
    };

    void checkAdmin();

    return () => {
      cancelled = true;
    };
  }, [currentUid, needsCheck]);

  const current = resolution?.uid === currentUid ? resolution : null;
  const roleStatus: RoleResolutionStatus = current?.status ?? (currentUid ? 'loading' : 'guest');
  return {
    isAdmin: current?.isAdmin ?? false,
    loading: needsCheck,
    roleStatus,
    resolvedUid: current?.uid ?? null,
    failure: current?.failure,
    retry:
      current?.status === 'error'
        ? () => {
            manualRetryBypassUidRef.current = currentUid;
            setResolution(null);
          }
        : undefined,
  };
};
