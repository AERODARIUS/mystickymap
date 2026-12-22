import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Note } from '../types';
import { filterAreas, parseAreaFacet } from '../lib/areaMarkers';
import { isNotePubliclyDiscoverable } from '../lib/notesQuery';
import { isValidCoordinate, latLngToTile } from '../lib/spatialGrid';
import type { SpatialClusterCellDoc } from '../lib/spatialTypes';
import {
  countUnicodeCodePoints,
  getSelectionExplicitCount,
  isValueSelected,
  MAX_AUTHOR_SELECTIONS,
  MAX_EMOJI_SELECTIONS,
  MAX_GROUP_SELECTIONS,
  MAX_SEARCH_TERM_CODE_POINTS,
  type SelectionState,
  sliceUnicodeCodePoints,
  toggleSelectionValue,
} from '../lib/filterSelection';
import {
  buildGroupFilterPreferences,
  DEFAULT_GROUP_FILTER_PREFS,
  filterNotesByGroup,
  getGroupKey,
  getGroupSelectionState,
  type GroupFilterPreferences,
  loadGroupFilterPreferences,
  normalizeGroupName,
  saveGroupFilterPreferences,
  trimOverflowingGroupPreferences,
} from '../lib/groups';
import {
  clearAllAuthorsInFilters,
  clearAllEmojisInFilters,
  countActiveExtraFilters,
  createDefaultNearbyFilters,
  extractNoteFilterFacets,
  getAuthorSelectionState,
  getEmojiSelectionState,
  loadSharedNoteFilters,
  type NearbyNoteFilters,
  type NoteFilterFacets,
  saveSharedNoteFilters,
  selectAllAuthorsInFilters,
  selectAllEmojisInFilters,
  trimOverflowingAuthorFilters,
  trimOverflowingEmojiFilters,
} from '../lib/noteFilters';
import {
  buildShareableFilterUrl,
  decodeFilterUrlSearch,
  encodePayloadToSearchParams,
  type FilterUrlDecodeErrorReason,
  mergeFilterSearchParams,
  parseConventionalFilterUrlSearch,
  sanitizePayloadForPublicSharing,
  SHARE_URL_LENGTH_BUDGET,
  type SharedGeographicArea,
  stripFilterSearchParams,
} from '../lib/filterUrlCodec';

export interface GroupFilterEntry {
  key: string;
  label: string;
  count: number;
  isAvailable: boolean;
}

export interface FilterLimitFeedback {
  field: 'groups' | 'emojis' | 'authors' | 'search_term';
  mode?: 'include' | 'exclude';
  limit: number;
  nonce: number;
}

export interface LegacyOverflowIssue {
  field: 'groups' | 'emojis' | 'authors';
  mode: 'include' | 'exclude';
  count: number;
  limit: number;
}

export type SharedUrlStatus = 'none' | 'loading' | 'active' | 'error';

export interface GroupFilterContextValue {
  notes: Note[];
  mapAreas?: ReturnType<typeof filterAreas>;
  discoveryFacets: NoteFilterFacets;
  availableGroups: string[];
  filterEntries: GroupFilterEntry[];
  preferences: GroupFilterPreferences;
  groupSelectionState: SelectionState<string>;
  authorSelectionState: SelectionState<string>;
  emojiSelectionState: SelectionState<string>;
  isFilterActive: boolean;
  isUnrestricted: boolean;
  includeUngrouped: boolean;
  selectedGroupKeys: ReadonlySet<string>;
  excludedGroupKeys: ReadonlySet<string>;
  isGroupSelected: (groupNameOrKey: string) => boolean;
  toggleGroup: (groupNameOrKey: string, labelHint?: string) => boolean;
  toggleUngrouped: () => void;
  selectAll: () => void;
  clearAll: () => void;
  resetFilters: () => void;
  filterNotes: <T extends Pick<Note, 'group'>>(items: ReadonlyArray<T>) => T[];
  ungroupedCount: number;
  sharedFilters: NearbyNoteFilters;
  setSharedFilters: React.Dispatch<React.SetStateAction<NearbyNoteFilters>>;
  setSharedSearchTerm: (rawValue: string) => void;
  activeSharedFiltersCount: number;
  resetSharedFilters: () => void;
  resetAllFilters: () => void;
  limitFeedback: FilterLimitFeedback | null;
  reportLimitFeedback: (
    field: FilterLimitFeedback['field'],
    limit: number,
    mode?: 'include' | 'exclude'
  ) => void;
  clearLimitFeedback: () => void;
  legacyOverflowIssues: LegacyOverflowIssue[];
  resolveLegacyOverflow: (
    field: LegacyOverflowIssue['field'],
    action: 'trim' | 'select_all' | 'clear_all'
  ) => void;
  isSharedSession: boolean;
  isSharedSessionBannerDismissed: boolean;
  dismissSharedSessionBanner: () => void;
  sharedUrlStatus: SharedUrlStatus;
  sharedUrlError: FilterUrlDecodeErrorReason | null;
  sharedUrlBudgetExceeded: boolean;
  sharedGeoArea: SharedGeographicArea | null;
  setSharedGeoArea: React.Dispatch<React.SetStateAction<SharedGeographicArea | null>>;
  exitSharedSession: () => void;
  dismissSharedUrlError: () => void;
}

