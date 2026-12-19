import React, { useState, useMemo, useCallback, useRef } from 'react';
import { motion } from 'motion/react';
import {
  Search,
  MapPin,
  Navigation,
  Clock,
  User as UserIcon,
  Pencil,
  Trash2,
  Share2,
  Check,
  Languages,
  QrCode,
  Lock,
  Globe,
  Link,
  MessageSquare,
  AlertTriangle,
  Folder,
  RotateCcw,
  ArrowUpDown,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Note, calculateDistance } from '../types';
import { User } from 'firebase/auth';
import { resolveNoteLanguageDisplay } from '../lib/language';
import { SpeechButton } from './SpeechButton';
import { NoteContent } from './NoteTranslation';
import { isNoteExpired } from '../lib/expiration';
import { normalizeGroupName } from '../lib/groups';
import {
  applyNearbyNoteFilters,
  countActiveExtraFilters,
  createDefaultNearbyFilters,
  extractNoteFilterFacets,
  getAuthorSelectionState,
  getEmojiSelectionState,
  getLanguageLabel,
  KNOWN_COLOR_KEYS,
  NearbyNoteFilters,
  NearbyTab,
  NO_EMOJI_FILTER_KEY,
  NoteSortOption,
  sortNearbyNotes,
  UNSPECIFIED_LANGUAGE_KEY,
  withAuthorSelection,
  withEmojiSelection,
} from '../lib/noteFilters';
import {
  countUnicodeCodePoints,
  MAX_SEARCH_TERM_CODE_POINTS,
  sliceUnicodeCodePoints,
} from '../lib/filterSelection';
import { useGroupFilter } from '../context/GroupFilterContext';
import { NoteFiltersControl } from './NearbyFiltersSheet';
import { ShareFiltersDialog } from './ShareFiltersDialog';
import { DeleteConfirmModal } from './DeleteConfirmModal';
import { handleFirestoreError, OperationType, logAnalyticsEvent } from '../firebase';
import { useFeatureFlags } from '../hooks/useFeatureFlags';
import { getEffectiveNotePrivacy, isNotePublishedToPublic } from '../lib/customMaps';
import { deleteNoteAndPublishedCopies } from '../services/customMapsService';
import { useSpatialNotesOptional } from '../context/SpatialNotesContext';
import type { LatLng, SpatialScopeResult } from '../lib/spatialTypes';

interface AnchorViewProps {
  notes: Note[];
  myNotes?: Note[];
  userLocation: { lat: number; lng: number } | null;
  user: User | null;
  setEditingNote: (note: Note | null) => void;
  onFocusNote: (note: Note) => void;
  copyToClipboard: (id: string) => void;
  copyStatus: string | null;
  onGenerateQRCode: (id: string) => void;
  onShowComments: (note: Note) => void;
  onReportNote: (note: Note) => void;
  isSpatialEnabled?: boolean;
  nearbyScope?: SpatialScopeResult;
  onNearbyTargetChange?: (origin: LatLng | null, radiusMeters: number) => void;
  onLoadMoreNearby?: () => Promise<unknown> | void;
  onRetryNearby?: () => Promise<unknown> | void;
  onEnsureNoteDetail?: (noteId: string) => Promise<Note | null> | void;
  hasMoreMyNotes?: boolean;
  onLoadMoreMyNotes?: () => void;
}

interface ActiveChipDescriptor {
  key: string;
  label: string;
  onClear: () => void;
}

