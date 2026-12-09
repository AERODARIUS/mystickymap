import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Ban, Check, ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  EmojiCategoryId,
  filterAndSortEmojis,
  getEmojiLabel,
  getPopulatedEmojiCategories,
} from '../lib/emojiCatalog';
import { MAX_EMOJI_SELECTIONS, type SelectionMode } from '../lib/filterSelection';
import { FacetOption, NO_EMOJI_FILTER_KEY } from '../lib/noteFilters';

export interface PinEmojiFilterProps {
  emojis: ReadonlyArray<FacetOption>;
  selectedEmojis: ReadonlyArray<string>;
  selectionMode?: SelectionMode;
  isAllSelectedUI?: boolean;
  limitWarning?: string | null;
  onToggleEmoji: (emojiValue: string) => void;
  onSelectAll?: () => void;
  onClearAll: () => void;
  countsByEmoji?: ReadonlyMap<string, number>;
  isSmallScreen: boolean;
}

const MAX_PRIMARY_CATEGORIES = 7;

function resolveGridColumns(width: number, isSmallScreen: boolean): number {
  if (width <= 0) {
    return isSmallScreen ? 4 : 6;
  }
  if (width < 400) return 4;
  if (width < 500) return 5;
  return 6;
}

export const PinEmojiFilter: React.FC<PinEmojiFilterProps> = ({
  emojis,
  selectedEmojis,
  selectionMode,
  isAllSelectedUI = false,
  limitWarning = null,
  onToggleEmoji,
  onSelectAll,
  onClearAll,
  countsByEmoji,
  isSmallScreen,
}) => {
  const { t, i18n } = useTranslation();
  const locale = i18n?.language;

  const effectiveMode: SelectionMode =
    selectionMode ?? (selectedEmojis.length > 0 ? 'include' : 'all');
  const isExclusionActive = effectiveMode === 'exclude';
  const showAllVisualChecked =
    isExclusionActive || (effectiveMode === 'all' && isAllSelectedUI);

  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<EmojiCategoryId>('all');
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [columns, setColumns] = useState(() => (isSmallScreen ? 4 : 6));
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setColumns((prev) => {
      const measured = gridRef.current ? gridRef.current.clientWidth : 0;
      const next = resolveGridColumns(measured, isSmallScreen);
      return prev === next ? prev : next;
    });
  }, [isSmallScreen]);

  useEffect(() => {
    const el = gridRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    const updateCols = (width: number) => {
      const next = resolveGridColumns(width, isSmallScreen);
      setColumns((prev) => (prev === next ? prev : next));
    };

    updateCols(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        updateCols(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isSmallScreen]);

  // Ensure any previously selected/excluded emojis remain manageable even if temporarily absent from facets
  const catalogEmojis = useMemo<FacetOption[]>(() => {
    const known = new Set(emojis.map((e) => e.value));
    const missingSelected: FacetOption[] = [];
    for (const sel of selectedEmojis) {
      if (!known.has(sel)) {
        missingSelected.push({ value: sel, label: sel, count: 0 });
      }
    }
    return missingSelected.length > 0 ? [...emojis, ...missingSelected] : [...emojis];
  }, [emojis, selectedEmojis]);

  const selectedSet = useMemo(() => new Set(selectedEmojis), [selectedEmojis]);

  const populatedCategories = useMemo(
    () => getPopulatedEmojiCategories(catalogEmojis, locale),
    [catalogEmojis, locale]
  );

  const hasOverflowCategories = populatedCategories.length > MAX_PRIMARY_CATEGORIES;

  const visibleCategories = useMemo(() => {
    if (!hasOverflowCategories || showAllCategories) {
      return populatedCategories;
    }
    const primary = populatedCategories.slice(0, MAX_PRIMARY_CATEGORIES);
    if (activeCategory !== 'all' && !primary.some((c) => c.id === activeCategory)) {
      const activeObj = populatedCategories.find((c) => c.id === activeCategory);
      if (activeObj) {
        return [...primary, activeObj];
      }
    }
    return primary;
  }, [activeCategory, hasOverflowCategories, populatedCategories, showAllCategories]);

  const hiddenCategoryCount = hasOverflowCategories
    ? Math.max(0, populatedCategories.length - visibleCategories.length)
    : 0;

  const filteredEmojis = useMemo(
    () =>
      filterAndSortEmojis(catalogEmojis, {
        query: searchQuery,
        category: activeCategory,
        locale,
      }),
    [activeCategory, catalogEmojis, locale, searchQuery]
  );

  const isFiltering = searchQuery.trim().length > 0 || activeCategory !== 'all';
  const defaultVisibleCount = columns * 2;
  const canToggleExpansion = !isFiltering && filteredEmojis.length > defaultVisibleCount;

  const displayedEmojis = useMemo(() => {
    if (isFiltering || isExpanded || filteredEmojis.length <= defaultVisibleCount) {
      return filteredEmojis;
    }
    return filteredEmojis.slice(0, defaultVisibleCount);
  }, [defaultVisibleCount, filteredEmojis, isExpanded, isFiltering]);

  const noEmojiLabel = t('filters.emoji_none', 'No emoji');

  if (catalogEmojis.length === 0) return null;

  const canShowClearAll =
    effectiveMode !== 'all' || isAllSelectedUI;

  return (
      <section className="space-y-3 min-w-0" data-testid="pin-emoji-section">
        {/* Header with selected count, limit counter, Select all & Clear all */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider flex items-center gap-1.5 min-w-0 flex-wrap">
            <span>{t('filters.emoji_section', 'Pin emoji')}</span>
            {effectiveMode === 'include' && selectedEmojis.length > 0 && (
              <>
                <span
                  data-testid="emoji-selected-count"
                  className="text-xs font-semibold text-[#0d9488] normal-case tracking-normal tabular-nums whitespace-nowrap"
                >
                  {t('filters.selected_inline', {
                    count: selectedEmojis.length,
                    defaultValue: `· ${selectedEmojis.length} selected`,
                  })}
                </span>
                <span
                  data-testid="emoji-limit-counter"
                  className="text-[11px] font-medium text-stone-400 normal-case tracking-normal tabular-nums whitespace-nowrap"
                >
                  ({selectedEmojis.length}/{MAX_EMOJI_SELECTIONS})
                </span>
              </>
            )}
            {effectiveMode === 'exclude' && selectedEmojis.length > 0 && (
              <span
                data-testid="emoji-selected-count"
                className="text-xs font-semibold text-amber-700 normal-case tracking-normal tabular-nums whitespace-nowrap"
              >
                {t('filters.emoji_counter_exclude', {
                  count: selectedEmojis.length,
                  limit: MAX_EMOJI_SELECTIONS,
                  defaultValue: `All except ${selectedEmojis.length} of ${MAX_EMOJI_SELECTIONS} emojis excluded`,
                })}
              </span>
            )}
            {effectiveMode === 'none' && (
              <span
                data-testid="emoji-selected-count"
                className="text-xs font-semibold text-stone-600 normal-case tracking-normal whitespace-nowrap"
              >
                {t('filters.none_selected_label', 'None')}
              </span>
            )}
            {effectiveMode === 'all' && isAllSelectedUI && (
              <span className="text-[11px] font-medium text-[#0d9488] normal-case tracking-normal">
                {t('filters.exclude_mode_hint', 'All selected — tap items to exclude')}
              </span>
            )}
          </h3>

          <div className="flex items-center gap-1.5 shrink-0">
            {onSelectAll && (
              <button
                type="button"
                data-testid="select-all-emojis-button"
                onClick={onSelectAll}
                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-xs font-bold text-stone-700 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#0d9488]"
              >
                {t('filters.select_all', 'Select all')}
              </button>
            )}
            {canShowClearAll && (
              <button
                type="button"
                data-testid="clear-all-emojis-button"
                onClick={onClearAll}
                className="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold text-[#0d9488] hover:bg-teal-50 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#0d9488]"
              >
                {t('filters.emoji_clear_all', 'Clear all')}
              </button>
            )}
          </div>
        </div>

        {/* Accessible limit feedback */}
        {limitWarning && (
          <div
            role="status"
            aria-live="polite"
            data-testid="emoji-limit-warning"
            className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold"
          >
            {limitWarning}
          </div>
        )}

        {/* Independent selected/excluded emoji chips area */}
        {(effectiveMode === 'include' || effectiveMode === 'exclude') &&
          selectedEmojis.length > 0 && (
            <div
              data-testid="selected-emojis-list"
              aria-label={t('filters.selected_emojis_aria', 'Selected pin emojis')}
              className="flex flex-wrap items-center gap-1.5 pb-1 border-b border-stone-100"
            >
              {selectedEmojis.map((emojiVal) => {
                const isNone = emojiVal === NO_EMOJI_FILTER_KEY;
                const label = getEmojiLabel(emojiVal, locale, noEmojiLabel);
                const chipDisplay = isNone ? label : `${emojiVal} ${label}`;
                return (
                  <button
                    key={emojiVal}
                    type="button"
                    onClick={() => onToggleEmoji(emojiVal)}
                    aria-label={t('filters.clear_filter', {
                      label: chipDisplay,
                      defaultValue: `Remove ${chipDisplay} filter`,
                    })}
                    className={`px-2.5 py-1.5 min-h-[36px] rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-[#0d9488] ${
                      isExclusionActive
                        ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950'
                        : 'border-teal-200 bg-teal-50/90 hover:bg-teal-100/80 text-[#081e2b]'
                    }`}
                  >
                    {isExclusionActive && (
                      <span className="text-[10px] font-black uppercase text-amber-700">
                        ×
                      </span>
                    )}
                    {isNone ? (
                      <Ban className="w-3.5 h-3.5 text-stone-500 shrink-0" aria-hidden="true" />
                    ) : (
                      <span className="text-sm leading-none shrink-0" aria-hidden="true">
                        {emojiVal}
                      </span>
                    )}
                    <span className="truncate max-w-[140px]">{label}</span>
                    <X className="w-3.5 h-3.5 text-stone-500 shrink-0" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          )}

        {/* Semantic Search Input */}
        <div className="relative">
          <Search
            className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            role="searchbox"
            data-testid="emoji-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t(
              'filters.emoji_search_placeholder',
              'Search emojis or keywords...'
            )}
            aria-label={t(
              'filters.emoji_search_placeholder',
              'Search emojis or keywords...'
            )}
            className="w-full min-h-[42px] pl-9 pr-9 py-2 rounded-xl bg-stone-100 border border-stone-200/70 text-xs text-stone-800 placeholder:text-stone-400 outline-none focus:ring-2 focus:ring-[#0d9488] focus:bg-white transition-colors"
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              data-testid="clear-emoji-search-button"
              onClick={() => setSearchQuery('')}
              aria-label={t('filters.clear_emoji_search', 'Clear search')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[32px] min-h-[32px] rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-200/60 flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-[#0d9488]"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Category Selector (wrapping naturally, no horizontal scroll) */}
        {populatedCategories.length > 2 && (
          <div
            data-testid="emoji-category-bar"
            role="group"
            aria-label={t('filters.emoji_categories_aria', 'Emoji categories')}
            className="flex flex-wrap items-center gap-1.5"
          >
            {visibleCategories.map((cat) => {
              const active = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActiveCategory(cat.id)}
                  className={`px-3 py-1.5 min-h-[34px] rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#0d9488] ${
                    active
                      ? 'bg-[#081e2b] text-white border-[#081e2b]'
                      : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-50 hover:border-stone-300'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}

            {hasOverflowCategories && (
              <button
                type="button"
                data-testid="toggle-more-categories-button"
                aria-expanded={showAllCategories}
                onClick={() => setShowAllCategories((prev) => !prev)}
                className="px-3 py-1.5 min-h-[34px] rounded-xl border border-dashed border-stone-300 bg-stone-50 hover:bg-stone-100 text-xs font-semibold text-[#0d9488] transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 focus-visible:outline-2 focus-visible:outline-[#0d9488]"
              >
                <span>
                  {showAllCategories
                    ? t('filters.fewer_categories', 'Fewer categories')
                    : t('filters.more_categories', {
                        count: hiddenCategoryCount,
                        defaultValue: `More categories (+${hiddenCategoryCount})`,
                      })}
                </span>
              </button>
            )}
          </div>
        )}

        {/* Subheader: Available / Matching emojis + count */}
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-stone-600">
            {isFiltering
              ? t('filters.matching_emojis', 'Matching emojis')
              : t('filters.available_emojis', 'Available emojis')}
          </span>
          <span
            data-testid="emoji-match-count"
            className="font-mono text-[11px] font-medium text-stone-500 tabular-nums"
          >
            {t(
              filteredEmojis.length === 1
                ? 'filters.emoji_count_one'
                : 'filters.emoji_count_other',
              {
                count: filteredEmojis.length,
                defaultValue:
                  filteredEmojis.length === 1
                    ? '1 emoji'
                    : `${filteredEmojis.length} emojis`,
              }
            )}
          </span>
        </div>

        {/* Emoji Grid (no nested vertical or horizontal scrolling) */}
        {filteredEmojis.length > 0 ? (
          <div
            ref={gridRef}
            data-testid="emoji-filter-list"
            className="grid grid-cols-4 min-[440px]:grid-cols-5 sm:grid-cols-6 gap-2"
          >
            {displayedEmojis.map((emojiOpt) => {
              const active =
                effectiveMode === 'none'
                  ? false
                  : showAllVisualChecked
                    ? !selectedSet.has(emojiOpt.value)
                    : selectedSet.has(emojiOpt.value);
              const isNone = emojiOpt.value === NO_EMOJI_FILTER_KEY;
              const label = getEmojiLabel(emojiOpt.value, locale, noEmojiLabel);
              const displayCount = countsByEmoji
                ? (countsByEmoji.get(emojiOpt.value) ?? 0)
                : emojiOpt.count;

              const accessibleName = isNone
                ? `${label} (${displayCount})`
                : `${emojiOpt.value} ${label} (${displayCount})`;

              return (
                <button
                  key={emojiOpt.value}
                  type="button"
                  aria-pressed={active}
                  aria-label={accessibleName}
                  onClick={() => onToggleEmoji(emojiOpt.value)}
                  className={`relative min-w-[44px] min-h-[60px] px-2 py-2 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all focus-visible:outline-2 focus-visible:outline-[#0d9488] ${
                    active
                      ? 'border-[#081e2b] bg-[#081e2b] text-white shadow-sm ring-2 ring-[#081e2b]/15'
                      : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50 hover:border-stone-300'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#0d9488] text-white flex items-center justify-center shadow-xs"
                    >
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </span>
                  )}

                  {isNone ? (
                    <Ban
                      className={`w-5 h-5 leading-none shrink-0 ${
                        active ? 'text-teal-200' : 'text-stone-400'
                      }`}
                      aria-hidden="true"
                    />
                  ) : (
                    <span className="text-2xl leading-none shrink-0" aria-hidden="true">
                      {emojiOpt.value}
                    </span>
                  )}

                  <span
                    className={`text-[10px] font-mono tabular-nums leading-none ${
                      active
                        ? 'text-teal-200'
                        : displayCount === 0
                          ? 'text-stone-300'
                          : 'text-stone-400'
                    }`}
                  >
                    {displayCount}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div
            data-testid="emoji-empty-state"
            className="py-6 px-4 text-center rounded-2xl border border-dashed border-stone-200 bg-stone-50/70 space-y-2.5"
          >
            <p className="text-xs font-semibold text-stone-600">
              {searchQuery.trim()
                ? t('filters.emoji_no_results_query', {
                    query: searchQuery.trim(),
                    defaultValue: `No emojis match "${searchQuery.trim()}"`,
                  })
                : t(
                    'filters.emoji_no_results_category',
                    'No emojis available in this category.'
                  )}
            </p>
            <div className="flex items-center justify-center gap-2 flex-wrap">
              {searchQuery.trim() && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="px-3 py-1.5 min-h-[34px] rounded-xl bg-white border border-stone-200 hover:bg-stone-100 text-xs font-bold text-stone-700 transition-colors"
                >
                  {t('filters.clear_emoji_search', 'Clear search')}
                </button>
              )}
              {activeCategory !== 'all' && (
                <button
                  type="button"
                  onClick={() => setActiveCategory('all')}
                  className="px-3 py-1.5 min-h-[34px] rounded-xl bg-[#081e2b] text-white hover:bg-[#0e2a38] text-xs font-bold transition-colors"
                >
                  {t('filters.show_all_categories', 'All categories')}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Progressive disclosure toggle */}
        {canToggleExpansion && (
          <button
            type="button"
            data-testid="toggle-emoji-grid-button"
            aria-expanded={isExpanded}
            onClick={() => setIsExpanded((prev) => !prev)}
            className="w-full min-h-[40px] px-4 py-2 rounded-xl border border-stone-200 bg-stone-50/80 hover:bg-stone-100 text-xs font-bold text-[#081e2b] transition-colors flex items-center justify-center gap-1.5 focus-visible:outline-2 focus-visible:outline-[#0d9488]"
          >
            {isExpanded ? (
              <>
                <span>{t('filters.show_less', 'Show less')}</span>
                <ChevronUp className="w-4 h-4 text-[#0d9488]" aria-hidden="true" />
              </>
            ) : (
              <>
                <span>
                  {t('filters.show_all_count', {
                    count: filteredEmojis.length,
                    defaultValue: `Show all (${filteredEmojis.length})`,
                  })}
                </span>
                <ChevronDown className="w-4 h-4 text-[#0d9488]" aria-hidden="true" />
              </>
            )}
          </button>
        )}
      </section>
  );
};