const DEFAULT_SHARED_FILTERS = createDefaultNearbyFilters('nearby');
const EMPTY_FACETS: NoteFilterFacets = extractNoteFilterFacets([]);

const fallbackContextValue: GroupFilterContextValue = {
  notes: [],
  discoveryFacets: EMPTY_FACETS,
  availableGroups: [],
  filterEntries: [],
  preferences: DEFAULT_GROUP_FILTER_PREFS,
  groupSelectionState: { mode: 'all' },
  authorSelectionState: { mode: 'all' },
  emojiSelectionState: { mode: 'all' },
  isFilterActive: false,
  isUnrestricted: true,
  includeUngrouped: true,
  selectedGroupKeys: new Set<string>(),
  excludedGroupKeys: new Set<string>(),
  isGroupSelected: () => true,
  toggleGroup: () => true,
  toggleUngrouped: () => {},
  selectAll: () => {},
  clearAll: () => {},
  resetFilters: () => {},
  filterNotes: <T extends Pick<Note, 'group'>>(items: ReadonlyArray<T>) => items as T[],
  ungroupedCount: 0,
  sharedFilters: DEFAULT_SHARED_FILTERS,
  setSharedFilters: () => {},
  setSharedSearchTerm: () => {},
  activeSharedFiltersCount: 0,
  resetSharedFilters: () => {},
  resetAllFilters: () => {},
  limitFeedback: null,
  reportLimitFeedback: () => {},
  clearLimitFeedback: () => {},
  legacyOverflowIssues: [],
  resolveLegacyOverflow: () => {},
  isSharedSession: false,
  isSharedSessionBannerDismissed: false,
  dismissSharedSessionBanner: () => {},
  sharedUrlStatus: 'none',
  sharedUrlError: null,
  sharedUrlBudgetExceeded: false,
  sharedGeoArea: null,
  setSharedGeoArea: () => {},
  exitSharedSession: () => {},
  dismissSharedUrlError: () => {},
};

const GroupFilterContext = createContext<GroupFilterContextValue>(fallbackContextValue);

interface BootFilterState {
  preferences: GroupFilterPreferences;
  sharedFilters: NearbyNoteFilters;
  sharedGeoArea: SharedGeographicArea | null;
  isSharedSession: boolean;
  sharedUrlStatus: SharedUrlStatus;
  sharedUrlError: FilterUrlDecodeErrorReason | null;
}

function readBootFilterState(): BootFilterState {
  if (typeof window === 'undefined') {
    return {
      preferences: loadGroupFilterPreferences(),
      sharedFilters: loadSharedNoteFilters(),
      sharedGeoArea: null,
      isSharedSession: false,
      sharedUrlStatus: 'none',
      sharedUrlError: null,
    };
  }

  const parsed = parseConventionalFilterUrlSearch(window.location.search);
  if (parsed.status === 'ok') {
    return {
      preferences: parsed.payload.groupPreferences,
      sharedFilters: parsed.payload.filters,
      sharedGeoArea: parsed.payload.geoArea,
      isSharedSession: true,
      sharedUrlStatus: 'active',
      sharedUrlError: null,
    };
  }

  if (parsed.status === 'compressed') {
    return {
      preferences: { ...DEFAULT_GROUP_FILTER_PREFS, groupLabels: {} },
      sharedFilters: createDefaultNearbyFilters('nearby'),
      sharedGeoArea: null,
      isSharedSession: true,
      sharedUrlStatus: 'loading',
      sharedUrlError: null,
    };
  }

  if (parsed.status === 'error') {
    return {
      preferences: { ...DEFAULT_GROUP_FILTER_PREFS, groupLabels: {} },
      sharedFilters: createDefaultNearbyFilters('nearby'),
      sharedGeoArea: null,
      isSharedSession: false,
      sharedUrlStatus: 'error',
      sharedUrlError: parsed.reason,
    };
  }

  return {
    preferences: loadGroupFilterPreferences(),
    sharedFilters: loadSharedNoteFilters(),
    sharedGeoArea: null,
    isSharedSession: false,
    sharedUrlStatus: 'none',
    sharedUrlError: null,
  };
}

