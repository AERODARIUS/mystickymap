import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Filter, RotateCcw, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useGroupFilter } from '../context/GroupFilterContext';
import { useIsSmallScreen } from '../hooks/useIsSmallScreen';

interface GroupFilterProps {
  variant?: 'map' | 'inline';
  className?: string;
}

export const GroupFilter: React.FC<GroupFilterProps> = ({
  variant = 'map',
  className = '',
}) => {
  const { t } = useTranslation();
  const isSmallScreen = useIsSmallScreen();
  const {
    filterEntries,
    preferences,
    isFilterActive,
    isUnrestricted,
    includeUngrouped,
    selectedGroupKeys,
    isGroupSelected,
    toggleGroup,
    toggleUngrouped,
    selectAll,
    clearAll,
    resetFilters,
    ungroupedCount,
  } = useGroupFilter();

  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setIsOpen(false);
      }
    };

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!panelRef.current || !panelRef.current.contains(target))
      ) {
        setIsOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => {
        searchInputRef.current?.focus();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return filterEntries;
    return filterEntries.filter((entry) => entry.label.toLowerCase().includes(q));
  }, [filterEntries, searchQuery]);

  const isEmptySelection =
    !isUnrestricted && selectedGroupKeys.size === 0 && !includeUngrouped;

  const activeBadgeText = useMemo(() => {
    if (isUnrestricted) return null;
    if (isEmptySelection) return '0';
    const count = selectedGroupKeys.size + (includeUngrouped ? 1 : 0);
    return String(count);
  }, [isUnrestricted, isEmptySelection, selectedGroupKeys.size, includeUngrouped]);

  const inlineSummary = useMemo(() => {
    if (isUnrestricted) return t('groups.all_active', 'All');
    if (isEmptySelection) return t('groups.none_selected', 'None');
    if (selectedGroupKeys.size === 0 && includeUngrouped) {
      return t('groups.ungrouped', 'Ungrouped');
    }
    const count = selectedGroupKeys.size + (includeUngrouped ? 1 : 0);
    return t('groups.selected_count', {
      count,
      defaultValue: `${count} active`,
    });
  }, [isUnrestricted, isEmptySelection, selectedGroupKeys.size, includeUngrouped, t]);

  const filterDialog = isOpen ? (
    <div
      ref={panelRef}
      id={panelId}
      role="dialog"
      aria-modal={isSmallScreen ? true : undefined}
      aria-label={t('groups.filter_title', 'Filter by group')}
      data-testid="group-filter-popover"
      className={
        isSmallScreen
          ? 'fixed inset-0 z-[90] bg-white flex flex-col h-[100dvh] w-full overflow-hidden'
          : 'absolute left-0 mt-2 w-72 sm:w-80 bg-white rounded-2xl shadow-2xl border border-stone-200 z-[75] overflow-hidden flex flex-col max-h-[70dvh]'
      }
    >
      {/* Header */}
      <div
        className={`border-b border-stone-100 flex items-center justify-between gap-2 shrink-0 ${
          isSmallScreen
            ? 'px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] bg-white'
            : 'px-4 py-3 bg-stone-50/70'
        }`}
      >
        <div className="min-w-0">
          <h3
            className={`font-black text-stone-900 uppercase tracking-wider ${
              isSmallScreen ? 'text-sm' : 'text-xs'
            }`}
          >
            {t('groups.filter_title', 'Filter by group')}
          </h3>
        </div>
        <div className="flex items-center gap-1.5">
          {isFilterActive && (
            <button
              type="button"
              onClick={resetFilters}
              className={`rounded-lg font-bold text-[#0d9488] hover:bg-teal-50 transition-colors flex items-center gap-1 ${
                isSmallScreen ? 'px-2.5 py-2 text-xs min-h-[44px]' : 'px-2 py-1 text-[11px]'
              }`}
            >
              <RotateCcw className={isSmallScreen ? 'w-3.5 h-3.5' : 'w-3 h-3'} aria-hidden="true" />
              <span>{t('groups.reset', 'Reset')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label={t('cluster.close', 'Close')}
            className={
              isSmallScreen
                ? 'min-w-[44px] min-h-[44px] rounded-full bg-stone-100 hover:bg-stone-200 text-stone-700 flex items-center justify-center transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0d9488]'
                : 'p-1 text-stone-400 hover:text-stone-700 hover:bg-stone-100 rounded-lg transition-colors'
            }
          >
            <X className={isSmallScreen ? 'w-5 h-5' : 'w-4 h-4'} />
          </button>
        </div>
      </div>

      {/* Search & Bulk Actions */}
      <div
        className={`border-b border-stone-100 shrink-0 ${
          isSmallScreen ? 'p-4 space-y-3 bg-stone-50/70' : 'p-3 space-y-2.5'
        }`}
      >
        <div className="relative">
          <Search
            className={`text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${
              isSmallScreen ? 'w-4 h-4' : 'w-3.5 h-3.5'
            }`}
          />
          <input
            ref={searchInputRef}
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('groups.filter_search_placeholder', 'Search groups...')}
            aria-label={t('groups.filter_search_placeholder', 'Search groups...')}
            className={`w-full rounded-xl text-stone-800 placeholder:text-stone-400 outline-none focus:ring-2 focus:ring-[#0d9488] ${
              isSmallScreen
                ? 'pl-9 pr-8 py-2.5 bg-white border border-stone-200 text-sm'
                : 'pl-8 pr-7 py-1.5 bg-stone-100 text-xs'
            }`}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label={t('creator.clear_text', 'Clear text')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-600 p-1"
            >
              <X className={isSmallScreen ? 'w-4 h-4' : 'w-3 h-3'} />
            </button>
          )}
        </div>

        <div
          className={`flex items-center justify-between gap-2 font-bold ${
            isSmallScreen ? 'text-xs' : 'text-[11px] gap-1.5'
          }`}
        >
          <button
            type="button"
            onClick={selectAll}
            className={`flex-1 px-2 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 transition-colors text-center ${
              isSmallScreen ? 'py-2.5 bg-white border border-stone-200' : 'py-1.5'
            }`}
          >
            {t('groups.select_all', 'Select all')}
          </button>
          <button
            type="button"
            onClick={clearAll}
            className={`flex-1 px-2 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 transition-colors text-center ${
              isSmallScreen ? 'py-2.5 bg-white border border-stone-200' : 'py-1.5'
            }`}
          >
            {t('groups.clear_all', 'Clear all')}
          </button>
          <button
            type="button"
            onClick={resetFilters}
            disabled={!isFilterActive && preferences.mode === 'unrestricted'}
            className={`flex-1 px-2 rounded-lg bg-teal-50 hover:bg-teal-100 text-[#0d9488] disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-center ${
              isSmallScreen ? 'py-2.5' : 'py-1.5'
            }`}
          >
            {t('groups.reset', 'Reset')}
          </button>
        </div>
      </div>

      {/* Options List */}
      <div
        className={`flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y space-y-1 scrollbar-thin ${
          isSmallScreen ? 'p-3 pb-[max(1rem,env(safe-area-inset-bottom))]' : 'p-2'
        }`}
      >
        {/* Special Ungrouped Filter Option (not a persisted group) */}
        <label
          className={`flex items-center justify-between gap-2 rounded-xl hover:bg-stone-50 cursor-pointer border-b border-stone-100 mb-1 ${
            isSmallScreen ? 'px-3 py-3 min-h-[48px]' : 'px-2.5 py-2 pb-2.5'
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
              className={`rounded flex items-center justify-center border transition-colors shrink-0 ${
                isSmallScreen ? 'w-5 h-5' : 'w-4 h-4'
              } ${
                includeUngrouped
                  ? 'bg-[#0d9488] border-[#0d9488] text-white'
                  : 'bg-white border-stone-300'
              }`}
            >
              {includeUngrouped && <Check className={isSmallScreen ? 'w-3.5 h-3.5 stroke-[3]' : 'w-3 h-3 stroke-[3]'} />}
            </span>
            <span
              className={`font-bold text-stone-700 italic truncate ${
                isSmallScreen ? 'text-sm' : 'text-xs'
              }`}
            >
              {t('groups.ungrouped', 'Ungrouped')}
            </span>
          </span>
          <span
            className={`font-mono text-stone-400 tabular-nums shrink-0 ${
              isSmallScreen ? 'text-xs' : 'text-[11px]'
            }`}
          >
            {ungroupedCount}
          </span>
        </label>

        {filteredEntries.length > 0 ? (
          filteredEntries.map((entry) => {
            const checked = isGroupSelected(entry.key);
            return (
              <label
                key={entry.key}
                className={`flex items-center justify-between gap-2 rounded-xl hover:bg-stone-50 cursor-pointer ${
                  isSmallScreen ? 'px-3 py-3 min-h-[48px]' : 'px-2.5 py-2'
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
                    className={`rounded flex items-center justify-center border transition-colors shrink-0 ${
                      isSmallScreen ? 'w-5 h-5' : 'w-4 h-4'
                    } ${
                      checked
                        ? 'bg-[#0d9488] border-[#0d9488] text-white'
                        : 'bg-white border-stone-300'
                    }`}
                  >
                    {checked && <Check className={isSmallScreen ? 'w-3.5 h-3.5 stroke-[3]' : 'w-3 h-3 stroke-[3]'} />}
                  </span>
                  <span className="min-w-0">
                    <span
                      className={`block font-semibold text-stone-800 truncate ${
                        isSmallScreen ? 'text-sm' : 'text-xs'
                      }`}
                    >
                      {entry.label}
                    </span>
                    {!entry.isAvailable && (
                      <span
                        className={`block text-stone-400 ${
                          isSmallScreen ? 'text-xs' : 'text-[10px]'
                        }`}
                      >
                        {t('groups.temporarily_unavailable', 'Not in current view')}
                      </span>
                    )}
                  </span>
                </span>
                <span
                  className={`font-mono text-stone-400 tabular-nums shrink-0 ${
                    isSmallScreen ? 'text-xs' : 'text-[11px]'
                  }`}
                >
                  {entry.count}
                </span>
              </label>
            );
          })
        ) : (
          <p className={`py-4 px-2 text-center text-stone-400 ${isSmallScreen ? 'text-sm' : 'text-xs'}`}>
            {searchQuery.trim()
              ? t('groups.no_matching_groups', {
                  query: searchQuery.trim(),
                  defaultValue: `No groups match "${searchQuery.trim()}".`,
                })
              : t('groups.no_groups_yet', 'No groups available yet.')}
          </p>
        )}
      </div>
    </div>
  ) : null;

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {variant === 'map' ? (
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          aria-controls={panelId}
          aria-label={t('groups.filter_title', 'Filter by group')}
          title={t('groups.filter_title', 'Filter by group')}
          data-testid="map-group-filter-button"
          data-tour-target="groups"
          className={`relative p-3 rounded-2xl shadow-lg border transition-all font-bold flex items-center gap-1.5 ${
            isFilterActive
              ? 'bg-[#081e2b] text-white border-[#0d9488]/60 hover:bg-[#0e2a38]'
              : 'bg-white text-stone-600 border-stone-100 hover:bg-stone-50'
          }`}
        >
          <Filter className={`w-5 h-5 ${isFilterActive ? 'text-[#00a88f]' : ''}`} aria-hidden="true" />
          {activeBadgeText !== null && (
            <span
              data-testid="group-filter-active-badge"
              className="px-1.5 py-0.5 rounded-full bg-[#0d9488] text-white text-[10px] font-black leading-none tabular-nums"
            >
              {activeBadgeText}
            </span>
          )}
        </button>
      ) : (
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setIsOpen((prev) => !prev)}
            aria-expanded={isOpen}
            aria-controls={panelId}
            data-testid="nearby-group-filter-button"
            className={`px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-2 transition-colors ${
              isFilterActive
                ? 'bg-[#081e2b] text-white border-[#0d9488]/50 hover:bg-[#0e2a38]'
                : 'bg-stone-100 text-stone-700 border-stone-200 hover:bg-stone-200/70'
            }`}
          >
            <Filter className={`w-3.5 h-3.5 ${isFilterActive ? 'text-[#00a88f]' : 'text-stone-500'}`} aria-hidden="true" />
            <span>{t('groups.filter_button', 'Groups')}:</span>
            <span className={isFilterActive ? 'text-[#00a88f]' : 'text-stone-900'}>
              {inlineSummary}
            </span>
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>

          {isFilterActive && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-2.5 py-2 rounded-xl text-xs font-semibold text-[#0d9488] hover:bg-teal-50 transition-colors flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('groups.reset', 'Reset')}</span>
            </button>
          )}
        </div>
      )}

      {filterDialog &&
        (isSmallScreen && typeof document !== 'undefined'
          ? createPortal(filterDialog, document.body)
          : filterDialog)}
    </div>
  );
};
