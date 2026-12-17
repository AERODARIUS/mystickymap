import { useState, useEffect, useRef } from 'react';
import type { User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import {
  classifyFirestoreError,
  type FirestoreFailureCategory,
  isFirestoreQuotaBlocked,
  notifyFirestoreQuotaExhausted,
  notifyFirestoreRecovered,
} from '../lib/firestoreResilience';

export type RoleResolutionStatus = 'guest' | 'loading' | 'resolved' | 'error';

interface AdminResolutionState {
  uid: string;
  isAdmin: boolean;
  status: Exclude<RoleResolutionStatus, 'guest' | 'loading'>;
  failure?: FirestoreFailureCategory;
}

export const useAdmin = (user: User | null) => {
  const currentUid = user?.uid ?? null;
  const [resolution, setResolution] = useState<AdminResolutionState | null>(null);
  const manualRetryBypassUidRef = useRef<string | null>(null);

  // Discard the previous session even when the same UID signs back in.
  if (resolution && resolution.uid !== currentUid) {
    setResolution(null);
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
        // Check admins collection first (as used in firestore.rules)
        const adminDoc = await getDoc(doc(db, 'admins', currentUid));
        if (cancelled) return;
        notifyFirestoreRecovered();

        if (adminDoc.exists()) {
          setResolution({ uid: currentUid, isAdmin: true, status: 'resolved' });
          return;
        }

        // Fallback check users collection for role
        const userDoc = await getDoc(doc(db, 'users', currentUid));
        if (cancelled) return;
        notifyFirestoreRecovered();

        setResolution({
          uid: currentUid,
          isAdmin: userDoc.exists() && userDoc.data()?.role === 'admin',
          status: 'resolved',
        });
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