interface GroupFilterProviderProps {
  notes: Note[];
  myNotes?: Note[];
  mapClusterCells?: SpatialClusterCellDoc[];
  children: React.ReactNode;
}

export const GroupFilterProvider: React.FC<GroupFilterProviderProps> = ({
  notes,
  myNotes = [],
  mapClusterCells,
  children,
}) => {
  const { i18n } = useTranslation();

  // Compute initial boot state once per mount
  const [initialBoot] = useState<BootFilterState>(() => readBootFilterState());

  const [preferences, setPreferences] = useState<GroupFilterPreferences>(
    initialBoot.preferences
  );
  const [sharedFilters, setSharedFilters] = useState<NearbyNoteFilters>(
    initialBoot.sharedFilters
  );
  const [sharedGeoArea, setSharedGeoArea] = useState<SharedGeographicArea | null>(
    initialBoot.sharedGeoArea
  );
  const [isSharedSession, setIsSharedSession] = useState<boolean>(
    initialBoot.isSharedSession
  );
  const [isSharedSessionBannerDismissed, setIsSharedSessionBannerDismissed] = useState(false);
  const dismissSharedSessionBanner = useCallback(() => {
    setIsSharedSessionBannerDismissed(true);
  }, []);
  const [sharedUrlStatus, setSharedUrlStatus] = useState<SharedUrlStatus>(
    initialBoot.sharedUrlStatus
  );
  const [sharedUrlError, setSharedUrlError] = useState<FilterUrlDecodeErrorReason | null>(
    initialBoot.sharedUrlError
  );
  const [budgetExceededKey, setBudgetExceededKey] = useState<string | null>(null);
  const [limitFeedback, setLimitFeedback] = useState<FilterLimitFeedback | null>(null);

  // Guard to avoid calling replaceState immediately after initial mount or popstate hydration
  const skipNextUrlSyncRef = useRef<boolean>(true);
  const urlSyncRequestIdRef = useRef(0);

  const reportLimitFeedback = useCallback(
    (
      field: FilterLimitFeedback['field'],
      limit: number,
      mode?: 'include' | 'exclude'
    ) => {
      setLimitFeedback({
        field,
        mode,
        limit,
        nonce: Date.now() + Math.random(),
      });
    },
    []
  );

  const clearLimitFeedback = useCallback(() => {
    setLimitFeedback(null);
  }, []);

  // Async hydration if initial URL contains a compressed `v=1&f=...` payload
  useEffect(() => {
    if (typeof window === 'undefined' || initialBoot.sharedUrlStatus !== 'loading') {
      return;
    }

    let cancelled = false;
    void decodeFilterUrlSearch(window.location.search).then((res) => {
      if (cancelled) return;
      if (res.status === 'ok') {
        skipNextUrlSyncRef.current = true;
        setPreferences(res.payload.groupPreferences);
        setSharedFilters(res.payload.filters);
        setSharedGeoArea(res.payload.geoArea);
        setIsSharedSession(true);
        setSharedUrlStatus('active');
        setSharedUrlError(null);
      } else if (res.status === 'error') {
        skipNextUrlSyncRef.current = true;
        setPreferences({ ...DEFAULT_GROUP_FILTER_PREFS, groupLabels: {} });
        setSharedFilters(createDefaultNearbyFilters('nearby'));
        setSharedGeoArea(null);
        setIsSharedSession(false);
        setSharedUrlStatus('error');
        setSharedUrlError(res.reason);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [initialBoot.sharedUrlStatus]);

  // Listen to browser Back / Forward navigation (popstate)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let activePopAsyncId = 0;

    const handlePopState = () => {
      setIsSharedSessionBannerDismissed(false);
      const search = window.location.search;
      const syncParsed = parseConventionalFilterUrlSearch(search);

      if (syncParsed.status === 'absent') {
        skipNextUrlSyncRef.current = true;
        setIsSharedSession(false);
        setSharedUrlStatus('none');
        setSharedUrlError(null);
        setSharedGeoArea(null);
        setBudgetExceededKey(null);
        setPreferences(loadGroupFilterPreferences());
        setSharedFilters(loadSharedNoteFilters());
        return;
      }

      if (syncParsed.status === 'ok') {
        skipNextUrlSyncRef.current = true;
        setPreferences(syncParsed.payload.groupPreferences);
        setSharedFilters(syncParsed.payload.filters);
        setSharedGeoArea(syncParsed.payload.geoArea);
        setIsSharedSession(true);
        setSharedUrlStatus('active');
        setSharedUrlError(null);
        setBudgetExceededKey(null);
        return;
      }

      if (syncParsed.status === 'error') {
        skipNextUrlSyncRef.current = true;
        setPreferences({ ...DEFAULT_GROUP_FILTER_PREFS, groupLabels: {} });
        setSharedFilters(createDefaultNearbyFilters('nearby'));
        setSharedGeoArea(null);
        setIsSharedSession(false);
        setSharedUrlStatus('error');
        setSharedUrlError(syncParsed.reason);
        setBudgetExceededKey(null);
        return;
      }

      // Compressed payload on popstate
      const callId = ++activePopAsyncId;
      skipNextUrlSyncRef.current = true;
      setIsSharedSession(true);
      setSharedUrlStatus('loading');
      setSharedUrlError(null);

      void decodeFilterUrlSearch(search).then((res) => {
        if (callId !== activePopAsyncId) return;
        skipNextUrlSyncRef.current = true;
        if (res.status === 'ok') {
          setPreferences(res.payload.groupPreferences);
          setSharedFilters(res.payload.filters);
          setSharedGeoArea(res.payload.geoArea);
          setIsSharedSession(true);
          setSharedUrlStatus('active');
          setSharedUrlError(null);
        } else if (res.status === 'error') {
          setPreferences({ ...DEFAULT_GROUP_FILTER_PREFS, groupLabels: {} });
          setSharedFilters(createDefaultNearbyFilters('nearby'));
          setSharedGeoArea(null);
          setIsSharedSession(false);
          setSharedUrlStatus('error');
          setSharedUrlError(res.reason);
        }
      });
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      activePopAsyncId++;
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  // Persist personal preferences ONLY when not in a shared URL session
  useEffect(() => {
    if (isSharedSession || sharedUrlStatus === 'error' || sharedUrlStatus === 'loading') {
      return;
    }
    saveGroupFilterPreferences(preferences);
  }, [preferences, isSharedSession, sharedUrlStatus]);

  useEffect(() => {
    if (isSharedSession || sharedUrlStatus === 'error' || sharedUrlStatus === 'loading') {
      return;
    }
    saveSharedNoteFilters(sharedFilters);
  }, [sharedFilters, isSharedSession, sharedUrlStatus]);

  const currentShareParams = useMemo(() => {
    const payload = sanitizePayloadForPublicSharing(sharedFilters, preferences, {
      includeSearchTerm: true,
      geoArea: sharedGeoArea,
    });
    return {
      payload,
      paramsString: encodePayloadToSearchParams(payload).toString(),
    };
  }, [sharedFilters, preferences, sharedGeoArea]);

  const sharedUrlBudgetExceeded =
    isSharedSession && budgetExceededKey === currentShareParams.paramsString;

  // Synchronize shared URL via replaceState when editing filters after opening a shared URL
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!isSharedSession || sharedUrlStatus !== 'active') return;

    if (skipNextUrlSyncRef.current) {
      skipNextUrlSyncRef.current = false;
      return;
    }

    const { payload, paramsString } = currentShareParams;
    const params = new URLSearchParams(paramsString);
    const nextSearch = mergeFilterSearchParams(window.location.search, params);
    const nextFullUrl = `${window.location.origin}${window.location.pathname}${nextSearch}`;

    if (nextFullUrl.length <= SHARE_URL_LENGTH_BUDGET) {
      if (nextSearch !== window.location.search) {
        window.history.replaceState(
          window.history.state,
          '',
          `${window.location.pathname}${nextSearch}${window.location.hash}`
        );
      }
      return;
    }

    // Async GZIP + Base64URL compression fallback when > SHARE_URL_LENGTH_BUDGET
    const requestId = ++urlSyncRequestIdRef.current;
    const currentParamsSnapshot = new URLSearchParams(window.location.search);

    void buildShareableFilterUrl({
      origin: window.location.origin,
      pathname: window.location.pathname,
      payload,
      preserveUnknownParams: currentParamsSnapshot,
    }).then((result) => {
      if (requestId !== urlSyncRequestIdRef.current) return;
      if (result.ok) {
        setBudgetExceededKey(null);
        const parsedUrl = new URL(result.url);
        const compressedSearch = parsedUrl.search;
        if (compressedSearch !== window.location.search) {
          window.history.replaceState(
            window.history.state,
            '',
            `${window.location.pathname}${compressedSearch}${window.location.hash}`
          );
        }
      } else if (result.reason === 'exceeds_url_budget') {
        setBudgetExceededKey(paramsString);
      }
    });
  }, [currentShareParams, isSharedSession, sharedUrlStatus]);

  const groupSelectionState = useMemo(
    () => getGroupSelectionState(preferences),
    [preferences]
  );

  const authorSelectionState = useMemo(
    () => getAuthorSelectionState(sharedFilters),
    [sharedFilters]
  );

  const emojiSelectionState = useMemo(
    () => getEmojiSelectionState(sharedFilters),
    [sharedFilters]
  );

  const legacyOverflowIssues = useMemo<LegacyOverflowIssue[]>(() => {
    const issues: LegacyOverflowIssue[] = [];
    const groupCount = getSelectionExplicitCount(groupSelectionState);
    if (
      (groupSelectionState.mode === 'include' || groupSelectionState.mode === 'exclude') &&
      groupCount > MAX_GROUP_SELECTIONS
    ) {
      issues.push({
        field: 'groups',
        mode: groupSelectionState.mode,
        count: groupCount,
        limit: MAX_GROUP_SELECTIONS,
      });
    }

    const emojiCount = getSelectionExplicitCount(emojiSelectionState);
    if (
      (emojiSelectionState.mode === 'include' || emojiSelectionState.mode === 'exclude') &&
      emojiCount > MAX_EMOJI_SELECTIONS
    ) {
      issues.push({
        field: 'emojis',
        mode: emojiSelectionState.mode,
        count: emojiCount,
        limit: MAX_EMOJI_SELECTIONS,
      });
    }

    const authorCount = getSelectionExplicitCount(authorSelectionState);
    if (
      (authorSelectionState.mode === 'include' || authorSelectionState.mode === 'exclude') &&
      authorCount > MAX_AUTHOR_SELECTIONS
    ) {
      issues.push({
        field: 'authors',
        mode: authorSelectionState.mode,
        count: authorCount,
        limit: MAX_AUTHOR_SELECTIONS,
      });
    }

    return issues;
  }, [groupSelectionState, emojiSelectionState, authorSelectionState]);

  const resolveLegacyOverflow = useCallback(
    (
      field: LegacyOverflowIssue['field'],
      action: 'trim' | 'select_all' | 'clear_all'
    ) => {
      if (field === 'groups') {
        setPreferences((prev) => {
          if (action === 'trim') return trimOverflowingGroupPreferences(prev);
          if (action === 'select_all') {
            return buildGroupFilterPreferences({ mode: 'all' }, true);
          }
          return buildGroupFilterPreferences({ mode: 'none' }, false);
        });
        clearLimitFeedback();
        return;
      }

      if (field === 'emojis') {
        setSharedFilters((prev) => {
          if (action === 'trim') return trimOverflowingEmojiFilters(prev);
          if (action === 'select_all') return selectAllEmojisInFilters(prev);
          return clearAllEmojisInFilters(prev);
        });
        clearLimitFeedback();
        return;
      }

      if (field === 'authors') {
        setSharedFilters((prev) => {
          if (action === 'trim') return trimOverflowingAuthorFilters(prev);
          if (action === 'select_all') return selectAllAuthorsInFilters(prev);
          return clearAllAuthorsInFilters(prev);
        });
        clearLimitFeedback();
      }
    },
    [clearLimitFeedback]
  );

  // Combine active discovery notes + viewer's own notes (deduped by id) BEFORE applying group filters
  const discoverySourceNotes = useMemo(() => {
    if (myNotes.length === 0) return notes;
    const byId = new Map<string, Note>();
    for (const n of notes) byId.set(n.id, n);
    for (const n of myNotes) {
      if (!byId.has(n.id)) byId.set(n.id, n);
    }
    return Array.from(byId.values());
  }, [notes, myNotes]);

  const { countsByKey, displayByKey, ungroupedCount } = useMemo(() => {
    const counts = new Map<string, number>();
    const display = new Map<string, string>();
    let ungrouped = 0;

    function addGroup(group: string | undefined, count: number) {
      const normalized = normalizeGroupName(group);
      if (!normalized) {
        ungrouped += count;
        return;
      }
      const key = normalized.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + count);
      if (!display.has(key)) {
        display.set(key, normalized);
      }
    }

    // Discover options from the raw cells, even if the selected filters hide
    // every badge. A viewport uses one coarse zoom level at a time.
    const coveredGroups = new Map<string, Set<string>>();
    for (const cell of mapClusterCells ?? []) {
      const keys = new Set<string>();
      for (const bucket of cell.buckets ?? []) {
        const facet = parseAreaFacet(bucket.facet);
        if (!facet || !Number.isSafeInteger(bucket.count) || bucket.count <= 0) continue;
        addGroup(facet.group, bucket.count);
        keys.add(getGroupKey(facet.group) ?? '');
      }
      coveredGroups.set(cell.cellKey, keys);
    }

    const zoom = mapClusterCells?.[0]?.z;
    for (const note of discoverySourceNotes) {
      // Public owner notes may already be represented in a cluster. Keep
      // private groups and local notes outside the summarized area available.
      if (zoom !== undefined && isNotePubliclyDiscoverable(note) && isValidCoordinate(note.location)) {
        const key = latLngToTile(note.location, zoom).cellKey;
        if (coveredGroups.get(key)?.has(getGroupKey(note.group) ?? '')) continue;
      }
      addGroup(note.group, 1);
    }

    return {
      countsByKey: counts,
      displayByKey: display,
      ungroupedCount: ungrouped,
    };
  }, [discoverySourceNotes, mapClusterCells]);

  const availableGroups = useMemo(
    () => Array.from(displayByKey.values()).sort((a, b) =>
      a.localeCompare(b, i18n?.language, { sensitivity: 'base' })
    ),
    [displayByKey, i18n?.language]
  );

  // Build full entries list including temporarily unavailable selected or excluded groups
  const filterEntries = useMemo<GroupFilterEntry[]>(() => {
    const entriesByKey = new Map<string, GroupFilterEntry>();

    for (const groupName of availableGroups) {
      const key = groupName.toLowerCase();
      entriesByKey.set(key, {
        key,
        label: groupName,
        count: countsByKey.get(key) ?? 0,
        isAvailable: true,
      });
    }

    if (groupSelectionState.mode === 'include' || groupSelectionState.mode === 'exclude') {
      for (const savedKey of groupSelectionState.values) {
        if (!entriesByKey.has(savedKey)) {
          const fallbackLabel = preferences.groupLabels?.[savedKey] || savedKey;
          entriesByKey.set(savedKey, {
            key: savedKey,
            label: fallbackLabel,
            count: 0,
            isAvailable: false,
          });
        }
      }
    }

    return Array.from(entriesByKey.values()).sort((a, b) =>
      a.label.localeCompare(b.label, i18n?.language, { sensitivity: 'base' })
    );
  }, [
    availableGroups,
    countsByKey,
    groupSelectionState,
    i18n?.language,
    preferences.groupLabels,
  ]);

  const selectedGroupKeys = useMemo(
    () =>
      new Set(
        groupSelectionState.mode === 'include' ? groupSelectionState.values : []
      ),
    [groupSelectionState]
  );

  const excludedGroupKeys = useMemo(
    () =>
      new Set(
        groupSelectionState.mode === 'exclude' ? groupSelectionState.values : []
      ),
    [groupSelectionState]
  );

  const isUnrestricted =
    groupSelectionState.mode === 'all' && preferences.includeUngrouped;
  const isFilterActive = !isUnrestricted;

  const isGroupSelected = useCallback(
    (groupNameOrKey: string): boolean => {
      if (groupSelectionState.mode === 'all') return true;
      if (groupSelectionState.mode === 'none') return false;
      const key = getGroupKey(groupNameOrKey);
      if (!key) return false;
      return isValueSelected(
        groupSelectionState,
        key,
        groupSelectionState.mode === 'include' ? selectedGroupKeys : excludedGroupKeys
      );
    },
    [groupSelectionState, selectedGroupKeys, excludedGroupKeys]
  );

  const toggleGroup = useCallback(
    (groupNameOrKey: string, labelHint?: string): boolean => {
      const key = getGroupKey(groupNameOrKey);
      if (!key) return false;

      const currentSel = getGroupSelectionState(preferences);
      const result = toggleSelectionValue(currentSel, key, {
        limit: MAX_GROUP_SELECTIONS,
        emptyBehavior: 'none',
        allMeansChecked: true,
      });

      if (!result.changed) {
        reportLimitFeedback('groups', MAX_GROUP_SELECTIONS, result.limitMode);
        return false;
      }

      const nextLabels: Record<string, string> = { ...(preferences.groupLabels || {}) };
      for (const [k, label] of displayByKey.entries()) {
        nextLabels[k] = label;
      }
      if (labelHint && !nextLabels[key]) {
        nextLabels[key] = normalizeGroupName(labelHint) || key;
      }

      const nextPrefs = buildGroupFilterPreferences(
        result.state,
        preferences.includeUngrouped,
        nextLabels
      );
      setPreferences(nextPrefs);
      clearLimitFeedback();
      return true;
    },
    [preferences, displayByKey, reportLimitFeedback, clearLimitFeedback]
  );

  const toggleUngrouped = useCallback(() => {
    setPreferences((prev) => {
      const currentSel = getGroupSelectionState(prev);
      return buildGroupFilterPreferences(
        currentSel,
        !prev.includeUngrouped,
        prev.groupLabels
      );
    });
  }, []);

  const selectAll = useCallback(() => {
    setPreferences((prev) => {
      const currentSel = getGroupSelectionState(prev);
      // Preserve explicit Ungrouped preference unless coming from empty Clear All state
      const nextIncludeUngrouped =
        currentSel.mode === 'none' && !prev.includeUngrouped
          ? true
          : prev.includeUngrouped;
      return buildGroupFilterPreferences({ mode: 'all' }, nextIncludeUngrouped);
    });
    clearLimitFeedback();
  }, [clearLimitFeedback]);

  const clearAll = useCallback(() => {
    setPreferences(buildGroupFilterPreferences({ mode: 'none' }, false));
    clearLimitFeedback();
  }, [clearLimitFeedback]);

  const resetFilters = useCallback(() => {
    setPreferences({
      mode: 'unrestricted',
      selectedGroupKeys: [],
      includeUngrouped: true,
      groupLabels: {},
    });
    clearLimitFeedback();
  }, [clearLimitFeedback]);

  const resetSharedFilters = useCallback(() => {
    setSharedFilters(createDefaultNearbyFilters('nearby'));
    clearLimitFeedback();
  }, [clearLimitFeedback]);

  const resetAllFilters = useCallback(() => {
    setPreferences({
      mode: 'unrestricted',
      selectedGroupKeys: [],
      includeUngrouped: true,
      groupLabels: {},
    });
    setSharedFilters(createDefaultNearbyFilters('nearby'));
    clearLimitFeedback();
  }, [clearLimitFeedback]);

  const setSharedSearchTerm = useCallback(
    (rawValue: string) => {
      const cpCount = countUnicodeCodePoints(rawValue);
      const bounded =
        cpCount > MAX_SEARCH_TERM_CODE_POINTS
          ? sliceUnicodeCodePoints(rawValue, MAX_SEARCH_TERM_CODE_POINTS)
          : rawValue;

      setSharedFilters((prev) => ({
        ...prev,
        searchTerm: bounded,
      }));

      if (cpCount > MAX_SEARCH_TERM_CODE_POINTS) {
        reportLimitFeedback('search_term', MAX_SEARCH_TERM_CODE_POINTS);
      } else {
        setLimitFeedback((prev) =>
          prev?.field === 'search_term' ? null : prev
        );
      }
    },
    [reportLimitFeedback]
  );

  const exitSharedSession = useCallback(() => {
    skipNextUrlSyncRef.current = true;
    setIsSharedSession(false);
    setIsSharedSessionBannerDismissed(false);
    setSharedUrlStatus('none');
    setSharedUrlError(null);
    setBudgetExceededKey(null);
    setSharedGeoArea(null);
    setPreferences(loadGroupFilterPreferences());
    setSharedFilters(loadSharedNoteFilters());
    clearLimitFeedback();

    if (typeof window !== 'undefined') {
      const strippedSearch = stripFilterSearchParams(window.location.search);
      const nextUrl = `${window.location.pathname}${strippedSearch}${window.location.hash}`;
      window.history.pushState({ view: window.location.pathname }, '', nextUrl);
    }
  }, [clearLimitFeedback]);

  const dismissSharedUrlError = useCallback(() => {
    skipNextUrlSyncRef.current = true;
    setSharedUrlStatus('none');
    setSharedUrlError(null);
    setBudgetExceededKey(null);
    setIsSharedSession(false);
    setSharedGeoArea(null);
    setPreferences(loadGroupFilterPreferences());
    setSharedFilters(loadSharedNoteFilters());

    if (typeof window !== 'undefined') {
      const strippedSearch = stripFilterSearchParams(window.location.search);
      const nextUrl = `${window.location.pathname}${strippedSearch}${window.location.hash}`;
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  }, []);

  const filterNotes = useCallback(
    <T extends Pick<Note, 'group'>>(items: ReadonlyArray<T>): T[] =>
      filterNotesByGroup(items, preferences),
    [preferences]
  );

  const discoveryFacets = useMemo(
    () => extractNoteFilterFacets(notes, undefined, i18n?.language),
    [notes, i18n?.language]
  );

  const activeSharedFiltersCount = useMemo(
    () =>
      countActiveExtraFilters({ ...sharedFilters, searchTerm: '' }) +
      (isFilterActive ? 1 : 0),
    [sharedFilters, isFilterActive]
  );

  // The map badges and the filter sheet must agree on the displayed result.
  // Owner-only views use their authorized individual notes instead.
  const mapAreas = useMemo(() => {
    if (!mapClusterCells || sharedFilters.onlyMine ||
        (sharedFilters.privacies.length && !sharedFilters.privacies.includes('public')) ||
        (sharedFilters.moderationStates.length && !sharedFilters.moderationStates.includes('visible'))) {
      return undefined;
    }
    if (!activeSharedFiltersCount) return { cells: mapClusterCells, unfiltered: false };
    return filterAreas(mapClusterCells, sharedFilters, group => filterNotes([{ group }]).length > 0);
  }, [mapClusterCells, activeSharedFiltersCount, sharedFilters, filterNotes]);

  const value = useMemo<GroupFilterContextValue>(
    () => ({
      notes,
      mapAreas,
      discoveryFacets,
      availableGroups,
      filterEntries,
      preferences,
      groupSelectionState,
      authorSelectionState,
      emojiSelectionState,
      isFilterActive,
      isUnrestricted,
      includeUngrouped: preferences.includeUngrouped,
      selectedGroupKeys,
      excludedGroupKeys,
      isGroupSelected,
      toggleGroup,
      toggleUngrouped,
      selectAll,
      clearAll,
      resetFilters,
      filterNotes,
      ungroupedCount,
      sharedFilters,
      setSharedFilters,
      setSharedSearchTerm,
      activeSharedFiltersCount,
      resetSharedFilters,
      resetAllFilters,
      limitFeedback,
      reportLimitFeedback,
      clearLimitFeedback,
      legacyOverflowIssues,
      resolveLegacyOverflow,
      isSharedSession,
      isSharedSessionBannerDismissed,
      dismissSharedSessionBanner,
      sharedUrlStatus,
      sharedUrlError,
      sharedUrlBudgetExceeded,
      sharedGeoArea,
      setSharedGeoArea,
      exitSharedSession,
      dismissSharedUrlError,
    }),
    [
      notes,
      mapAreas,
      discoveryFacets,
      availableGroups,
      filterEntries,
      preferences,
      groupSelectionState,
      authorSelectionState,
      emojiSelectionState,
      isFilterActive,
      isUnrestricted,
      selectedGroupKeys,
      excludedGroupKeys,
      isGroupSelected,
      toggleGroup,
      toggleUngrouped,
      selectAll,
      clearAll,
      resetFilters,
      filterNotes,
      ungroupedCount,
      sharedFilters,
      setSharedSearchTerm,
      activeSharedFiltersCount,
      resetSharedFilters,
      resetAllFilters,
      limitFeedback,
      reportLimitFeedback,
      clearLimitFeedback,
      legacyOverflowIssues,
      resolveLegacyOverflow,
      isSharedSession,
      isSharedSessionBannerDismissed,
      dismissSharedSessionBanner,
      sharedUrlStatus,
      sharedUrlError,
      sharedUrlBudgetExceeded,
      sharedGeoArea,
      exitSharedSession,
      dismissSharedUrlError,
    ]
  );

  return (
    <GroupFilterContext.Provider value={value}>
      {children}
    </GroupFilterContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export function useGroupFilter(): GroupFilterContextValue {
  return useContext(GroupFilterContext);
}
