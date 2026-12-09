import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  analyzeShareableFilters,
  buildShareableFilterUrl,
  type BuildShareUrlResult,
  sanitizePayloadForPublicSharing,
  type ShareabilityAnalysis,
  type SharedGeographicArea,
} from '../lib/filterUrlCodec';
import { copyTextToClipboard } from '../lib/clipboard';
import { getPathForView } from '../lib/viewRouting';
import { useGroupFilter } from '../context/GroupFilterContext';
import type { NearbyNoteFilters, NearbyTab } from '../lib/noteFilters';

export type ShareGeographicScope = 'filters_only' | 'filters_and_area';

export interface UseShareFiltersOptions {
  isOpen: boolean;
  view: 'map' | 'anchor';
  effectiveTab?: NearbyTab;
  candidateGeoArea: SharedGeographicArea | null;
  filtersOverride?: NearbyNoteFilters;
}

export function useShareFilters({
  isOpen,
  view,
  effectiveTab = 'nearby',
  candidateGeoArea,
  filtersOverride,
}: UseShareFiltersOptions) {
  const { preferences, sharedFilters } = useGroupFilter();
  const activeFilters = filtersOverride ?? sharedFilters;

  const [geoScope, setGeoScopeState] = useState<ShareGeographicScope>('filters_only');
  const [urlState, setUrlState] = useState<{
    key: string;
    result: BuildShareUrlResult;
  } | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  const analysis = useMemo<ShareabilityAnalysis>(
    () => analyzeShareableFilters(activeFilters, preferences, effectiveTab),
    [activeFilters, preferences, effectiveTab]
  );

  const selectedGeoArea =
    geoScope === 'filters_and_area' && candidateGeoArea ? candidateGeoArea : null;

  const setGeoScope = useCallback((nextScope: ShareGeographicScope) => {
    setGeoScopeState(nextScope);
    setCopyState('idle');
  }, []);

  const payload = useMemo(
    () =>
      sanitizePayloadForPublicSharing(activeFilters, preferences, {
        includeSearchTerm: true,
        geoArea: selectedGeoArea,
      }),
    [activeFilters, preferences, selectedGeoArea]
  );

  const requestKey = useMemo(
    () => (isOpen && analysis.canShare ? `${view}:${JSON.stringify(payload)}` : ''),
    [isOpen, analysis.canShare, view, payload]
  );

  useEffect(() => {
    if (!isOpen || !analysis.canShare || !requestKey) return;

    let cancelled = false;
    const origin =
      typeof window !== 'undefined' && window.location.origin && window.location.origin !== 'null'
        ? window.location.origin
        : 'https://spotheon.app';
    const pathname = getPathForView(view);
    const currentSearch =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search)
        : undefined;

    void buildShareableFilterUrl({
      origin,
      pathname,
      payload,
      preserveUnknownParams: currentSearch,
    }).then((res) => {
      if (cancelled) return;
      setUrlState({ key: requestKey, result: res });
    });

    return () => {
      cancelled = true;
    };
  }, [isOpen, analysis.canShare, requestKey, view, payload]);

  const urlResult =
    isOpen && analysis.canShare && urlState?.key === requestKey ? urlState.result : null;
  const isBuilding = isOpen && analysis.canShare && urlState?.key !== requestKey;

  const copyLink = useCallback(async () => {
    if (!urlResult || !urlResult.ok) return false;
    const copied = await copyTextToClipboard(urlResult.url);
    setCopyState(copied ? 'copied' : 'failed');
    return copied;
  }, [urlResult]);

  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const triggerNativeShare = useCallback(
    async (title: string, text?: string) => {
      if (!urlResult || !urlResult.ok || !canNativeShare) return;
      try {
        await navigator.share({
          title,
          text,
          url: urlResult.url,
        });
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        await copyLink();
      }
    },
    [urlResult, canNativeShare, copyLink]
  );

  return {
    geoScope,
    setGeoScope,
    analysis,
    selectedGeoArea,
    urlResult,
    isBuilding,
    copyState,
    copyLink,
    canNativeShare,
    triggerNativeShare,
  };
}
