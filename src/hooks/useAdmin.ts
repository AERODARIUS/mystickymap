import { useState, useEffect } from 'react';
import { User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';

export type RoleResolutionStatus = 'guest' | 'loading' | 'resolved' | 'error';

interface AdminResolutionState {
  uid: string | null;
  isAdmin: boolean;
  status: Exclude<RoleResolutionStatus, 'guest' | 'loading'>;
}

export const useAdmin = (user: User | null) => {
  const currentUid = user?.uid ?? null;
  const [resolution, setResolution] = useState<AdminResolutionState | null>(null);

  useEffect(() => {
    if (!currentUid) {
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
        setResolution({ uid: currentUid, isAdmin: false, status: 'error' });
      }
    };

    checkAdmin();

    return () => {
      cancelled = true;
    };
  }, [currentUid]);

  if (!currentUid) {
    return {
      isAdmin: false,
      loading: false,
      roleStatus: 'guest' as RoleResolutionStatus,
      resolvedUid: null as string | null,
    };
  }

  if (!resolution || resolution.uid !== currentUid) {
    return {
      isAdmin: false,
      loading: true,
      roleStatus: 'loading' as RoleResolutionStatus,
      resolvedUid: null as string | null,
    };
  }

  return {
    isAdmin: resolution.isAdmin,
    loading: false,
    roleStatus: resolution.status as RoleResolutionStatus,
    resolvedUid: resolution.uid,
  };
};
