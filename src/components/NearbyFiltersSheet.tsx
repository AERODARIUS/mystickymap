import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Calendar,
  Check,
  FileText,
  Globe,
  Languages,
  Link,
  Lock,
  Mic,
  Pencil,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useIsSmallScreen } from '../hooks/useIsSmallScreen';
import {
  ContentFormatFilter,
  DateRangePreset,
  EditedFilter,
  ExpirationStatusFilter,
  KNOWN_COLOR_KEYS,
  NearbyNoteFilters,
  NearbyTab,
  NO_EMOJI_FILTER_KEY,
  NoteFilterFacets,
  NoteTypeFilter,
  toggleArrayValue,
  UNSPECIFIED_LANGUAGE_KEY,
} from '../lib/noteFilters';
import { ModerationState, NotePrivacy } from '../types';

interface NearbyFiltersSheetProps {
  isOpen: boolean;
  onClose: () => void;
  filters: NearbyNoteFilters;
  onChange: React.Dispatch<React.SetStateAction<NearbyNoteFilters>>;
  onResetExtra: () => void;
  facets: NoteFilterFacets;
  activeExtraCount: number;
  resultCount: number;
  effectiveTab: NearbyTab;
  isSignedIn: boolean;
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
}) => {
  const { t } = useTranslation();
  const isSmallScreen = useIsSmallScreen();
  const titleId = useId();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const timer = setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', handleKeyDown);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && document.contains(prev)) {
        prev.focus();
      }
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const showAuthorSection =
    (isSignedIn && effectiveTab === 'nearby') || facets.authors.length > 1;
  const showPrivacySection =
    effectiveTab === 'my_notes' || isSignedIn || facets.privacies.length > 1;
  const showModerationSection =
    effectiveTab === 'my_notes' &&
    facets.moderationStates.some((m) => m.value !== 'visible');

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
        onClick={onClose}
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
            {activeExtraCount > 0 && (
              <button
                type="button"
                onClick={onResetExtra}
                className="min-h-[44px] sm:min-h-[36px] px-3 rounded-xl text-xs font-bold text-[#0d9488] hover:bg-teal-50 transition-colors flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('filters.reset_all', 'Reset all')}</span>
              </button>
            )}
            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              aria-label={t('cluster.close', 'Close')}
              className="min-w-[44px] min-h-[44px] rounded-full text-stone-500 hover:text-stone-800 hover:bg-stone-100 flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-[#0d9488]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Sections */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y scrollbar-thin px-5 py-5 space-y-6">
          {/* Author & Ownership */}
          {showAuthorSection && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider flex items-center gap-1.5">
                  <UserIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('filters.author_section', 'Author')}</span>
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isSignedIn && effectiveTab === 'nearby' && (
                  <button
                    type="button"
                    aria-pressed={filters.onlyMine}
                    onClick={() =>
                      onChange((prev) => ({
                        ...prev,
                        onlyMine: !prev.onlyMine,
                        authors: !prev.onlyMine ? [] : prev.authors,
                      }))
                    }
                    className={chipButtonClass(filters.onlyMine)}
                  >
                    <UserIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('filters.only_mine', 'Only my notes')}</span>
                  </button>
                )}

                {facets.authors.length > 1 && facets.authors.length <= 6 && (
                  <>
                    {facets.authors.map((author) => {
                      const active = filters.authors.includes(author.value);
                      return (
                        <button
                          key={author.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            onChange((prev) => ({
                              ...prev,
                              onlyMine: false,
                              authors: toggleArrayValue(prev.authors, author.value),
                            }))
                          }
                          className={chipButtonClass(active)}
                        >
                          <span className="truncate max-w-[160px]">{author.label}</span>
                          <span className={`tabular-nums text-[11px] ${active ? 'text-teal-200' : 'text-stone-400'}`}>
                            {author.count}
                          </span>
                        </button>
                      );
                    })}
                  </>
                )}

                {facets.authors.length > 6 && (
                  <select
                    aria-label={t('filters.author_section', 'Author')}
                    value={filters.authors[0] || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      onChange((prev) => ({
                        ...prev,
                        onlyMine: false,
                        authors: val ? [val] : [],
                      }));
                    }}
                    className="min-h-[40px] px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs font-semibold text-stone-800 outline-none focus:ring-2 focus:ring-[#0d9488]"
                  >
                    <option value="">{t('filters.all_authors', 'All authors')}</option>
                    {facets.authors.map((author) => (
                      <option key={author.value} value={author.value}>
                        {author.label} ({author.count})
                      </option>
                    ))}
                  </select>
                )}
              </div>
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
          {(facets.colors.length > 0 || facets.emojis.length > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-5 border-t border-stone-100">
              {facets.colors.length > 0 && (
                <section className="space-y-2.5">
                  <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider">
                    {t('filters.color_section', 'Pin color')}
                  </h3>
                  <div className="flex flex-wrap gap-2">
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
                          className={`min-w-[44px] min-h-[44px] rounded-xl border flex items-center justify-center transition-all ${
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

              {facets.emojis.length > 0 && (
                <section className="space-y-2.5">
                  <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wider">
                    {t('filters.emoji_section', 'Pin emoji')}
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {facets.emojis.map((emojiOpt) => {
                      const active = filters.emojis.includes(emojiOpt.value);
                      const isNone = emojiOpt.value === NO_EMOJI_FILTER_KEY;
                      return (
                        <button
                          key={emojiOpt.value}
                          type="button"
                          aria-pressed={active}
                          aria-label={
                            isNone
                              ? t('filters.emoji_none', 'No emoji')
                              : emojiOpt.value
                          }
                          title={`${isNone ? t('filters.emoji_none', 'No emoji') : emojiOpt.value} · ${emojiOpt.count}`}
                          onClick={() =>
                            onChange((prev) => ({
                              ...prev,
                              emojis: toggleArrayValue(prev.emojis, emojiOpt.value),
                            }))
                          }
                          className={`min-w-[44px] min-h-[44px] px-2.5 rounded-xl border flex items-center justify-center gap-1 transition-all ${
                            active
                              ? 'border-[#081e2b] bg-[#081e2b] text-white'
                              : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                          }`}
                        >
                          {isNone ? (
                            <span className="text-xs font-semibold whitespace-nowrap">
                              {t('filters.emoji_none', 'No emoji')}
                            </span>
                          ) : (
                            <span className="text-lg leading-none">{emojiOpt.value}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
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
            onClick={onClose}
            data-testid="nearby-filters-apply-button"
            className="w-full min-h-[48px] px-4 rounded-xl bg-[#081e2b] hover:bg-[#0e2a38] text-white text-sm font-bold transition-colors flex items-center justify-center shadow-sm active:scale-[0.99]"
          >
            <span className="tabular-nums">
              {t(resultCount === 1 ? 'filters.show_results_one' : 'filters.show_results_other', {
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
