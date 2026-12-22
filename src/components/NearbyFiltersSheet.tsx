import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { User } from 'firebase/auth';
import {
  Calendar,
  Check,
  FileText,
  Folder,
  Globe,
  Languages,
  Link,
  Lock,
  Mic,
  Pencil,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useGroupFilter } from '../context/GroupFilterContext';
import { useIsSmallScreen } from '../hooks/useIsSmallScreen';
import {
  clearAllAuthorsInFilters,
  clearAllEmojisInFilters,
  applyNearbyNoteFilters,
  ContentFormatFilter,
  DateRangePreset,
  EditedFilter,
  ExpirationStatusFilter,
  FacetOption,
  getAuthorSelectionState,
  getEmojiSelectionState,
  KNOWN_COLOR_KEYS,
  NearbyNoteFilters,
  NearbyTab,
  NO_EMOJI_FILTER_KEY,
  NoteFilterFacets,
  NoteTypeFilter,
  selectAllAuthorsInFilters,
  selectAllEmojisInFilters,
  toggleArrayValue,
  toggleAuthorInFilters,
  toggleEmojiInFilters,
  UNSPECIFIED_LANGUAGE_KEY,
} from '../lib/noteFilters';
import {
  MAX_AUTHOR_SELECTIONS,
  MAX_EMOJI_SELECTIONS,
  MAX_GROUP_SELECTIONS,
} from '../lib/filterSelection';
import { ModerationState, Note, NotePrivacy } from '../types';
import { PinEmojiFilter } from './PinEmojiFilter';

interface NearbyFiltersSheetProps {
  isOpen: boolean;
  onClose: () => void;
  filters: NearbyNoteFilters;
  onChange: React.Dispatch<React.SetStateAction<NearbyNoteFilters>>;
  onResetExtra: () => void;
  facets: NoteFilterFacets;
  activeExtraCount: number;
  resultCount: number | null;
  effectiveTab: NearbyTab;
  isSignedIn: boolean;
  emojiCountsByValue?: ReadonlyMap<string, number>;
}

const SEGMENT_WRAPPER =
  'inline-flex flex-wrap gap-1 p-1 bg-stone-100 rounded-xl border border-stone-200/70';

function segmentButtonClass(active: boolean) {
  return `px-3 py-1.5 min-h-[36px] sm:min-h-[34px] rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
    active
      ? 'bg-white text-[#081e2b] shadow-sm'
      : 'text-stone-600 hover:text-stone-900'
  }`;
}

function chipButtonClass(active: boolean) {
  return `px-3 py-2 min-h-[40px] rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
    active
      ? 'bg-[#081e2b] text-white border-[#081e2b]'
      : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-50 hover:border-stone-300'
  }`;
}

