import { useQuotaRecovery } from './useQuotaRecovery';
import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import {
  isFirestoreQuotaBlocked,
  isQuotaExhaustedError,
  notifyFirestoreQuotaExhausted,
} from '../lib/firestoreResilience';
import {
  CustomMapGlobalSettings,
  CustomMapLimits,
  UserCustomMapUsage,
} from '../types';
import {
  DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS,
  getCurrentMonthKey,
  getEffectiveMonthlyLoads,
  resolveEffectiveLimits,
} from '../lib/customMaps';

export function useCustomMapConfig(userId?: string | null) {
  const [settings, setSettings] = useState<CustomMapGlobalSettings>(
    DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS
  );
  const [usageState, setUsageState] = useState<{
    ownerKey: string | null;
    data: UserCustomMapUsage | null;
  }>({ ownerKey: null, data: null });
  const [loading, setLoading] = useState(true);

  const recovery = useQuotaRecovery();
  useEffect(() => {
    if (isFirestoreQuotaBlocked()) {
      const timer = window.setTimeout(() => {
        setSettings(DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS);
        setLoading(false);
      }, 0);
      return () => window.clearTimeout(timer);
    }

    let cancelled = false;
    let unsubscribe = () => {};
    let fallbackTimer: number | null = null;

    try {
      unsubscribe = onSnapshot(
        doc(db, 'customMapSettings', 'global'),
        (snap) => {
          if (cancelled) return;
          if (snap.exists()) {
            const data = snap.data() as Partial<CustomMapGlobalSettings>;
            setSettings({
              enabled: data.enabled ?? true,
              maxMapsPerUser:
                typeof data.maxMapsPerUser === 'number'
                  ? data.maxMapsPerUser
                  : DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS.maxMapsPerUser,
              maxNotesPerMap:
                typeof data.maxNotesPerMap === 'number'
                  ? data.maxNotesPerMap
                  : DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS.maxNotesPerMap,
              maxAuthorizedWebsitesPerMap:
                typeof data.maxAuthorizedWebsitesPerMap === 'number'
                  ? data.maxAuthorizedWebsitesPerMap
                  : DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS.maxAuthorizedWebsitesPerMap,
              monthlyLoadsPerUser:
                typeof data.monthlyLoadsPerUser === 'number'
                  ? data.monthlyLoadsPerUser
                  : DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS.monthlyLoadsPerUser,
              updatedAt: data.updatedAt,
              updatedBy: data.updatedBy,
            });
          } else {
            setSettings(DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS);
          }
          setLoading(false);
        },
        (err) => {
          if (!cancelled) {
            if (isQuotaExhaustedError(err)) {
              notifyFirestoreQuotaExhausted();
            }
            setSettings(DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS);
            setLoading(false);
          }
        }
      );
    } catch {
      fallbackTimer = window.setTimeout(() => {
        if (!cancelled) {
          setSettings(DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS);
          setLoading(false);
        }
      }, 0);
    }

    return () => {
      cancelled = true;
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
      unsubscribe();
    };
  }, [recovery]);

  useEffect(() => {
    if (!userId || isFirestoreQuotaBlocked()) return;

    let cancelled = false;
    let unsubscribe = () => {};

    try {
      unsubscribe = onSnapshot(
        doc(db, 'userCustomMapUsage', userId),
        (snap) => {
          if (cancelled) return;
          if (snap.exists()) {
            setUsageState({ ownerKey: userId, data: snap.data() as UserCustomMapUsage });
          } else {
            setUsageState({
              ownerKey: userId,
              data: {
                userId,
                monthKey: getCurrentMonthKey(),
                loadsCount: 0,
              },
            });
          }
        },
        (err) => {
          if (!cancelled) {
            if (isQuotaExhaustedError(err)) {
              notifyFirestoreQuotaExhausted();
            }
            setUsageState({ ownerKey: userId, data: null });
          }
        }
      );
    } catch {
      // Ignore mocked Firestore errors in test environments
    }

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [recovery, userId]);

  const usage = userId && usageState.ownerKey === userId ? usageState.data : null;
  const limits: CustomMapLimits = resolveEffectiveLimits(settings, usage);
  const monthlyLoads = getEffectiveMonthlyLoads(usage);

  return {
    settings,
    usage,
    limits,
    monthlyLoads,
    isFeatureEnabled: settings.enabled,
    loading,
  };
}
