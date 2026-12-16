import { useState, useEffect } from 'react';
import type { User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';

export type RoleResolutionStatus = 'guest' | 'loading' | 'resolved' | 'error';

interface AdminResolutionState {
  uid: string;
  isAdmin: boolean;
  status: Exclude<RoleResolutionStatus, 'guest' | 'loading'>;
  failure?: 'quota' | 'unavailable';
}

export const useAdmin = (user: User | null) => {
  const currentUid = user?.uid ?? null;
  const [resolution, setResolution] = useState<AdminResolutionState | null>(null);

  // Discard the previous session even when the same UID signs back in.
  if (resolution && resolution.uid !== currentUid) {
    setResolution(null);
  }
  const needsCheck = Boolean(currentUid && resolution?.uid !== currentUid);

  useEffect(() => {
    if (!currentUid || !needsCheck) {
      return;
    }

    let cancelled = false;

    const checkAdmin = async () => {
      try {
        // Check admins collection first (as used in firestore.rules)
        const adminDoc = await getDoc(doc(db, 'admins', currentUid));
        if (cancelled) return;

        if (adminDoc.exists()) {
          setResolution({ uid: currentUid, isAdmin: true, status: 'resolved' });
          return;
        }

        // Fallback check users collection for role
        const userDoc = await getDoc(doc(db, 'users', currentUid));
        if (cancelled) return;

        setResolution({
          uid: currentUid,
          isAdmin: userDoc.exists() && userDoc.data()?.role === 'admin',
          status: 'resolved',
        });
      } catch (error) {
        if (cancelled) return;
        console.error('Error checking admin status:', error);
        const quotaExceeded =
          (error as { code?: unknown } | null)?.code === 'resource-exhausted' ||
          (error instanceof Error && /quota (limit )?exceeded/i.test(error.message));
        setResolution({
          uid: currentUid,
          isAdmin: false,
          status: 'error',
          failure: quotaExceeded ? 'quota' : 'unavailable',
        });
      }
    };

    checkAdmin();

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
    retry: current?.status === 'error' ? () => setResolution(null) : undefined,
  };
};