export const NearbyFiltersSheet: React.FC<NearbyFiltersSheetProps> = ({
  isOpen,
  onClose,
  filters,
  onChange,
  onResetExtra,
  facets,
  activeExtraCount,
  resultCount,
  effectiveTab,
  isSignedIn,
  emojiCountsByValue,
}) => {
  const { t } = useTranslation();
  const isSmallScreen = useIsSmallScreen();
  const {
    filterEntries,
    groupSelectionState,
    isFilterActive: isGroupFilterActive,
    includeUngrouped,
    isGroupSelected,
    toggleGroup,
    toggleUngrouped,
    selectAll: selectAllGroups,
    clearAll: clearAllGroups,
    resetFilters: resetGroupFilters,
    ungroupedCount,
    limitFeedback,
    reportLimitFeedback,
    clearLimitFeedback,
    legacyOverflowIssues,
    resolveLegacyOverflow,
  } = useGroupFilter();
  const [groupSearch, setGroupSearch] = useState('');
  const [authorSearch, setAuthorSearch] = useState('');
  const [showAllAuthors, setShowAllAuthors] = useState(false);
  const [authorsAllSelectedUI, setAuthorsAllSelectedUI] = useState(false);
  const [emojisAllSelectedUI, setEmojisAllSelectedUI] = useState(false);
  const titleId = useId();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const handleClose = () => {
    setGroupSearch('');
    setAuthorSearch('');
    setShowAllAuthors(false);
    setAuthorsAllSelectedUI(false);
    setEmojisAllSelectedUI(false);
    onCloseRef.current();
  };

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setGroupSearch('');
        setAuthorSearch('');
        setShowAllAuthors(false);
        setAuthorsAllSelectedUI(false);
        setEmojisAllSelectedUI(false);
        onCloseRef.current();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && document.contains(prev)) {
        prev.focus();
      }
    };
  }, [isOpen]);

  const filteredGroupEntries = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    if (!q) return filterEntries;
    return filterEntries.filter((entry) => entry.label.toLowerCase().includes(q));
  }, [filterEntries, groupSearch]);

  const authorSel = getAuthorSelectionState(filters);
  const emojiSel = getEmojiSelectionState(filters);

  const availableAuthorEntries = useMemo<FacetOption[]>(() => {
    const known = new Set(facets.authors.map((a) => a.value));
    const missing: FacetOption[] = [];
    if (authorSel.mode === 'include' || authorSel.mode === 'exclude') {
      for (const key of authorSel.values) {
        if (!known.has(key)) {
          missing.push({
            value: key,
            label: key.replace(/^(id|name):/, ''),
            count: 0,
          });
        }
      }
    }
    return missing.length > 0 ? [...facets.authors, ...missing] : [...facets.authors];
  }, [facets.authors, authorSel]);

  const filteredAuthorEntries = useMemo(() => {
    const q = authorSearch.trim().toLowerCase();
    const list = q
      ? availableAuthorEntries.filter(
          (a) =>
            a.label.toLowerCase().includes(q) || a.value.toLowerCase().includes(q)
        )
      : availableAuthorEntries;
    if (!q && !showAllAuthors && list.length > 10) {
      const prioritySet = new Set(
        authorSel.mode === 'include' || authorSel.mode === 'exclude'
          ? authorSel.values
          : []
      );
      const priority = list.filter((a) => prioritySet.has(a.value));
      const rest = list.filter((a) => !prioritySet.has(a.value));
      const limitCount = Math.max(10, priority.length);
      return [...priority, ...rest].slice(0, limitCount);
    }
    return list;
  }, [availableAuthorEntries, authorSearch, showAllAuthors, authorSel]);

  if (!isOpen) return null;

  const showGroupsSection = filterEntries.length > 0 || isGroupFilterActive;
  const showAuthorSection =
    (isSignedIn && effectiveTab === 'nearby') ||
    availableAuthorEntries.length > 1 ||
    authorSel.mode !== 'all';
  const showPrivacySection =
    effectiveTab === 'my_notes' || isSignedIn || facets.privacies.length > 1;
  const showModerationSection =
    effectiveTab === 'my_notes' &&
    facets.moderationStates.some((m) => m.value !== 'visible');
  const hasAnyActiveFilter = activeExtraCount > 0 || isGroupFilterActive;

  const handleResetAll = () => {
    onResetExtra();
    if (isGroupFilterActive) {
      resetGroupFilters();
    }
    setGroupSearch('');
    setAuthorSearch('');
    setShowAllAuthors(false);
    setAuthorsAllSelectedUI(false);
    setEmojisAllSelectedUI(false);
    clearLimitFeedback();
  };

  const getColorAriaLabel = (hex: string) => {
    const key = KNOWN_COLOR_KEYS[hex.toLowerCase()];
    if (key) {
      const defaults: Record<string, string> = {
        'filters.color_teal': 'Teal',
        'filters.color_mint': 'Mint',
        'filters.color_emerald': 'Emerald',
        'filters.color_blue': 'Blue',
        'filters.color_amber': 'Amber',
        'filters.color_red': 'Red',
        'filters.color_violet': 'Violet',
      };
      return `${t(key, defaults[key] || hex)} (${hex})`;
    }
    return hex.toUpperCase();
  };

  const privacyMeta: Record<NotePrivacy, { label: string; icon: React.ReactNode }> = {
    public: {
      label: t('filters.privacy_public', 'Public'),
      icon: <Globe className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    unlisted: {
      label: t('filters.privacy_unlisted', 'Unlisted'),
      icon: <Link className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    private: {
      label: t('filters.privacy_private', 'Private'),
      icon: <Lock className="w-3.5 h-3.5" aria-hidden="true" />,
    },
  };

  const moderationMeta: Record<ModerationState, string> = {
    visible: t('filters.mod_visible', 'Visible'),
    pending_review: t('filters.mod_pending_review', 'Pending review'),
    removed: t('filters.mod_removed', 'Removed'),
  };

  const sheetContent = (
    <div
      className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center"
      data-testid="nearby-filters-dialog-wrapper"
    >
      {/* Backdrop */}
      <div
        aria-hidden="true"
        onClick={handleClose}
        className="absolute inset-0 bg-[#081e2b]/50 backdrop-blur-[2px]"
      />

      {/* Panel */}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="nearby-filters-dialog"
        className={`relative w-full bg-white shadow-2xl border border-stone-200 flex flex-col overflow-hidden ${
          isSmallScreen
            ? 'rounded-t-3xl max-h-[90dvh]'
            : 'sm:max-w-xl rounded-3xl max-h-[85dvh] mx-4'
        }`}
      >
        {isSmallScreen && (
          <div className="pt-2.5 pb-1 flex justify-center shrink-0" aria-hidden="true">
            <div className="w-10 h-1.5 rounded-full bg-stone-300" />
          </div>
        )}

        {/* Header */}
        <div className="px-5 py-3.5 border-b border-stone-100 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-teal-50 text-[#0d9488] flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
            </div>
            <h2 id={titleId} className="text-base font-black text-stone-900 truncate">
              {t('filters.title', 'Filter notes')}
            </h2>
            {activeExtraCount > 0 && (
              <span className="px-2 py-0.5 rounded-md bg-[#081e2b] text-white text-[11px] font-bold tabular-nums">
                {activeExtraCount}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {hasAnyActiveFilter && (
              <button
                type="button"
                onClick={handleResetAll}
                className="min-h-[44px] sm:min-h-[36px] px-3 rounded-xl text-xs font-bold text-[#0d9488] hover:bg-teal-50 transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('filters.reset_all', 'Reset all')}</span>
              </button>
            )}
            <button
              ref={closeButtonRef}
              type="button"
              onClick={handleClose}
              aria-label={t('filters.close', 'Close filters')}
              className="min-w-[44px] min-h-[44px] rounded-full text-stone-500 hover:text-stone-800 hover:bg-stone-100 flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-[#0d9488]"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Scrollable Sections */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y scrollbar-thin px-5 py-5 space-y-6">
          {/* Legacy overflow migration banner */}
          {effectiveTab === 'nearby' && legacyOverflowIssues.length > 0 && (
            <div
              role="alert"
              data-testid="legacy-overflow-banner"
              className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 space-y-3"
            >
              <p className="text-xs font-black">
                {t(
                  'filters.legacy_overflow_title',
                  'Saved filter selection exceeds current limit'
                )}
              </p>
              {legacyOverflowIssues.map((issue) => {
                const fieldLabel =
                  issue.field === 'groups'
                    ? t('groups.filter_button', 'Groups')
                    : issue.field === 'emojis'
                      ? t('filters.emoji_section', 'Pin emoji')
                      : t('filters.author_section', 'Author');
                return (
                  <div
                    key={issue.field}
                    data-testid={`legacy-overflow-issue-${issue.field}`}
                    className="space-y-2 border-t border-amber-200/70 pt-2 first:border-t-0 first:pt-0"
                  >
                    <p className="text-[11px] text-amber-900">
                      {t('filters.legacy_overflow_desc', {
                        field: fieldLabel,
                        count: issue.count,
                        limit: issue.limit,
                        defaultValue: `${fieldLabel} currently has ${issue.count} saved items, above the ${issue.limit}-item limit. Choose how to continue:`,
                      })}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        data-testid={`legacy-trim-${issue.field}`}
                        onClick={() => resolveLegacyOverflow(issue.field, 'trim')}
                        className="px-2.5 py-1.5 rounded-lg bg-[#081e2b] text-white text-[11px] font-bold hover:bg-[#0e2a38] transition-colors"
                      >
                        {t('filters.legacy_trim', {
                          limit: issue.limit,
                          defaultValue: `Keep first ${issue.limit}`,
                        })}
                      </button>
                      <button
                        type="button"
                        data-testid={`legacy-select-all-${issue.field}`}
                        onClick={() => resolveLegacyOverflow(issue.field, 'select_all')}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-950 text-[11px] font-bold hover:bg-amber-100 transition-colors"
                      >
                        {t('filters.legacy_select_all', 'Select all')}
                      </button>
                      <button
                        type="button"
                        data-testid={`legacy-clear-all-${issue.field}`}
                        onClick={() => resolveLegacyOverflow(issue.field, 'clear_all')}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-950 text-[11px] font-bold hover:bg-amber-100 transition-colors"
                      >
                        {t('filters.legacy_clear_all', 'Clear all')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Groups */}
          {showGroupsSection && (
            <section
              className="space-y-3 pt-5 border-t border-stone-100 first:pt-0 first:border-t-0"
              data-testid="filters-groups-section"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider flex items-center gap-1.5">
                    <Folder className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('groups.filter_button', 'Groups')}</span>
                  </h3>
                  <p
                    data-testid="groups-selection-summary"
                    className={`text-[11px] font-semibold mt-0.5 tabular-nums ${
                      groupSelectionState.mode === 'exclude'
                        ? 'text-amber-700'
                        : 'text-stone-500'
                    }`}
                  >
                    {groupSelectionState.mode === 'all'
                      ? t('groups.selection_summary_all', 'All groups selected')
                      : groupSelectionState.mode === 'none'
                        ? t('groups.selection_summary_none', 'No groups selected')
                        : groupSelectionState.mode === 'exclude'
                          ? t('groups.selection_summary_exclude', {
                              count: groupSelectionState.values.length,
                              limit: MAX_GROUP_SELECTIONS,
                              defaultValue: `All except ${groupSelectionState.values.length} of ${MAX_GROUP_SELECTIONS} excluded`,
                            })
                          : t('groups.selection_summary_include', {
                              count: groupSelectionState.values.length,
                              limit: MAX_GROUP_SELECTIONS,
                              defaultValue: `${groupSelectionState.values.length} of ${MAX_GROUP_SELECTIONS} groups selected`,
                            })}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={selectAllGroups}
                    className="px-2.5 py-1.5 min-h-[34px] rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 transition-colors whitespace-nowrap"
                  >
                    {t('groups.select_all', 'Select all')}
                  </button>
                  <button
                    type="button"
                    onClick={clearAllGroups}
                    className="px-2.5 py-1.5 min-h-[34px] rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 transition-colors whitespace-nowrap"
                  >
                    {t('groups.clear_all', 'Clear all')}
                  </button>
                  {isGroupFilterActive && (
                    <button
                      type="button"
                      onClick={resetGroupFilters}
                      className="px-2.5 py-1.5 min-h-[34px] rounded-lg bg-teal-50 hover:bg-teal-100 text-[#0d9488] transition-colors whitespace-nowrap"
                    >
                      {t('groups.reset', 'Reset')}
                    </button>
                  )}
                </div>
              </div>

              {limitFeedback?.field === 'groups' && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="groups-limit-warning"
                  className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold"
                >
                  {limitFeedback.mode === 'exclude'
                    ? t('groups.limit_reached_exclude', {
                        limit: MAX_GROUP_SELECTIONS,
                        defaultValue: `Maximum of ${MAX_GROUP_SELECTIONS} excluded groups reached. Re-select a group or use Select all.`,
                      })
                    : t('groups.limit_reached_include', {
                        limit: MAX_GROUP_SELECTIONS,
                        defaultValue: `Maximum of ${MAX_GROUP_SELECTIONS} selected groups reached. Remove a selection to pick another.`,
                      })}
                </div>
              )}

              {(filterEntries.length > 4 || groupSearch.trim().length > 0) && (
                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={groupSearch}
                    onChange={(e) => setGroupSearch(e.target.value)}
                    placeholder={t('groups.filter_search_placeholder', 'Search groups...')}
                    aria-label={t('groups.filter_search_placeholder', 'Search groups...')}
                    className="w-full min-h-[40px] pl-8 pr-8 py-1.5 rounded-xl bg-stone-100 border border-stone-200/70 text-xs text-stone-800 placeholder:text-stone-400 outline-none focus:ring-2 focus:ring-[#0d9488]"
                  />
                  {groupSearch && (
                    <button
                      type="button"
                      onClick={() => setGroupSearch('')}
                      aria-label={t('creator.clear_text', 'Clear text')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-600 p-1"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto overscroll-contain pr-0.5 scrollbar-thin">
                <label
                  className={`flex items-center justify-between gap-2 px-3 py-2 min-h-[44px] rounded-xl border cursor-pointer transition-colors ${
                    includeUngrouped
                      ? 'bg-teal-50/60 border-teal-200/80 text-stone-800'
                      : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-50'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={includeUngrouped}
                      onChange={toggleUngrouped}
                      className="sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={`w-4 h-4 rounded flex items-center justify-center border transition-colors shrink-0 ${
                        includeUngrouped
                          ? 'bg-[#0d9488] border-[#0d9488] text-white'
                          : 'bg-white border-stone-300'
                      }`}
                    >
                      {includeUngrouped && <Check className="w-3 h-3 stroke-[3]" />}
                    </span>
                    <span className="text-xs font-bold italic truncate">
                      {t('groups.ungrouped', 'Ungrouped')}
                    </span>
                  </span>
                  <span className="font-mono text-[11px] text-stone-400 tabular-nums shrink-0">
                    {ungroupedCount}
                  </span>
                </label>

                {filteredGroupEntries.map((entry) => {
                  const checked = isGroupSelected(entry.key);
                  return (
                    <label
                      key={entry.key}
                      className={`flex items-center justify-between gap-2 px-3 py-2 min-h-[44px] rounded-xl border cursor-pointer transition-colors ${
                        checked
                          ? 'bg-teal-50/60 border-teal-200/80 text-stone-900'
                          : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-50'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleGroup(entry.key, entry.label)}
                          className="sr-only"
                        />
                        <span
                          aria-hidden="true"
                          className={`w-4 h-4 rounded flex items-center justify-center border transition-colors shrink-0 ${
                            checked
                              ? 'bg-[#0d9488] border-[#0d9488] text-white'
                              : 'bg-white border-stone-300'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold truncate">
                            {entry.label}
                          </span>
                          {!entry.isAvailable && (
                            <span className="block text-[10px] text-stone-400 truncate">
                              {t('groups.temporarily_unavailable', 'Not in current view')}
                            </span>
                          )}
                        </span>
                      </span>
                      <span className="font-mono text-[11px] text-stone-400 tabular-nums shrink-0">
                        {entry.count}
                      </span>
                    </label>
                  );
                })}
              </div>

              {filteredGroupEntries.length === 0 && groupSearch.trim() && (
                <p className="py-2 text-center text-xs text-stone-400">
                  {t('groups.no_matching_groups', {
                    query: groupSearch.trim(),
                    defaultValue: `No groups match "${groupSearch.trim()}".`,
                  })}
                </p>
              )}
            </section>
          )}

          {/* Author & Ownership */}
          {showAuthorSection && (
            <section
              className="space-y-2.5 pt-5 border-t border-stone-100 first:pt-0 first:border-t-0"
              data-testid="filters-authors-section"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider flex items-center gap-1.5">
                    <UserIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('filters.author_section', 'Author')}</span>
                  </h3>
                  {(authorSel.mode === 'include' || authorSel.mode === 'exclude' || authorSel.mode === 'none' || authorsAllSelectedUI) && (
                    <p
                      data-testid="authors-selection-summary"
                      className={`text-[11px] font-semibold mt-0.5 tabular-nums ${
                        authorSel.mode === 'exclude'
                          ? 'text-amber-700'
                          : 'text-stone-500'
                      }`}
                    >
                      {authorSel.mode === 'exclude'
                        ? t('filters.author_counter_exclude', {
                            count: authorSel.values.length,
                            limit: MAX_AUTHOR_SELECTIONS,
                            defaultValue: `All except ${authorSel.values.length} of ${MAX_AUTHOR_SELECTIONS} authors excluded`,
                          })
                        : authorSel.mode === 'include'
                          ? t('filters.author_counter_include', {
                              count: authorSel.values.length,
                              limit: MAX_AUTHOR_SELECTIONS,
                              defaultValue: `${authorSel.values.length} of ${MAX_AUTHOR_SELECTIONS} authors selected`,
                            })
                          : authorSel.mode === 'none'
                            ? t('filters.none_selected_label', 'None')
                            : t('filters.exclude_mode_hint', 'All selected — tap items to exclude')}
                    </p>
                  )}
                </div>

                {availableAuthorEntries.length > 0 && (
                  <div className="flex items-center gap-1.5 text-[11px] font-bold">
                    <button
                      type="button"
                      data-testid="select-all-authors-button"
                      onClick={() => {
                        setAuthorsAllSelectedUI(true);
                        onChange((prev) => selectAllAuthorsInFilters(prev));
                        clearLimitFeedback();
                      }}
                      className="px-2.5 py-1.5 min-h-[34px] rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 transition-colors whitespace-nowrap"
                    >
                      {t('filters.select_all', 'Select all')}
                    </button>
                    {(authorSel.mode !== 'all' || authorsAllSelectedUI) && (
                      <button
                        type="button"
                        data-testid="clear-all-authors-button"
                        onClick={() => {
                          setAuthorsAllSelectedUI(false);
                          onChange((prev) => clearAllAuthorsInFilters(prev));
                          clearLimitFeedback();
                        }}
                        className="px-2.5 py-1.5 min-h-[34px] rounded-lg text-[#0d9488] hover:bg-teal-50 transition-colors whitespace-nowrap"
                      >
                        {t('filters.emoji_clear_all', 'Clear all')}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {limitFeedback?.field === 'authors' && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="authors-limit-warning"
                  className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold"
                >
                  {limitFeedback.mode === 'exclude'
                    ? t('filters.author_limit_reached_exclude', {
                        limit: MAX_AUTHOR_SELECTIONS,
                        defaultValue: `Maximum of ${MAX_AUTHOR_SELECTIONS} excluded authors reached. Re-select an excluded author or use Select all.`,
                      })
                    : t('filters.author_limit_reached_include', {
                        limit: MAX_AUTHOR_SELECTIONS,
                        defaultValue: `Maximum of ${MAX_AUTHOR_SELECTIONS} selected authors reached. Remove one to pick another.`,
                      })}
                </div>
              )}

              {availableAuthorEntries.length > 6 && (
                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    data-testid="author-search-input"
                    value={authorSearch}
                    onChange={(e) => setAuthorSearch(e.target.value)}
                    placeholder={t('filters.author_search_placeholder', 'Search authors...')}
                    aria-label={t('filters.author_search_placeholder', 'Search authors...')}
                    className="w-full min-h-[38px] pl-8 pr-8 py-1.5 rounded-xl bg-stone-100 border border-stone-200/70 text-xs text-stone-800 placeholder:text-stone-400 outline-none focus:ring-2 focus:ring-[#0d9488]"
                  />
                  {authorSearch && (
                    <button
                      type="button"
                      onClick={() => setAuthorSearch('')}
                      aria-label={t('creator.clear_text', 'Clear text')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-600 p-1"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {isSignedIn && effectiveTab === 'nearby' && (
                  <button
                    type="button"
                    aria-pressed={filters.onlyMine}
                    onClick={() => {
                      setAuthorsAllSelectedUI(false);
                      onChange((prev) => ({
                        ...prev,
                        onlyMine: !prev.onlyMine,
                        authors: !prev.onlyMine ? [] : prev.authors,
                        ...(!prev.onlyMine ? { authorMode: undefined } : {}),
                      }));
                    }}
                    className={chipButtonClass(filters.onlyMine)}
                  >
                    <UserIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('filters.only_mine', 'Only my notes')}</span>
                  </button>
                )}

                {filteredAuthorEntries.map((author) => {
                  const isExcludedItem =
                    authorSel.mode === 'exclude' && authorSel.values.includes(author.value);
                  const active =
                    authorSel.mode === 'none'
                      ? false
                      : authorSel.mode === 'all'
                        ? authorsAllSelectedUI
                        : authorSel.mode === 'exclude'
                          ? !authorSel.values.includes(author.value)
                          : authorSel.values.includes(author.value);

                  return (
                    <button
                      key={author.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        const res = toggleAuthorInFilters(filters, author.value, {
                          allSelectedUI: authorsAllSelectedUI,
                        });
                        if (res.limitReached && res.limit) {
                          reportLimitFeedback('authors', res.limit, res.limitMode);
                          return;
                        }
                        setAuthorsAllSelectedUI(res.allSelectedUI);
                        onChange(res.filters);
                        clearLimitFeedback();
                      }}
                      className={`${chipButtonClass(active)} ${
                        isExcludedItem ? 'line-through opacity-75' : ''
                      }`}
                    >
                      <span className="truncate max-w-[160px]">{author.label}</span>
                      <span className={`tabular-nums text-[11px] ${active ? 'text-teal-200' : 'text-stone-400'}`}>
                        {author.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {!authorSearch.trim() && availableAuthorEntries.length > 10 && (
                <button
                  type="button"
                  onClick={() => setShowAllAuthors((prev) => !prev)}
                  className="text-xs font-bold text-[#0d9488] hover:underline"
                >
                  {showAllAuthors
                    ? t('filters.show_less', 'Show less')
                    : t('filters.show_all_count', {
                        count: availableAuthorEntries.length,
                        defaultValue: `Show all (${availableAuthorEntries.length})`,
                      })}
                </button>
              )}
            </section>
          )}

          {/* Visibility (Privacy) */}
          {showPrivacySection && facets.privacies.length > 0 && (
            <section className="space-y-2.5 pt-5 border-t border-stone-100 first:pt-0 first:border-t-0">
              <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider">
                {t('filters.visibility_section', 'Visibility')}
              </h3>
              <div className="flex flex-wrap gap-2">
                {facets.privacies.map((item) => {
                  const active = filters.privacies.includes(item.value);
                  const meta = privacyMeta[item.value];
                  return (
                    <button
                      key={item.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onChange((prev) => ({
                          ...prev,
                          privacies: toggleArrayValue(prev.privacies, item.value),
                        }))
                      }
                      className={chipButtonClass(active)}
                    >
                      {meta.icon}
                      <span>{meta.label}</span>
                      <span className={`tabular-nums text-[11px] ${active ? 'text-teal-200' : 'text-stone-400'}`}>
                        {item.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Date Created */}
          <section className="space-y-2.5 pt-5 border-t border-stone-100 first:pt-0 first:border-t-0">
            <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('filters.date_section', 'Created date')}</span>
            </h3>
            <div className={SEGMENT_WRAPPER}>
              {(
                [
                  ['all', t('filters.date_all', 'Anytime')],
                  ['24h', t('filters.date_24h', 'Last 24h')],
                  ['7d', t('filters.date_7d', 'Last 7 days')],
                  ['30d', t('filters.date_30d', 'Last 30 days')],
                  ['custom', t('filters.date_custom', 'Custom')],
                ] as Array<[DateRangePreset, string]>
              ).map(([preset, label]) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={filters.datePreset === preset}
                  onClick={() =>
                    onChange((prev) => ({
                      ...prev,
                      datePreset: preset,
                    }))
                  }
                  className={segmentButtonClass(filters.datePreset === preset)}
                >
                  {label}
                </button>
              ))}
            </div>

            {filters.datePreset === 'custom' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <label className="space-y-1">
                  <span className="block text-[11px] font-semibold text-stone-500">
                    {t('filters.date_from', 'From')}
                  </span>
                  <input
                    type="date"
                    value={filters.dateFrom}
                    max={filters.dateTo || undefined}
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, dateFrom: e.target.value }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-stone-200 bg-stone-50 text-xs font-medium text-stone-800 outline-none focus:ring-2 focus:ring-[#0d9488]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] font-semibold text-stone-500">
                    {t('filters.date_to', 'To')}
                  </span>
                  <input
                    type="date"
                    value={filters.dateTo}
                    min={filters.dateFrom || undefined}
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, dateTo: e.target.value }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-stone-200 bg-stone-50 text-xs font-medium text-stone-800 outline-none focus:ring-2 focus:ring-[#0d9488]"
                  />
                </label>
              </div>
            )}
          </section>

          {/* Language */}
          {facets.languages.length > 0 && (
            <section className="space-y-2.5 pt-5 border-t border-stone-100">
              <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider flex items-center gap-1.5">
                <Languages className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('filters.language_section', 'Language')}</span>
              </h3>
              <div className="flex flex-wrap gap-2">
                {facets.languages.map((lang) => {
                  const active = filters.languages.includes(lang.value);
                  const displayLabel =
                    lang.value === UNSPECIFIED_LANGUAGE_KEY
                      ? t('filters.language_unspecified', 'Unspecified')
                      : lang.label;
                  return (
                    <button
                      key={lang.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onChange((prev) => ({
                          ...prev,
                          languages: toggleArrayValue(prev.languages, lang.value),
                        }))
                      }
                      className={chipButtonClass(active)}
                    >
                      <span>{displayLabel}</span>
                      <span className={`tabular-nums text-[11px] ${active ? 'text-teal-200' : 'text-stone-400'}`}>
                        {lang.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Pin Color & Pin Emoji */}
          {(facets.colors.length > 0 || facets.emojis.length > 0 || emojiSel.mode !== 'all') && (
            <div className="space-y-5 pt-5 border-t border-stone-100">
              {facets.colors.length > 0 && (
                <section className="space-y-2.5">
                  <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider">
                    {t('filters.color_section', 'Pin color')}
                  </h3>
                  <div className="flex items-center gap-2 overflow-x-auto overscroll-x-contain pb-0.5 scrollbar-thin">
                    {facets.colors.map((colorOpt) => {
                      const active = filters.colors.includes(colorOpt.value);
                      return (
                        <button
                          key={colorOpt.value}
                          type="button"
                          aria-pressed={active}
                          aria-label={getColorAriaLabel(colorOpt.value)}
                          title={`${getColorAriaLabel(colorOpt.value)} · ${colorOpt.count}`}
                          onClick={() =>
                            onChange((prev) => ({
                              ...prev,
                              colors: toggleArrayValue(prev.colors, colorOpt.value),
                            }))
                          }
                          className={`min-w-[44px] min-h-[44px] shrink-0 rounded-xl border flex items-center justify-center transition-all ${
                            active
                              ? 'border-[#081e2b] bg-stone-100 ring-2 ring-[#081e2b]/20'
                              : 'border-stone-200 bg-white hover:bg-stone-50'
                          }`}
                        >
                          <span
                            className="w-6 h-6 rounded-full border border-black/10 flex items-center justify-center shadow-xs"
                            style={{ backgroundColor: colorOpt.value }}
                          >
                            {active && <Check className="w-3.5 h-3.5 text-white stroke-[3] drop-shadow" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {(facets.emojis.length > 0 || emojiSel.mode !== 'all') && (
                <PinEmojiFilter
                  emojis={facets.emojis}
                  selectedEmojis={filters.emojis}
                  selectionMode={emojiSel.mode}
                  isAllSelectedUI={emojisAllSelectedUI}
                  limitWarning={
                    limitFeedback?.field === 'emojis'
                      ? limitFeedback.mode === 'exclude'
                        ? t('filters.emoji_limit_reached_exclude', {
                            limit: MAX_EMOJI_SELECTIONS,
                            defaultValue: `Maximum of ${MAX_EMOJI_SELECTIONS} excluded emojis reached. Re-select an excluded emoji or use Select all.`,
                          })
                        : t('filters.emoji_limit_reached_include', {
                            limit: MAX_EMOJI_SELECTIONS,
                            defaultValue: `Maximum of ${MAX_EMOJI_SELECTIONS} selected emojis reached. Remove an emoji to pick another.`,
                          })
                      : null
                  }
                  onToggleEmoji={(emojiValue) => {
                    const res = toggleEmojiInFilters(filters, emojiValue, {
                      allSelectedUI: emojisAllSelectedUI,
                    });
                    if (res.limitReached && res.limit) {
                      reportLimitFeedback('emojis', res.limit, res.limitMode);
                      return;
                    }
                    setEmojisAllSelectedUI(res.allSelectedUI);
                    onChange(res.filters);
                    clearLimitFeedback();
                  }}
                  onSelectAll={() => {
                    setEmojisAllSelectedUI(true);
                    onChange((prev) => selectAllEmojisInFilters(prev));
                    clearLimitFeedback();
                  }}
                  onClearAll={() => {
                    setEmojisAllSelectedUI(false);
                    onChange((prev) => clearAllEmojisInFilters(prev));
                    clearLimitFeedback();
                  }}
                  countsByEmoji={emojiCountsByValue}
                  isSmallScreen={isSmallScreen}
                />
              )}
            </div>
          )}

          {/* Type, Format & Edits */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-5 border-t border-stone-100">
            <section className="space-y-2.5">
              <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider">
                {t('filters.type_section', 'Note type')}
              </h3>
              <div className={SEGMENT_WRAPPER}>
                {(
                  [
                    ['all', t('filters.type_all', 'All'), null],
                    ['text', t('filters.type_text', 'Text'), <FileText className="w-3.5 h-3.5" aria-hidden="true" />],
                    ['audio', t('filters.type_audio', 'Audio'), <Mic className="w-3.5 h-3.5" aria-hidden="true" />],
                  ] as Array<[NoteTypeFilter, string, React.ReactNode]>
                ).map(([typeVal, label, icon]) => (
                  <button
                    key={typeVal}
                    type="button"
                    aria-pressed={filters.noteType === typeVal}
                    onClick={() =>
                      onChange((prev) => ({ ...prev, noteType: typeVal }))
                    }
                    className={segmentButtonClass(filters.noteType === typeVal)}
                  >
                    {icon}
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </section>

            <section className="space-y-2.5">
              <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider">
                {t('filters.format_section', 'Formatting')}
              </h3>
              <div className={SEGMENT_WRAPPER}>
                {(
                  [
                    ['all', t('filters.format_all', 'All')],
                    ['markdown', t('filters.format_markdown', 'Rich text')],
                    ['plain', t('filters.format_plain', 'Plain text')],
                  ] as Array<[ContentFormatFilter, string]>
                ).map(([fmtVal, label]) => (
                  <button
                    key={fmtVal}
                    type="button"
                    aria-pressed={filters.contentFormat === fmtVal}
                    onClick={() =>
                      onChange((prev) => ({ ...prev, contentFormat: fmtVal }))
                    }
                    className={segmentButtonClass(filters.contentFormat === fmtVal)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>
          </div>

          {/* Edits & (on My Notes) Expiration Status */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-5 border-t border-stone-100">
            <section className="space-y-2.5">
              <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider flex items-center gap-1.5">
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('filters.edited_section', 'Edits')}</span>
              </h3>
              <div className={SEGMENT_WRAPPER}>
                {(
                  [
                    ['all', t('filters.edited_all', 'All')],
                    ['edited', t('filters.edited_only', 'Edited')],
                    ['unedited', t('filters.edited_original', 'Original')],
                  ] as Array<[EditedFilter, string]>
                ).map(([editVal, label]) => (
                  <button
                    key={editVal}
                    type="button"
                    aria-pressed={filters.edited === editVal}
                    onClick={() =>
                      onChange((prev) => ({ ...prev, edited: editVal }))
                    }
                    className={segmentButtonClass(filters.edited === editVal)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>

            {effectiveTab === 'my_notes' && (
              <section className="space-y-2.5">
                <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider">
                  {t('filters.status_section', 'Status & expiration')}
                </h3>
                <div className={SEGMENT_WRAPPER}>
                  {(
                    [
                      ['all', t('filters.status_all', 'All')],
                      ['active', t('filters.status_active', 'Active')],
                      ['expired', t('filters.status_expired', 'Expired')],
                      ['with_expiration', t('filters.status_with_expiration', 'Timed')],
                      ['no_expiration', t('filters.status_no_expiration', 'No expiration')],
                    ] as Array<[ExpirationStatusFilter, string]>
                  ).map(([statusVal, label]) => (
                    <button
                      key={statusVal}
                      type="button"
                      aria-pressed={filters.expirationStatus === statusVal}
                      onClick={() =>
                        onChange((prev) => ({ ...prev, expirationStatus: statusVal }))
                      }
                      className={segmentButtonClass(filters.expirationStatus === statusVal)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Moderation (My Notes only when applicable) */}
          {showModerationSection && (
            <section className="space-y-2.5 pt-5 border-t border-stone-100">
              <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('filters.moderation_section', 'Moderation')}</span>
              </h3>
              <div className="flex flex-wrap gap-2">
                {facets.moderationStates.map((mod) => {
                  const active = filters.moderationStates.includes(mod.value);
                  return (
                    <button
                      key={mod.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onChange((prev) => ({
                          ...prev,
                          moderationStates: toggleArrayValue(prev.moderationStates, mod.value),
                        }))
                      }
                      className={chipButtonClass(active)}
                    >
                      <span>{moderationMeta[mod.value]}</span>
                      <span className={`tabular-nums text-[11px] ${active ? 'text-teal-200' : 'text-stone-400'}`}>
                        {mod.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {/* Sticky Footer CTA */}
        <div className="px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-stone-100 bg-white shrink-0">
          <button
            type="button"
            onClick={handleClose}
            data-testid="nearby-filters-apply-button"
            className="w-full min-h-[48px] px-4 rounded-xl bg-[#081e2b] hover:bg-[#0e2a38] text-white text-sm font-bold transition-colors flex items-center justify-center shadow-sm active:scale-[0.99]"
          >
            <span className="tabular-nums">
              {resultCount === null ? t('anchor.view_on_map', 'View on Map') : t(resultCount === 1 ? 'filters.show_results_one' : 'filters.show_results_other', {
                count: resultCount,
                defaultValue: resultCount === 1 ? `Show ${resultCount} note` : `Show ${resultCount} notes`,
              })}
            </span>
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(sheetContent, document.body)
    : sheetContent;
};

export interface NoteFiltersControlProps {
  variant: 'map' | 'inline';
  user: User | null;
  effectiveTab?: NearbyTab;
  filters?: NearbyNoteFilters;
  onChange?: React.Dispatch<React.SetStateAction<NearbyNoteFilters>>;
  onResetExtra?: () => void;
  facets?: NoteFilterFacets;
  activeExtraCount?: number;
  resultCount?: number;
  scopedNotes?: ReadonlyArray<Note>;
}

export const NoteFiltersControl: React.FC<NoteFiltersControlProps> = ({
  variant,
  user,
  effectiveTab = 'nearby',
  filters,
  onChange,
  onResetExtra,
  facets,
  activeExtraCount,
  resultCount,
  scopedNotes,
}) => {
  const { t } = useTranslation();
  const {
    notes,
    mapAreas,
    discoveryFacets,
    filterNotes,
    sharedFilters,
    setSharedFilters,
    activeSharedFiltersCount,
    resetAllFilters,
  } = useGroupFilter();
  const [isOpen, setIsOpen] = useState(false);

  const resolvedFilters = filters ?? sharedFilters;
  const resolvedOnChange = onChange ?? setSharedFilters;
  const resolvedOnResetExtra = onResetExtra ?? resetAllFilters;
  const resolvedFacets = facets ?? discoveryFacets;
  const resolvedActiveCount = activeExtraCount ?? activeSharedFiltersCount;

  const resolvedResultCount = useMemo(() => {
    if (resultCount !== undefined) return resultCount;
    if (variant === 'map' && mapAreas) {
      if (mapAreas.unfiltered) return null;
      return mapAreas.cells.reduce((total, cell) => total + cell.count, 0);
    }
    const groupFiltered = filterNotes(notes);
    return applyNearbyNoteFilters(
      groupFiltered,
      { ...resolvedFilters, searchTerm: '' },
      { viewerUid: user?.uid }
    ).length;
  }, [filterNotes, notes, resolvedFilters, resultCount, user?.uid, variant, mapAreas]);

  const emojiCountsByValue = useMemo(() => {
    const baseNotes = scopedNotes ?? notes;
    const groupFiltered = filterNotes(baseNotes);
    const matchedIgnoringEmoji = applyNearbyNoteFilters(
      groupFiltered,
      { ...resolvedFilters, emojis: [], emojiMode: undefined, searchTerm: '' },
      { viewerUid: user?.uid }
    );
    const counts = new Map<string, number>();
    for (const note of matchedIgnoringEmoji) {
      const key = (note.emoji || '').trim() || NO_EMOJI_FILTER_KEY;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [filterNotes, notes, resolvedFilters, scopedNotes, user?.uid]);

  return (
    <>
      {variant === 'map' ? (
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          aria-label={t('filters.title', 'Filter notes')}
          title={t('filters.title', 'Filter notes')}
          data-testid="map-filters-button"
          data-tour-target="groups"
          className={`relative p-3 rounded-2xl shadow-lg border transition-all font-bold flex items-center gap-1.5 ${
            resolvedActiveCount > 0
              ? 'bg-[#081e2b] text-white border-[#0d9488]/60 hover:bg-[#0e2a38]'
              : 'bg-white text-stone-600 border-stone-100 hover:bg-stone-50'
          }`}
        >
          <SlidersHorizontal
            className={`w-5 h-5 ${resolvedActiveCount > 0 ? 'text-[#00a88f]' : ''}`}
            aria-hidden="true"
          />
          {resolvedActiveCount > 0 && (
            <span
              data-testid="map-filters-badge"
              className="px-1.5 py-0.5 rounded-full bg-[#0d9488] text-white text-[10px] font-black leading-none tabular-nums"
            >
              {resolvedActiveCount}
            </span>
          )}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          data-testid="nearby-more-filters-button"
          className={`px-3.5 py-2 min-h-[40px] rounded-xl border text-xs font-bold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
            resolvedActiveCount > 0
              ? 'bg-[#081e2b] text-white border-[#0d9488]/50 hover:bg-[#0e2a38]'
              : 'bg-stone-100 text-stone-700 border-stone-200 hover:bg-stone-200/70'
          }`}
        >
          <SlidersHorizontal
            className={`w-3.5 h-3.5 ${
              resolvedActiveCount > 0 ? 'text-[#00a88f]' : 'text-stone-500'
            }`}
            aria-hidden="true"
          />
          <span>{t('filters.button', 'Filters')}</span>
          {resolvedActiveCount > 0 && (
            <span
              data-testid="nearby-extra-filters-badge"
              className="px-1.5 py-0.5 rounded-md bg-[#0d9488] text-white text-[10px] font-black leading-none tabular-nums"
            >
              {resolvedActiveCount}
            </span>
          )}
        </button>
      )}

      <NearbyFiltersSheet
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        filters={resolvedFilters}
        onChange={resolvedOnChange}
        onResetExtra={resolvedOnResetExtra}
        facets={resolvedFacets}
        activeExtraCount={resolvedActiveCount}
        resultCount={resolvedResultCount}
        effectiveTab={effectiveTab}
        isSignedIn={Boolean(user)}
        emojiCountsByValue={emojiCountsByValue}
      />
    </>
  );
};