export const AnchorView = ({
  notes,
  myNotes = [],
  userLocation,
  user,
  setEditingNote,
  onFocusNote,
  copyToClipboard,
  copyStatus,
  onGenerateQRCode,
  onShowComments,
  onReportNote,
  isSpatialEnabled,
  nearbyScope,
  onNearbyTargetChange,
  onLoadMoreNearby,
  onRetryNearby,
  onEnsureNoteDetail,
  hasMoreMyNotes = false,
  onLoadMoreMyNotes,
}: AnchorViewProps) => {
  const { t, i18n } = useTranslation();
  const { flags } = useFeatureFlags();
  const spatial = useSpatialNotesOptional();
  const spatialActive = isSpatialEnabled ?? Boolean(spatial?.enabled);
  const effectiveNearbyScope = nearbyScope ?? spatial?.nearbyScope;
  const triggerNearbyTarget = onNearbyTargetChange ?? spatial?.setNearbyTarget;
  const triggerLoadMoreNearby = onLoadMoreNearby ?? (spatial ? () => spatial.loadMoreScope('nearby') : undefined);
  const triggerRetryNearby = onRetryNearby ?? (spatial ? () => spatial.retryScope('nearby') : undefined);
  const triggerEnsureDetail = onEnsureNoteDetail ?? spatial?.ensureNoteDetail;
  const {
    discoveryFacets,
    filterNotes,
    filterEntries,
    isFilterActive,
    includeUngrouped,
    groupSelectionState,
    resetFilters: resetGroupFilters,
    sharedFilters,
    setSharedFilters,
    setSharedSearchTerm,
    activeSharedFiltersCount,
    sharedGeoArea,
    setSharedGeoArea,
    isSharedSession,
    isSharedSessionBannerDismissed,
    dismissSharedSessionBanner,
    sharedUrlBudgetExceeded,
    exitSharedSession,
    limitFeedback,
    clearLimitFeedback,
  } = useGroupFilter();

  const shareFiltersButtonRef = useRef<HTMLButtonElement>(null);
  const [activeTab, setActiveTab] = useState<NearbyTab>('nearby');
  const [localRadius, setLocalRadius] = useState<number>(() => sharedGeoArea?.radius ?? 1000);
  const [myNotesFilters, setMyNotesFilters] = useState<NearbyNoteFilters>(() =>
    createDefaultNearbyFilters('my_notes')
  );
  const [myNotesSearchLimitReached, setMyNotesSearchLimitReached] = useState(false);
  const [isShareDialogOpen, setIsShareDialogOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async () => {
    if (!deleteId) return;
    setIsDeleting(true);
    try {
      const targetNote =
        myNotes.find((n) => n.id === deleteId) || notes.find((n) => n.id === deleteId);
      if (targetNote) {
        await deleteNoteAndPublishedCopies(targetNote, myNotes);
      } else {
        await deleteNoteAndPublishedCopies(
          { id: deleteId, customMapIds: [] } as unknown as Note,
          myNotes
        );
      }
      logAnalyticsEvent('note_delete', { note_id: deleteId });
      setDeleteId(null);
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.DELETE, `notes/${deleteId}`);
      } catch {
        // Logged and reported via handleFirestoreError; avoid unhandled rejection in async click handler
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const effectiveTab: NearbyTab = user ? activeTab : 'nearby';
  const currentFilters = effectiveTab === 'nearby' ? sharedFilters : myNotesFilters;
  const radius =
    effectiveTab === 'nearby' && sharedGeoArea?.radius
      ? sharedGeoArea.radius
      : localRadius;

  const handleRadiusChange = useCallback(
    (nextRadius: number) => {
      setLocalRadius(nextRadius);
      if (effectiveTab === 'nearby' && sharedGeoArea) {
        setSharedGeoArea((prev) => (prev ? { ...prev, radius: nextRadius } : prev));
      }
    },
    [effectiveTab, setSharedGeoArea, sharedGeoArea]
  );

  const updateCurrentFilters = useCallback<
    React.Dispatch<React.SetStateAction<NearbyNoteFilters>>
  >(
    (updater) => {
      if (effectiveTab === 'nearby') {
        setSharedFilters(updater);
      } else {
        setMyNotesFilters(updater);
      }
    },
    [effectiveTab, setSharedFilters]
  );

  const expiredMyNotesCount = useMemo(
    () => myNotes.filter((n) => isNoteExpired(n)).length,
    [myNotes]
  );

  const effectiveOrigin = useMemo(() => {
    if (effectiveTab === 'nearby' && sharedGeoArea) {
      return { lat: sharedGeoArea.lat, lng: sharedGeoArea.lng };
    }
    return userLocation;
  }, [effectiveTab, sharedGeoArea, userLocation]);

  const candidateGeoArea = useMemo(() => {
    if (!effectiveOrigin) return null;
    return {
      lat: Number(effectiveOrigin.lat.toFixed(6)),
      lng: Number(effectiveOrigin.lng.toFixed(6)),
      radius,
    };
  }, [effectiveOrigin, radius]);

  const [isLoadingMoreNearby, setIsLoadingMoreNearby] = useState(false);
  const [hydratedDetailsById, setHydratedDetailsById] = useState<Record<string, Note>>({});
  const [hydratingNoteId, setHydratingNoteId] = useState<string | null>(null);

  React.useEffect(() => {
    if (effectiveTab === 'nearby') triggerNearbyTarget?.(effectiveOrigin, radius);
  }, [effectiveTab, triggerNearbyTarget, effectiveOrigin, radius]);

  React.useEffect(() => {
    if (effectiveTab !== 'nearby') return;
    return () => triggerNearbyTarget?.(null, 0);
  }, [effectiveTab, triggerNearbyTarget]);

  const handleExpandPartialNote = useCallback(
    async (noteId: string) => {
      if (!triggerEnsureDetail) return;
      setHydratingNoteId(noteId);
      try {
        const full = await triggerEnsureDetail(noteId);
        if (full) {
          setHydratedDetailsById((prev) => ({ ...prev, [noteId]: full }));
        }
      } finally {
        setHydratingNoteId((prev) => (prev === noteId ? null : prev));
      }
    },
    [triggerEnsureDetail]
  );

  // Base notes within tab (+ radius on nearby) before group & field filters
  const preGroupScopeNotes = useMemo(() => {
    const source = effectiveTab === 'my_notes' ? myNotes : notes;
    const withDistance = source.map((note) => ({
      ...note,
      distance: effectiveOrigin
        ? calculateDistance(
            effectiveOrigin.lat,
            effectiveOrigin.lng,
            note.location.lat,
            note.location.lng
          )
        : Infinity,
    }));

    if (effectiveTab === 'nearby') {
      return withDistance.filter((n) => n.distance <= radius);
    }
    return withDistance;
  }, [effectiveTab, myNotes, notes, effectiveOrigin, radius]);

  // Share the exact same discovery facets with Map View on Nearby tab; compute per-tab facets for My Notes
  const facets = useMemo(
    () =>
      effectiveTab === 'my_notes'
        ? extractNoteFilterFacets(preGroupScopeNotes, undefined, i18n?.language)
        : discoveryFacets,
    [effectiveTab, preGroupScopeNotes, i18n?.language, discoveryFacets]
  );

  const filteredNotes = useMemo(() => {
    const groupFiltered = filterNotes(preGroupScopeNotes);
    const matched = applyNearbyNoteFilters(groupFiltered, currentFilters, {
      viewerUid: user?.uid,
    });
    return sortNearbyNotes(matched, currentFilters.sortBy);
  }, [preGroupScopeNotes, filterNotes, currentFilters, user?.uid]);

  const activeFieldFiltersCount = useMemo(
    () => countActiveExtraFilters(currentFilters),
    [currentFilters]
  );

  const activeExtraCount =
    effectiveTab === 'nearby'
      ? activeSharedFiltersCount
      : activeFieldFiltersCount + (isFilterActive ? 1 : 0);

  const hasSearch = currentFilters.searchTerm.trim().length > 0;
  const hasAnyFilter = activeExtraCount > 0 || hasSearch;

  const resetExtraFilters = () => {
    updateCurrentFilters((prev) => ({
      ...createDefaultNearbyFilters(effectiveTab),
      searchTerm: prev.searchTerm,
      sortBy: prev.sortBy,
    }));
    if (isFilterActive) {
      resetGroupFilters();
    }
  };

  const resetAllFilters = () => {
    updateCurrentFilters(createDefaultNearbyFilters(effectiveTab));
    if (isFilterActive) {
      resetGroupFilters();
    }
  };

  const activeChips = useMemo<ActiveChipDescriptor[]>(() => {
    const chips: ActiveChipDescriptor[] = [];

    if (isFilterActive) {
      let groupLabel: string;
      if (groupSelectionState.mode === 'all') {
        groupLabel = `${t('groups.filter_button', 'Groups')}: ${t(
          'groups.all_except_ungrouped',
          'All except Ungrouped'
        )}`;
      } else if (groupSelectionState.mode === 'none' && !includeUngrouped) {
        groupLabel = `${t('groups.filter_button', 'Groups')}: ${t('groups.none_selected', 'None')}`;
      } else if (groupSelectionState.mode === 'none') {
        groupLabel = `${t('groups.filter_button', 'Groups')}: ${t('groups.ungrouped', 'Ungrouped')}`;
      } else if (groupSelectionState.mode === 'exclude') {
        const values = groupSelectionState.values;
        if (values.length === 1 && includeUngrouped) {
          const onlyKey = values[0];
          const entry = filterEntries.find((item) => item.key === onlyKey);
          groupLabel = `${t('groups.filter_button', 'Groups')}: ${t('groups.all_except_one', {
            name: entry?.label || onlyKey,
            defaultValue: `All except ${entry?.label || onlyKey}`,
          })}`;
        } else {
          const exclCount = values.length + (includeUngrouped ? 0 : 1);
          groupLabel = `${t('groups.filter_button', 'Groups')}: ${t('groups.all_except_count', {
            count: exclCount,
            defaultValue: `All except ${exclCount}`,
          })}`;
        }
      } else {
        const values = groupSelectionState.values;
        if (values.length === 1 && !includeUngrouped) {
          const [onlyKey] = values;
          const entry = filterEntries.find((item) => item.key === onlyKey);
          groupLabel = `${t('groups.filter_button', 'Groups')}: ${entry?.label || onlyKey}`;
        } else {
          const count = values.length + (includeUngrouped ? 1 : 0);
          groupLabel = `${t('groups.filter_button', 'Groups')}: ${t('groups.selected_count', {
            count,
            defaultValue: `${count} active`,
          })}`;
        }
      }

      chips.push({
        key: 'groups',
        label: groupLabel,
        onClear: resetGroupFilters,
      });
    }

    if (currentFilters.onlyMine) {
      chips.push({
        key: 'onlyMine',
        label: t('filters.only_mine', 'Only my notes'),
        onClear: () =>
          updateCurrentFilters((prev) => ({ ...prev, onlyMine: false })),
      });
    }

    const authorSel = getAuthorSelectionState(currentFilters);
    if (authorSel.mode === 'none') {
      chips.push({
        key: 'author-none',
        label: `${t('filters.author_section', 'Author')}: ${t('filters.none_selected_label', 'None')}`,
        onClear: () =>
          updateCurrentFilters((prev) => withAuthorSelection(prev, { mode: 'all' })),
      });
    } else if (authorSel.mode === 'include' || authorSel.mode === 'exclude') {
      for (const authorKey of authorSel.values) {
        const found = facets.authors.find((a) => a.value === authorKey);
        const authorDisplay = found?.label || authorKey;
        const label =
          authorSel.mode === 'exclude'
            ? `${t('filters.author_section', 'Author')}: ${t('filters.excluded_prefix', {
                label: authorDisplay,
                defaultValue: `Except: ${authorDisplay}`,
              })}`
            : `${t('filters.author_section', 'Author')}: ${authorDisplay}`;
        chips.push({
          key: `author-${authorSel.mode}-${authorKey}`,
          label,
          onClear: () =>
            updateCurrentFilters((prev) => {
              const curr = getAuthorSelectionState(prev);
              if (curr.mode !== authorSel.mode) return prev;
              const nextValues = curr.values.filter((a) => a !== authorKey);
              return withAuthorSelection(
                prev,
                nextValues.length > 0 ? { mode: authorSel.mode, values: nextValues } : { mode: 'all' }
              );
            }),
        });
      }
    }

    for (const priv of currentFilters.privacies) {
      const privLabels: Record<string, string> = {
        public: t('filters.privacy_public', 'Public'),
        unlisted: t('filters.privacy_unlisted', 'Unlisted'),
        private: t('filters.privacy_private', 'Private'),
      };
      chips.push({
        key: `privacy-${priv}`,
        label: `${t('filters.visibility_section', 'Visibility')}: ${privLabels[priv] || priv}`,
        onClear: () =>
          updateCurrentFilters((prev) => ({
            ...prev,
            privacies: prev.privacies.filter((p) => p !== priv),
          })),
      });
    }

    if (
      currentFilters.datePreset !== 'all' &&
      (currentFilters.datePreset !== 'custom' ||
        currentFilters.dateFrom ||
        currentFilters.dateTo)
    ) {
      const presetLabels: Record<string, string> = {
        '24h': t('filters.date_24h', 'Last 24h'),
        '7d': t('filters.date_7d', 'Last 7 days'),
        '30d': t('filters.date_30d', 'Last 30 days'),
        custom: `${currentFilters.dateFrom || '…'} – ${currentFilters.dateTo || '…'}`,
      };
      chips.push({
        key: 'date',
        label: presetLabels[currentFilters.datePreset] || currentFilters.datePreset,
        onClear: () =>
          updateCurrentFilters((prev) => ({
            ...prev,
            datePreset: 'all',
            dateFrom: '',
            dateTo: '',
          })),
      });
    }

    for (const lang of currentFilters.languages) {
      const langLabel =
        lang === UNSPECIFIED_LANGUAGE_KEY
          ? t('filters.language_unspecified', 'Unspecified')
          : getLanguageLabel(lang);
      chips.push({
        key: `lang-${lang}`,
        label: `${t('filters.language_section', 'Language')}: ${langLabel}`,
        onClear: () =>
          updateCurrentFilters((prev) => ({
            ...prev,
            languages: prev.languages.filter((l) => l !== lang),
          })),
      });
    }

    for (const color of currentFilters.colors) {
      const colorKey = KNOWN_COLOR_KEYS[color.toLowerCase()];
      const colorDefaults: Record<string, string> = {
        'filters.color_teal': 'Teal',
        'filters.color_mint': 'Mint',
        'filters.color_emerald': 'Emerald',
        'filters.color_blue': 'Blue',
        'filters.color_amber': 'Amber',
        'filters.color_red': 'Red',
        'filters.color_violet': 'Violet',
      };
      const colorName = colorKey
        ? t(colorKey, colorDefaults[colorKey] || color)
        : color.toUpperCase();
      chips.push({
        key: `color-${color}`,
        label: `${t('filters.color_section', 'Pin color')}: ${colorName}`,
        onClear: () =>
          updateCurrentFilters((prev) => ({
            ...prev,
            colors: prev.colors.filter((c) => c !== color),
          })),
      });
    }

    const emojiSel = getEmojiSelectionState(currentFilters);
    if (emojiSel.mode === 'none') {
      chips.push({
        key: 'emoji-none',
        label: `${t('filters.emoji_section', 'Pin emoji')}: ${t('filters.none_selected_label', 'None')}`,
        onClear: () =>
          updateCurrentFilters((prev) => withEmojiSelection(prev, { mode: 'all' })),
      });
    } else if (emojiSel.mode === 'include' || emojiSel.mode === 'exclude') {
      for (const emoji of emojiSel.values) {
        const emojiValueLabel =
          emoji === NO_EMOJI_FILTER_KEY ? t('filters.emoji_none', 'No emoji') : emoji;
        const label =
          emojiSel.mode === 'exclude'
            ? `${t('filters.emoji_section', 'Pin emoji')}: ${t('filters.excluded_prefix', {
                label: emojiValueLabel,
                defaultValue: `Except: ${emojiValueLabel}`,
              })}`
            : emoji === NO_EMOJI_FILTER_KEY
              ? emojiValueLabel
              : `${t('filters.emoji_section', 'Pin emoji')}: ${emojiValueLabel}`;
        chips.push({
          key: `emoji-${emojiSel.mode}-${emoji}`,
          label,
          onClear: () =>
            updateCurrentFilters((prev) => {
              const curr = getEmojiSelectionState(prev);
              if (curr.mode !== emojiSel.mode) return prev;
              const nextValues = curr.values.filter((e) => e !== emoji);
              return withEmojiSelection(
                prev,
                nextValues.length > 0 ? { mode: emojiSel.mode, values: nextValues } : { mode: 'all' }
              );
            }),
        });
      }
    }

    if (currentFilters.noteType !== 'all') {
      chips.push({
        key: 'type',
        label: `${t('filters.type_section', 'Note type')}: ${
          currentFilters.noteType === 'audio'
            ? t('filters.type_audio', 'Audio')
            : t('filters.type_text', 'Text')
        }`,
        onClear: () =>
          updateCurrentFilters((prev) => ({ ...prev, noteType: 'all' })),
      });
    }

    if (currentFilters.contentFormat !== 'all') {
      chips.push({
        key: 'format',
        label: `${t('filters.format_section', 'Formatting')}: ${
          currentFilters.contentFormat === 'markdown'
            ? t('filters.format_markdown', 'Rich text')
            : t('filters.format_plain', 'Plain text')
        }`,
        onClear: () =>
          updateCurrentFilters((prev) => ({ ...prev, contentFormat: 'all' })),
      });
    }

    if (currentFilters.edited !== 'all') {
      chips.push({
        key: 'edited',
        label:
          currentFilters.edited === 'edited'
            ? t('filters.edited_only', 'Edited')
            : t('filters.edited_original', 'Original'),
        onClear: () =>
          updateCurrentFilters((prev) => ({ ...prev, edited: 'all' })),
      });
    }

    if (currentFilters.expirationStatus !== 'all') {
      const expLabels: Record<string, string> = {
        active: t('filters.status_active', 'Active'),
        expired: t('filters.status_expired', 'Expired'),
        with_expiration: t('filters.status_with_expiration', 'Timed'),
        no_expiration: t('filters.status_no_expiration', 'No expiration'),
      };
      chips.push({
        key: 'expiration',
        label: expLabels[currentFilters.expirationStatus] || currentFilters.expirationStatus,
        onClear: () =>
          updateCurrentFilters((prev) => ({ ...prev, expirationStatus: 'all' })),
      });
    }

    for (const mod of currentFilters.moderationStates) {
      const modLabels: Record<string, string> = {
        visible: t('filters.mod_visible', 'Visible'),
        pending_review: t('filters.mod_pending_review', 'Pending review'),
        removed: t('filters.mod_removed', 'Removed'),
      };
      chips.push({
        key: `mod-${mod}`,
        label: modLabels[mod] || mod,
        onClear: () =>
          updateCurrentFilters((prev) => ({
            ...prev,
            moderationStates: prev.moderationStates.filter((m) => m !== mod),
          })),
      });
    }

    return chips;
  }, [
    currentFilters,
    facets.authors,
    filterEntries,
    groupSelectionState,
    includeUngrouped,
    isFilterActive,
    resetGroupFilters,
    t,
    updateCurrentFilters,
  ]);

  const searchCodePoints = countUnicodeCodePoints(currentFilters.searchTerm);
  const showSearchLimitWarning =
    effectiveTab === 'nearby'
      ? limitFeedback?.field === 'search_term'
      : myNotesSearchLimitReached;

  return (
    <div className="h-full bg-stone-50 overflow-y-auto overscroll-y-contain touch-pan-y scrollbar-thin px-4 sm:px-6 pt-24 pb-32">
      <DeleteConfirmModal
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        isLoading={isDeleting}
      />
      <ShareFiltersDialog
        isOpen={isShareDialogOpen}
        onClose={() => setIsShareDialogOpen(false)}
        view="anchor"
        effectiveTab={effectiveTab}
        candidateGeoArea={candidateGeoArea}
        filtersOverride={effectiveTab === 'my_notes' ? myNotesFilters : undefined}
      />

      <div className="max-w-3xl mx-auto space-y-6">
        {/* Header/Filters */}
        <div className="bg-white rounded-3xl shadow-sm border border-stone-100 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h1 className="text-2xl font-black text-stone-900">
              {effectiveTab === 'my_notes' ? t('anchor.tab_my_notes') : t('anchor.title')}
            </h1>
            {user && (
              <div
                className="flex items-center gap-1 p-1 bg-stone-100 rounded-2xl"
                role="tablist"
                aria-label={t('anchor.view_tabs_aria', 'Notes view tabs')}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveTab === 'nearby'}
                  onClick={() => setActiveTab('nearby')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                    effectiveTab === 'nearby'
                      ? 'bg-white text-stone-900 shadow-sm'
                      : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  {t('anchor.tab_nearby')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveTab === 'my_notes'}
                  onClick={() => setActiveTab('my_notes')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 ${
                    effectiveTab === 'my_notes'
                      ? 'bg-white text-stone-900 shadow-sm'
                      : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  <span>{t('anchor.tab_my_notes')}</span>
                  {expiredMyNotesCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-black tabular-nums">
                      {expiredMyNotesCount}
                    </span>
                  )}
                </button>
              </div>
            )}
          </div>

          {effectiveTab === 'nearby' && isSharedSession && !isSharedSessionBannerDismissed && (
            <div
              data-testid="nearby-shared-session-banner"
              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-teal-50 border border-teal-200 text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Globe className="w-4 h-4 text-[#0d9488] shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-bold text-[#081e2b]">
                    {t('shareFilters.shared_session_banner', 'Shared filters active')}
                  </p>
                  {sharedUrlBudgetExceeded && (
                    <p
                      role="alert"
                      className="text-[11px] font-semibold text-red-700 mt-0.5"
                    >
                      {t('shareFilters.budget_error', {
                        budget: 1800,
                        defaultValue:
                          'This filter combination produces a URL larger than 1800 characters. Simplify your filters and try again.',
                      })}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={exitSharedSession}
                  data-testid="nearby-exit-shared-button"
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-teal-100 text-[#0d9488] border border-teal-200 font-bold transition-colors shrink-0"
                >
                  {t('shareFilters.shared_session_exit', 'Exit shared filters')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dismissSharedSessionBanner();
                    shareFiltersButtonRef.current?.focus();
                  }}
                  aria-label={t('shareFilters.shared_session_dismiss', 'Close shared filters notice')}
                  className="inline-flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-lg text-stone-600 hover:bg-teal-100 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          <div className="space-y-4">
            {/* Search */}
            <div className="space-y-1.5">
              <div className="relative">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400 pointer-events-none" />
                <input
                  type="search"
                  placeholder={t('anchor.search_placeholder')}
                  aria-label={t('anchor.search_placeholder')}
                  value={currentFilters.searchTerm}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    if (effectiveTab === 'nearby') {
                      setSharedSearchTerm(nextVal);
                    } else {
                      const cpCount = countUnicodeCodePoints(nextVal);
                      const bounded =
                        cpCount > MAX_SEARCH_TERM_CODE_POINTS
                          ? sliceUnicodeCodePoints(nextVal, MAX_SEARCH_TERM_CODE_POINTS)
                          : nextVal;
                      setMyNotesSearchLimitReached(cpCount > MAX_SEARCH_TERM_CODE_POINTS);
                      setMyNotesFilters((prev) => ({
                        ...prev,
                        searchTerm: bounded,
                      }));
                    }
                  }}
                  className="w-full pl-10 pr-10 py-3 bg-stone-100 border-none rounded-2xl text-sm text-stone-900 placeholder:text-stone-400 focus:ring-2 focus:ring-[#0d9488] outline-none"
                />
                {hasSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      if (effectiveTab === 'nearby') {
                        setSharedSearchTerm('');
                        clearLimitFeedback();
                      } else {
                        setMyNotesSearchLimitReached(false);
                        setMyNotesFilters((prev) => ({ ...prev, searchTerm: '' }));
                      }
                    }}
                    aria-label={t('creator.clear_text', 'Clear text')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 min-w-[32px] min-h-[32px] flex items-center justify-center rounded-full text-stone-400 hover:text-stone-700 hover:bg-stone-200/70 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              {(showSearchLimitWarning || searchCodePoints >= 80) && (
                <div className="flex items-center justify-between gap-2 px-1 text-[11px]">
                  <span
                    role={showSearchLimitWarning ? 'status' : undefined}
                    data-testid="search-limit-warning"
                    className={
                      showSearchLimitWarning
                        ? 'text-amber-800 font-semibold'
                        : 'text-stone-400'
                    }
                  >
                    {showSearchLimitWarning
                      ? t('filters.search_limit_reached', {
                          limit: MAX_SEARCH_TERM_CODE_POINTS,
                          defaultValue: `Search is limited to ${MAX_SEARCH_TERM_CODE_POINTS} characters.`,
                        })
                      : ''}
                  </span>
                  <span className="text-stone-400 tabular-nums shrink-0">
                    {searchCodePoints}/{MAX_SEARCH_TERM_CODE_POINTS}
                  </span>
                </div>
              )}
            </div>

            {/* Radius Slider (Nearby tab) */}
            {effectiveTab === 'nearby' && (
              <div className="space-y-2 pt-1">
                <div className="flex justify-between items-center gap-2 text-xs font-bold text-stone-500 uppercase tracking-wider flex-wrap">
                  <span>{t('anchor.radius_label')}</span>
                  {sharedGeoArea && (
                    <div className="flex items-center gap-2 normal-case tracking-normal text-[11px] font-semibold text-[#0d9488]">
                      <span data-testid="nearby-shared-area-indicator">
                        {`${t('shareFilters.scope_area_active_badge', 'Shared area')} (${sharedGeoArea.lat.toFixed(3)}, ${sharedGeoArea.lng.toFixed(3)})`}
                      </span>
                      {userLocation && (
                        <button
                          type="button"
                          onClick={() => setSharedGeoArea(null)}
                          data-testid="use-my-location-button"
                          className="underline hover:text-[#081e2b]"
                        >
                          {t('shareFilters.scope_area_clear', 'Use my location')}
                        </button>
                      )}
                    </div>
                  )}
                  <span className="text-stone-900 tabular-nums ml-auto">
                    {radius >= 1000 ? `${(radius / 1000).toFixed(1)}km` : `${radius}m`}
                  </span>
                </div>
                <input
                  type="range"
                  min="100"
                  max="10000"
                  step="100"
                  aria-label={t('anchor.radius_label')}
                  value={radius}
                  onChange={(e) => handleRadiusChange(parseInt(e.target.value, 10))}
                  className="w-full accent-[#0d9488] h-1.5 bg-stone-100 rounded-lg appearance-none cursor-pointer"
                  style={{
                    background: `linear-gradient(to right, #0d9488 0%, #0d9488 ${((radius - 100) / 9900) * 100}%, #f5f5f4 ${((radius - 100) / 9900) * 100}%, #f5f5f4 100%)`,
                  }}
                />
              </div>
            )}

            {/* Compact Action Toolbar: Filters + Sort + Share + Count */}
            <div className="pt-3 border-t border-stone-100 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <NoteFiltersControl
                  variant="inline"
                  user={user}
                  effectiveTab={effectiveTab}
                  filters={effectiveTab === 'my_notes' ? myNotesFilters : undefined}
                  onChange={effectiveTab === 'my_notes' ? setMyNotesFilters : undefined}
                  onResetExtra={resetExtraFilters}
                  facets={effectiveTab === 'my_notes' ? facets : undefined}
                  activeExtraCount={effectiveTab === 'my_notes' ? activeExtraCount : undefined}
                  resultCount={filteredNotes.length}
                  scopedNotes={effectiveTab === 'my_notes' ? preGroupScopeNotes : undefined}
                />

                {/* Sort Select */}
                <div className="relative flex items-center bg-stone-100 border border-stone-200 rounded-xl px-2.5 py-2 hover:bg-stone-200/60 transition-colors">
                  <ArrowUpDown
                    className="w-3.5 h-3.5 text-stone-500 shrink-0 mr-1.5 pointer-events-none"
                    aria-hidden="true"
                  />
                  <select
                    aria-label={t('filters.sort_label', 'Sort')}
                    data-testid="nearby-sort-select"
                    value={currentFilters.sortBy}
                    onChange={(e) =>
                      updateCurrentFilters((prev) => ({
                        ...prev,
                        sortBy: e.target.value as NoteSortOption,
                      }))
                    }
                    className="bg-transparent text-xs font-bold text-stone-700 outline-none cursor-pointer pr-1"
                  >
                    {effectiveTab === 'nearby' && (
                      <option value="nearest">
                        {t('filters.sort_nearest', 'Nearest')}
                      </option>
                    )}
                    <option value="newest">
                      {t('filters.sort_newest', 'Newest')}
                    </option>
                    <option value="oldest">
                      {t('filters.sort_oldest', 'Oldest')}
                    </option>
                    <option value="updated">
                      {t('filters.sort_updated', 'Recently updated')}
                    </option>
                  </select>
                </div>

                <button
                  ref={shareFiltersButtonRef}
                  type="button"
                  onClick={() => setIsShareDialogOpen(true)}
                  data-testid="nearby-share-filters-button"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-stone-100 border border-stone-200 hover:bg-stone-200/60 text-stone-700 text-xs font-bold transition-colors whitespace-nowrap"
                >
                  <Share2 className="w-3.5 h-3.5 text-[#0d9488]" aria-hidden="true" />
                  <span>{t('shareFilters.button', 'Share filters')}</span>
                </button>
              </div>

              <div className="flex items-center gap-2 ml-auto">
                {activeExtraCount > 0 && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#0d9488] hover:bg-teal-50 transition-colors flex items-center gap-1 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('filters.reset_all', 'Reset all')}</span>
                  </button>
                )}
                <span
                  data-testid="nearby-results-count"
                  className="text-xs font-medium text-stone-500 tabular-nums whitespace-nowrap"
                >
                  {t(
                    filteredNotes.length === 1
                      ? 'anchor.notes_count_one'
                      : 'anchor.notes_count_other',
                    {
                      count: filteredNotes.length,
                      defaultValue:
                        filteredNotes.length === 1
                          ? `${filteredNotes.length} note`
                          : `${filteredNotes.length} notes`,
                    }
                  )}
                </span>
              </div>
            </div>

            {/* Active extra filters quick-dismiss row */}
            {activeChips.length > 0 && (
              <div
                className="flex flex-wrap items-center gap-1.5 pt-1"
                aria-label={t('anchor.active_filters_aria', 'Active filters')}
                data-testid="nearby-active-filters-strip"
              >
                {activeChips.map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={chip.onClear}
                    aria-label={t('filters.clear_filter', {
                      label: chip.label,
                      defaultValue: `Remove ${chip.label} filter`,
                    })}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-teal-50/80 hover:bg-teal-100 text-[#081e2b] border border-teal-200/80 text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <span>{chip.label}</span>
                    <X className="w-3 h-3 text-[#0d9488]" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Spatial coverage / offline / retry status (Nearby tab) */}
        {effectiveTab === 'nearby' && spatialActive && effectiveNearbyScope && (
          <div className="space-y-2">
            {effectiveNearbyScope.offline && (
              <div
                role="status"
                data-testid="nearby-spatial-offline-banner"
                className="px-4 py-2.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-950"
              >
                {t(
                  'spatial.offline_notice',
                  'You are offline. Showing cached public notes; reconnect to refresh.'
                )}
              </div>
            )}
            {effectiveNearbyScope.failedCells > 0 && !effectiveNearbyScope.offline && (
              <div
                role="status"
                data-testid="nearby-spatial-retry-banner"
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-2xl bg-red-50 border border-red-200 text-xs font-semibold text-red-900"
              >
                <span>{t('spatial.retry_failed', 'Some area notes could not load.')}</span>
                {triggerRetryNearby && (
                  <button
                    type="button"
                    onClick={() => void triggerRetryNearby()}
                    className="px-3 py-1 rounded-lg bg-white hover:bg-red-100 text-red-700 border border-red-200 font-bold transition-colors"
                  >
                    {t('spatial.retry_action', 'Retry')}
                  </button>
                )}
              </div>
            )}
            {(effectiveNearbyScope.isPartial || effectiveNearbyScope.truncatedByBudget) && (
              <div
                role="status"
                data-testid="nearby-spatial-partial-banner"
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-2xl bg-teal-50 border border-teal-200 text-xs font-semibold text-[#081e2b]"
              >
                <span>
                  {effectiveNearbyScope.truncatedByBudget ||
                  effectiveNearbyScope.loadedCells < effectiveNearbyScope.totalCoveredCells
                    ? t('spatial.partial_results_notice', {
                        loaded: effectiveNearbyScope.loadedCells,
                        total: effectiveNearbyScope.totalCoveredCells,
                        defaultValue: `Showing ${effectiveNearbyScope.loadedCells} of ${effectiveNearbyScope.totalCoveredCells} areas. Zoom in or narrow the radius to see all notes.`,
                      })
                    : t(
                        'spatial.partial_dense_notice',
                        'Showing initial notes for busy areas.'
                      )}
                </span>
                {triggerLoadMoreNearby && !effectiveNearbyScope.truncatedByBudget && (
                  <button
                    type="button"
                    disabled={isLoadingMoreNearby}
                    onClick={async () => {
                      setIsLoadingMoreNearby(true);
                      try {
                        await triggerLoadMoreNearby();
                      } finally {
                        setIsLoadingMoreNearby(false);
                      }
                    }}
                    className="px-3 py-1 rounded-lg bg-white hover:bg-teal-100 text-[#0d9488] border border-teal-200 font-bold transition-colors disabled:opacity-50"
                  >
                    {isLoadingMoreNearby
                      ? t('spatial.loading_more', 'Loading more notes...')
                      : t('spatial.load_more', 'Load more notes')}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Notes List */}
        <div className="space-y-4">
          {filteredNotes.length > 0 ? (
            filteredNotes.map((rawNote) => {
              const note = hydratedDetailsById[rawNote.id]
                ? { ...rawNote, ...hydratedDetailsById[rawNote.id] }
                : rawNote;
              const expired = isNoteExpired(note);
              const noteGroup = normalizeGroupName(note.group);
              const createdAtMs =
                note.createdAt && typeof note.createdAt.toMillis === 'function'
                  ? note.createdAt.toMillis()
                  : null;

              return (
                <motion.div
                  layout
                  key={note.id}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className={`group bg-white p-5 rounded-3xl shadow-sm border transition-all ${
                    expired
                      ? 'border-amber-200 bg-amber-50/20'
                      : 'border-stone-100 hover:border-stone-200'
                  }`}
                >
                  <div className="flex flex-col items-stretch gap-4">
                    <div className="flex-1 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-8 h-8 rounded-full bg-stone-100 flex items-center justify-center shrink-0">
                            {note.emoji ? (
                              <span className="text-lg leading-none">{note.emoji}</span>
                            ) : (
                              <UserIcon className="w-4 h-4 text-stone-500" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-stone-900 truncate">
                              {note.authorName}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 text-[10px] text-stone-400 font-medium">
                              <span className="flex items-center gap-0.5 tabular-nums">
                                <Clock className="w-3 h-3" />
                                {createdAtMs ? new Date(createdAtMs).toLocaleDateString() : '—'}
                              </span>
                              {Number.isFinite(note.distance) && (
                                <span className="flex items-center gap-0.5 tabular-nums">
                                  <Navigation className="w-3 h-3" />
                                  {note.distance >= 1000
                                    ? `${(note.distance / 1000).toFixed(1)}km`
                                    : `${Math.round(note.distance)}m`}{' '}
                                  {t('anchor.away')}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        {expired && (
                          <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 text-[10px] font-black uppercase tracking-wider shrink-0">
                            {t('expiration.expired_badge', 'Expired')}
                          </span>
                        )}
                      </div>

                      <div
                        className="p-4 rounded-2xl bg-stone-50 text-stone-700 text-sm leading-relaxed"
                        style={{ borderLeft: `4px solid ${note.color}` }}
                      >
                        <div className="flex flex-wrap items-center gap-2 mb-2">
                          {getEffectiveNotePrivacy(note) === 'private' ? (
                            <div className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-rose-50 text-rose-600 rounded text-[8px] font-bold">
                              <Lock className="w-2.5 h-2.5" />
                              {t('creator.private')}
                            </div>
                          ) : getEffectiveNotePrivacy(note) === 'unlisted' ? (
                            <div className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-amber-50 text-amber-600 rounded text-[8px] font-bold">
                              <Link className="w-2.5 h-2.5" />
                              {t('common.unlisted', 'UNLISTED')}
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-emerald-50 text-emerald-600 rounded text-[8px] font-bold">
                              <Globe className="w-2.5 h-2.5" />
                              {t('creator.public')}
                            </div>
                          )}
                          {!isNotePublishedToPublic(note) && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-stone-200/80 text-stone-700 text-[10px] font-bold">
                              {t('creator.embed_exclusive_badge', 'Embed-exclusive')}
                            </span>
                          )}
                          {Array.isArray(note.customMapIds) && note.customMapIds.length > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-50 text-[#0d9488] border border-teal-100 text-[10px] font-bold">
                              {t('customMaps.assigned_maps_count', {
                                count: note.customMapIds.length,
                                defaultValue: `${note.customMapIds.length} custom map${note.customMapIds.length === 1 ? '' : 's'}`,
                              })}
                            </span>
                          )}
                          {noteGroup && (
                            <span
                              data-testid={`anchor-note-group-${note.id}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-50 text-[#0d9488] border border-teal-100 text-[10px] font-bold"
                            >
                              <Folder className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span>{noteGroup}</span>
                            </span>
                          )}
                        </div>
                        {note.type === 'text' ? (
                          <div className="max-h-60 overflow-y-auto touch-pan-y scrollbar-thin space-y-2">
                            <NoteContent
                              noteId={note.id}
                              privacy={note.privacy}
                              content={note.content || ''}
                              contentFormat={note.contentFormat}
                              language={note.language}
                              variant="note"
                              tone="light"
                            />
                            {note.isPartialBody && triggerEnsureDetail && (
                              <button
                                type="button"
                                disabled={hydratingNoteId === note.id}
                                onClick={() => void handleExpandPartialNote(note.id)}
                                className="text-xs font-bold text-[#0d9488] hover:underline disabled:opacity-50"
                              >
                                {hydratingNoteId === note.id
                                  ? t('spatial.loading_full_note', 'Loading full note...')
                                  : t('spatial.load_more', 'Load more notes')}
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 text-stone-500 italic">
                            <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                            {t('anchor.audio_message')}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-start gap-3 mt-4">
                          {note.language && (
                            <div className="flex items-center gap-1 px-1.5 py-0.5 bg-stone-100 rounded text-[9px] font-bold text-stone-500 uppercase tracking-wider">
                              <Languages className="w-2.5 h-2.5" />
                              {resolveNoteLanguageDisplay(note.language)}
                            </div>
                          )}
                          <div className="flex items-center gap-2 flex-wrap justify-start">
                            {!expired && isNotePublishedToPublic(note) && (
                              <button
                                onClick={() => onFocusNote(note)}
                                className="p-2.5 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-full transition-colors flex items-center justify-center"
                                title={t('anchor.view_on_map')}
                              >
                                <Navigation className="w-4 h-4" />
                              </button>
                            )}
                            <SpeechButton
                              text={note.content || ''}
                              language={note.language}
                              contentFormat={note.contentFormat}
                              className="bg-emerald-50 text-emerald-600 hover:bg-emerald-100 p-2.5 rounded-full"
                            />
                            <button
                              onClick={() => {
                                logAnalyticsEvent('comments_open', { note_id: note.id });
                                onShowComments(note);
                              }}
                              className="p-2.5 bg-sky-50 hover:bg-sky-100 text-sky-600 rounded-full transition-colors flex items-center justify-center"
                              title={t('comments.reply')}
                            >
                              <MessageSquare className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => onGenerateQRCode(note.id)}
                              className="p-2.5 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-full transition-colors flex items-center justify-center"
                              title={t('anchor.generate_qr')}
                            >
                              <QrCode className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => copyToClipboard(note.id)}
                              className="p-2.5 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-full transition-colors flex items-center justify-center"
                              title={t('anchor.share_link')}
                            >
                              {copyStatus === note.id ? (
                                <Check className="w-4 h-4 text-emerald-600" />
                              ) : (
                                <Share2 className="w-4 h-4" />
                              )}
                            </button>
                            {flags.enableModeration && (
                              <button
                                onClick={() => onReportNote(note)}
                                className="p-2.5 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-full transition-colors flex items-center justify-center"
                                title={t('anchor.report_note', 'Report Note')}
                              >
                                <AlertTriangle className="w-4 h-4" />
                              </button>
                            )}
                            {user && note.authorId === user.uid && (
                              <>
                                {expired ? (
                                  <button
                                    onClick={() => setEditingNote(note)}
                                    className="px-3.5 py-2 bg-[#081e2b] hover:bg-[#0e2a38] text-white rounded-full transition-colors flex items-center gap-1.5 text-xs font-bold"
                                    title={t('anchor.renew_note', 'Renew')}
                                  >
                                    <Pencil className="w-3.5 h-3.5 text-[#00a88f]" />
                                    <span>{t('anchor.renew_note', 'Renew')}</span>
                                  </button>
                                ) : (
                                  <button
                                    onClick={() => setEditingNote(note)}
                                    className="p-2.5 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-full transition-colors flex items-center justify-center"
                                    title={t('anchor.edit_note')}
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                )}
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDeleteId(note.id);
                                  }}
                                  className="p-2.5 bg-red-50 hover:bg-red-100 text-red-500 rounded-full transition-colors flex items-center justify-center"
                                  title={t('anchor.delete_note')}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </motion.div>
              );
            })
          ) : (
            <div className="py-20 text-center space-y-4">
              <div className="w-16 h-16 bg-stone-100 rounded-full flex items-center justify-center mx-auto">
                <MapPin className="w-8 h-8 text-stone-300" />
              </div>
              {isFilterActive && activeFieldFiltersCount === 0 && !hasSearch ? (
                <div className="space-y-2 max-w-sm mx-auto">
                  <p className="text-stone-700 font-bold text-sm">
                    {t('groups.empty_filtered_title', 'No notes match the selected groups')}
                  </p>
                  <p className="text-stone-400 text-xs">
                    {t(
                      'groups.empty_filtered_desc',
                      'Adjust your group filters or reset them to view notes again.'
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={resetGroupFilters}
                    className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#081e2b] hover:bg-[#0e2a38] text-white text-xs font-bold transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-[#00a88f]" aria-hidden="true" />
                    <span>{t('groups.reset', 'Reset')}</span>
                  </button>
                </div>
              ) : hasAnyFilter ? (
                <div className="space-y-2 max-w-sm mx-auto">
                  <p className="text-stone-700 font-bold text-sm">
                    {t('filters.empty_title', 'No notes match your filters')}
                  </p>
                  <p className="text-stone-400 text-xs">
                    {t(
                      'filters.empty_desc',
                      'Adjust or clear your active filters to see notes again.'
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#081e2b] hover:bg-[#0e2a38] text-white text-xs font-bold transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-[#00a88f]" aria-hidden="true" />
                    <span>{t('filters.reset_all', 'Reset all')}</span>
                  </button>
                </div>
              ) : (
                <p className="text-stone-400 font-medium italic">
                  {effectiveTab === 'my_notes' ? t('anchor.no_my_notes') : t('anchor.no_notes')}
                </p>
              )}
            </div>
          )}

          {effectiveTab === 'my_notes' && hasMoreMyNotes && onLoadMoreMyNotes && (
            <div className="pt-2 flex justify-center">
              <button
                type="button"
                data-testid="load-more-my-notes-button"
                onClick={onLoadMoreMyNotes}
                className="px-5 py-2.5 rounded-2xl bg-white border border-stone-200 hover:bg-stone-100 text-stone-800 text-xs font-bold shadow-sm transition-colors"
              >
                {t('spatial.load_more_my_notes', 'Load older personal notes')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

