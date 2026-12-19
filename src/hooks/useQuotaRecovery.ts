import { useSyncExternalStore } from 'react';
import { recoveryVersion, subscribeQuotaState } from '../lib/firestoreResilience';

export function useQuotaRecovery() {
  return useSyncExternalStore(subscribeQuotaState, recoveryVersion, recoveryVersion);
}
