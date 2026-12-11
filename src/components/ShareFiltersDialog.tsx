import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  Copy,
  Globe,
  MapPin,
  Share2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useIsSmallScreen } from '../hooks/useIsSmallScreen';
import { useShareFilters } from '../hooks/useShareFilters';
import { useGroupFilter } from '../context/GroupFilterContext';
import type {
  LimitExceededField,
  NonShareableRestriction,
  SharedGeographicArea,
} from '../lib/filterUrlCodec';
import type { NearbyNoteFilters, NearbyTab } from '../lib/noteFilters';

export interface ShareFiltersDialogProps {
  isOpen: boolean;
  onClose: () => void;
  view: 'map' | 'anchor';
  effectiveTab?: NearbyTab;
  candidateGeoArea: SharedGeographicArea | null;
  filtersOverride?: NearbyNoteFilters;
}

export const ShareFiltersDialog: React.FC<ShareFiltersDialogProps> = (props) => {
  if (!props.isOpen) return null;
  return <ShareFiltersDialogContent {...props} />;
};

const ShareFiltersDialogContent: React.FC<ShareFiltersDialogProps> = ({
  isOpen,
  onClose,
  view,
  effectiveTab = 'nearby',
  candidateGeoArea,
  filtersOverride,
}) => {
  const { t } = useTranslation();
  const { isSharedSession, isSharedSessionBannerDismissed, exitSharedSession } = useGroupFilter();
  const isSmallScreen = useIsSmallScreen();
  const titleId = useId();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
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
  }, []);

  const {
    geoScope,
    setGeoScope,
    analysis,
    urlResult,
    isBuilding,
    copyState,
    copyLink,
    canNativeShare,
    triggerNativeShare,
  } = useShareFilters({
    isOpen,
    view,
    effectiveTab,
    candidateGeoArea,
    filtersOverride,
  });

  const warningTextMap: Record<NonShareableRestriction, string> = {
    only_mine: t(
      'shareFilters.warning_only_mine',
      '“Only my notes” is omitted because shared links only filter public discovery.'
    ),
    private_visibility: t(
      'shareFilters.warning_private',
      'Private visibility is excluded from public share links.'
    ),
    unlisted_visibility: t(
      'shareFilters.warning_unlisted',
      'Unlisted visibility is excluded from public share links.'
    ),
    moderation_state: t(
      'shareFilters.warning_moderation',
      'Internal moderation filters are excluded from public share links.'
    ),
    expired_status: t(
      'shareFilters.warning_expired',
      'Expired-note filtering is excluded because expired notes are hidden publicly.'
    ),
    my_notes_tab: t(
      'shareFilters.warning_my_notes_tab',
      'The My Notes tab is personal; the shared link targets public nearby discovery.'
    ),
  };

  const fieldLabelMap: Record<LimitExceededField, string> = {
    groups: t('groups.filter_button', 'Groups'),
    emojis: t('filters.emoji_section', 'Pin emoji'),
    authors: t('filters.author_section', 'Author'),
    search_term: t('anchor.search_placeholder', 'Search'),
  };

  const modal = (
    <div
      className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center"
      data-testid="share-filters-dialog-wrapper"
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 bg-[#081e2b]/50 backdrop-blur-[2px]"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="share-filters-dialog"
        className={`relative w-full bg-white shadow-2xl border border-stone-200 flex flex-col overflow-hidden ${
          isSmallScreen
            ? 'rounded-t-3xl max-h-[90dvh]'
            : 'sm:max-w-lg rounded-3xl max-h-[85dvh] mx-4'
        }`}
      >
        {isSmallScreen && (
          <div className="pt-2.5 pb-1 flex justify-center shrink-0" aria-hidden="true">
            <div className="w-10 h-1.5 rounded-full bg-stone-300" />
          </div>
        )}

        {/* Header */}
        <div className="px-5 py-4 border-b border-stone-100 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-teal-50 text-[#0d9488] flex items-center justify-center shrink-0">
              <Share2 className="w-4 h-4" aria-hidden="true" />
            </div>
            <h2 id={titleId} className="text-base font-black text-stone-900 truncate">
              {t('shareFilters.title', 'Share current filters')}
            </h2>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label={t('shareFilters.close', 'Close share dialog')}
            className="min-w-[44px] min-h-[44px] rounded-full text-stone-500 hover:text-stone-800 hover:bg-stone-100 flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-[#0d9488]"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
          <p className="text-xs text-stone-600 leading-relaxed">
            {t(
              'shareFilters.subtitle',
              'Anyone opening this link sees matching public notes dynamically, including new notes added later.'
            )}
          </p>

          {effectiveTab === 'nearby' && isSharedSession && isSharedSessionBannerDismissed && (
            <button
              type="button"
              onClick={() => {
                exitSharedSession();
                onClose();
              }}
              className="min-h-11 rounded-xl bg-teal-50 px-3 text-xs font-bold text-teal-800 hover:bg-teal-100"
            >
              {t('shareFilters.shared_session_exit', 'Exit shared filters')}
            </button>
          )}

          {/* Geographic scope radio choice */}
          <fieldset className="space-y-2">
            <legend className="text-xs font-bold text-stone-500 uppercase tracking-wider">
              {t('shareFilters.scope_legend', 'Geographic scope')}
            </legend>

            <label
              className={`flex items-start gap-3 p-3 rounded-2xl border cursor-pointer transition-colors ${
                geoScope === 'filters_only'
                  ? 'border-[#0d9488] bg-teal-50/50'
                  : 'border-stone-200 bg-white hover:bg-stone-50'
              }`}
            >
              <input
                type="radio"
                name="share-geo-scope"
                value="filters_only"
                checked={geoScope === 'filters_only'}
                onChange={() => setGeoScope('filters_only')}
                className="mt-0.5 accent-[#0d9488]"
              />
              <span className="min-w-0 space-y-0.5">
                <span className="flex items-center gap-1.5 text-xs font-bold text-stone-900">
                  <Globe className="w-3.5 h-3.5 text-[#0d9488]" aria-hidden="true" />
                  <span>{t('shareFilters.scope_filters_only', 'Share filters only')}</span>
                </span>
                <span className="block text-[11px] text-stone-500">
                  {t(
                    'shareFilters.scope_filters_only_desc',
                    'Applies your filter criteria without attaching map coordinates.'
                  )}
                </span>
              </span>
            </label>

            <label
              className={`flex items-start gap-3 p-3 rounded-2xl border transition-colors ${
                !candidateGeoArea
                  ? 'border-stone-200 bg-stone-50 opacity-60 cursor-not-allowed'
                  : geoScope === 'filters_and_area'
                    ? 'border-[#0d9488] bg-teal-50/50 cursor-pointer'
                    : 'border-stone-200 bg-white hover:bg-stone-50 cursor-pointer'
              }`}
            >
              <input
                type="radio"
                name="share-geo-scope"
                value="filters_and_area"
                disabled={!candidateGeoArea}
                checked={geoScope === 'filters_and_area'}
                onChange={() => setGeoScope('filters_and_area')}
                className="mt-0.5 accent-[#0d9488]"
              />
              <span className="min-w-0 space-y-0.5">
                <span className="flex items-center gap-1.5 text-xs font-bold text-stone-900">
                  <MapPin className="w-3.5 h-3.5 text-[#0d9488]" aria-hidden="true" />
                  <span>{t('shareFilters.scope_filters_and_area', 'Share filters and area')}</span>
                </span>
                <span className="block text-[11px] text-stone-500">
                  {candidateGeoArea
                    ? t('shareFilters.scope_filters_and_area_desc', {
                        lat: candidateGeoArea.lat.toFixed(4),
                        lng: candidateGeoArea.lng.toFixed(4),
                        defaultValue: `Includes coordinates (${candidateGeoArea.lat.toFixed(
                          4
                        )}, ${candidateGeoArea.lng.toFixed(4)}) and view extent.`,
                      })
                    : t(
                        'shareFilters.scope_area_unavailable',
                        'Area coordinates are unavailable right now. Enable location or open Map View first.'
                      )}
                </span>
              </span>
            </label>
          </fieldset>

          {/* Privacy & personal-only filter exclusion notices */}
          {analysis.excludedRestrictions.length > 0 && (
            <div
              role="note"
              data-testid="share-filters-privacy-warnings"
              className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 space-y-1.5"
            >
              <p className="text-xs font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                <span>
                  {t(
                    'shareFilters.warnings_title',
                    'Personal filters excluded from public link'
                  )}
                </span>
              </p>
              <ul className="list-disc pl-5 space-y-0.5 text-[11px] text-amber-900">
                {analysis.excludedRestrictions.map((code) => (
                  <li key={code}>{warningTextMap[code]}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Limit blocker */}
          {!analysis.canShare && (
            <div
              role="alert"
              data-testid="share-filters-limit-blocker"
              className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-900 text-xs font-semibold flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {t('shareFilters.overflow_blocker', {
                  fields: analysis.exceedsLimits.map((f) => fieldLabelMap[f]).join(', '),
                  defaultValue: `Reduce selections within the limits (${analysis.exceedsLimits
                    .map((f) => fieldLabelMap[f])
                    .join(', ')}) before sharing.`,
                })}
              </span>
            </div>
          )}

          {/* URL budget failure */}
          {analysis.canShare && urlResult && !urlResult.ok && (
            <div
              role="alert"
              data-testid="share-filters-budget-error"
              className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-900 text-xs font-semibold flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {t('shareFilters.budget_error', {
                  budget: urlResult.budget,
                  defaultValue: `This filter combination produces a URL larger than ${urlResult.budget} characters. Simplify your filters and try again.`,
                })}
              </span>
            </div>
          )}

          {/* Generated URL preview + length status */}
          {analysis.canShare && urlResult?.ok && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500 font-medium">
                <span data-testid="share-url-length-status" className="tabular-nums">
                  {urlResult.compressed
                    ? t('shareFilters.compression_notice', {
                        length: urlResult.length,
                        budget: urlResult.budget,
                        defaultValue: `Compressed compact link (${urlResult.length}/${urlResult.budget} chars).`,
                      })
                    : t('shareFilters.length_status', {
                        length: urlResult.length,
                        budget: urlResult.budget,
                        defaultValue: `URL length: ${urlResult.length} / ${urlResult.budget} characters`,
                      })}
                </span>
              </div>
              <input
                type="text"
                readOnly
                data-testid="share-url-preview-input"
                aria-label={t('shareFilters.title', 'Share current filters')}
                value={urlResult.url}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full px-3 py-2.5 rounded-xl bg-stone-100 border border-stone-200 text-xs font-mono text-stone-800 select-all outline-none focus:ring-2 focus:ring-[#0d9488]"
              />
            </div>
          )}

          <div aria-live="polite" className="min-h-[1.25rem]">
            {copyState === 'copied' && (
              <p
                data-testid="share-url-copied-status"
                className="text-xs font-bold text-[#0d9488] flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('shareFilters.copied', 'Link copied')}</span>
              </p>
            )}
            {copyState === 'failed' && (
              <p className="text-xs font-semibold text-amber-700">
                {t(
                  'shareFilters.copy_failed',
                  'Clipboard access was blocked. Copy the link manually below.'
                )}
              </p>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-stone-100 bg-white flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!analysis.canShare || isBuilding || !urlResult?.ok}
            data-testid="share-filters-copy-button"
            onClick={() => {
              void copyLink();
            }}
            className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#081e2b] hover:bg-[#0e2a38] disabled:bg-stone-300 disabled:text-stone-500 text-white text-sm font-bold transition-colors flex items-center justify-center gap-2 shadow-sm"
          >
            {copyState === 'copied' ? (
              <Check className="w-4 h-4 text-[#00a88f]" aria-hidden="true" />
            ) : (
              <Copy className="w-4 h-4 text-[#00a88f]" aria-hidden="true" />
            )}
            <span>
              {copyState === 'copied'
                ? t('shareFilters.copied', 'Link copied')
                : t('shareFilters.copy_link', 'Copy link')}
            </span>
          </button>

          {canNativeShare && (
            <button
              type="button"
              disabled={!analysis.canShare || isBuilding || !urlResult?.ok}
              data-testid="share-filters-native-button"
              onClick={() => {
                void triggerNativeShare(t('shareFilters.title', 'Share current filters'));
              }}
              className="min-h-[44px] px-4 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 disabled:opacity-50 text-stone-800 text-sm font-bold transition-colors flex items-center justify-center gap-2"
            >
              <Share2 className="w-4 h-4 text-[#0d9488]" aria-hidden="true" />
              <span>{t('shareFilters.share_native', 'Share…')}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(modal, document.body)
    : modal;
};
