import React, { useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  ExternalLink,
  Globe,
  Info,
  PauseCircle,
  PlayCircle,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CustomMap } from '../types';
import { buildEmbedIframeSnippet, normalizeAuthorizedWebsite } from '../lib/customMaps';
import { buildEmbedUrl } from '../lib/viewRouting';
import { copyTextToClipboard } from '../lib/clipboard';
import { updateCustomMap } from '../services/customMapsService';

interface EmbedMapDialogProps {
  map: CustomMap;
  maxAuthorizedWebsites: number;
  isOpen: boolean;
  onClose: () => void;
  onOpenPreview?: () => void;
}

export const EmbedMapDialog: React.FC<EmbedMapDialogProps> = ({
  map,
  maxAuthorizedWebsites,
  isOpen,
  onClose,
  onOpenPreview,
}) => {
  const { t } = useTranslation();
  const [websiteInput, setWebsiteInput] = useState('');
  const [websiteError, setWebsiteError] = useState<string | null>(null);
  const [isSavingWebsites, setIsSavingWebsites] = useState(false);

  const [widthMode, setWidthMode] = useState<'responsive' | 'custom'>('responsive');
  const [customWidthPx, setCustomWidthPx] = useState('800');
  const [heightPx, setHeightPx] = useState(450);
  const [iframeTitle, setIframeTitle] = useState(map.name);
  const [copied, setCopied] = useState(false);

  const embedUrl = useMemo(() => buildEmbedUrl(map.id), [map.id]);
  const widthAttr = widthMode === 'responsive' ? '100%' : `${Math.max(240, parseInt(customWidthPx, 10) || 800)}`;

  const snippet = useMemo(
    () =>
      buildEmbedIframeSnippet({
        embedUrl,
        title: iframeTitle || map.name,
        width: widthAttr,
        heightPx,
      }),
    [embedUrl, iframeTitle, map.name, widthAttr, heightPx]
  );

  if (!isOpen) return null;

  const websites = map.authorizedWebsites || [];
  const atLimit = websites.length >= maxAuthorizedWebsites;
  const canPublish = websites.length > 0 && !map.adminDisabled;

  const handleAddWebsite = async (e: React.FormEvent) => {
    e.preventDefault();
    setWebsiteError(null);
    if (atLimit) {
      setWebsiteError(
        t('customMaps.websites.limit_reached', {
          limit: maxAuthorizedWebsites,
          defaultValue: `Maximum of ${maxAuthorizedWebsites} authorized websites reached.`,
        })
      );
      return;
    }

    const result = normalizeAuthorizedWebsite(websiteInput);
    if (!result.valid || !result.value) {
      setWebsiteError(t(result.errorKey || 'customMaps.websites.error_invalid', 'Enter a valid domain (e.g. example.com or *.example.com).'));
      return;
    }

    if (websites.includes(result.value)) {
      setWebsiteError(t('customMaps.websites.error_duplicate', 'This website is already authorized.'));
      return;
    }

    setIsSavingWebsites(true);
    try {
      await updateCustomMap(map.id, {
        authorizedWebsites: [...websites, result.value],
      });
      setWebsiteInput('');
    } catch {
      setWebsiteError(t('customMaps.error_save', 'Could not update map settings.'));
    } finally {
      setIsSavingWebsites(false);
    }
  };

  const handleRemoveWebsite = async (domain: string) => {
    const next = websites.filter((w) => w !== domain);
    setIsSavingWebsites(true);
    setWebsiteError(null);
    try {
      await updateCustomMap(map.id, {
        authorizedWebsites: next,
        ...(next.length === 0 && map.status === 'published' ? { status: 'draft' } : {}),
      });
    } catch {
      setWebsiteError(t('customMaps.error_save', 'Could not update map settings.'));
    } finally {
      setIsSavingWebsites(false);
    }
  };

  const handleTogglePause = async () => {
    setIsSavingWebsites(true);
    try {
      await updateCustomMap(map.id, {
        externalAccessPaused: !map.externalAccessPaused,
      });
    } finally {
      setIsSavingWebsites(false);
    }
  };

  const handlePublishNow = async () => {
    if (!canPublish) return;
    setIsSavingWebsites(true);
    try {
      await updateCustomMap(map.id, {
        status: 'published',
        externalAccessPaused: false,
      });
    } finally {
      setIsSavingWebsites(false);
    }
  };

  const handleCopySnippet = async () => {
    const ok = await copyTextToClipboard(snippet);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[105] bg-stone-950/60 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="embed-dialog-title"
    >
      <div className="w-full max-w-2xl max-h-[90dvh] bg-white rounded-3xl shadow-2xl border border-stone-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-stone-100 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-teal-50 text-[#0d9488] flex items-center justify-center shrink-0">
              <Code2 className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id="embed-dialog-title" className="text-base font-black text-stone-900 truncate">
                {t('customMaps.embed.dialog_title', 'Embed this map')}
              </h2>
              <p className="text-xs text-stone-500 truncate">{map.name}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t('cluster.close', 'Close')}
            className="p-2 rounded-xl text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Disclosure & Status */}
          <div className="p-3.5 rounded-2xl bg-teal-50/70 border border-teal-100 flex items-start gap-2.5 text-xs text-stone-700">
            <Info className="w-4 h-4 text-[#0d9488] shrink-0 mt-0.5" aria-hidden="true" />
            <p>
              {t(
                'customMaps.embed.public_disclosure',
                'Published custom maps and eligible public notes are accessible without login to visitors on your authorized websites.'
              )}
            </p>
          </div>

          {map.status !== 'published' && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900">
              <p className="font-medium">
                {websites.length === 0
                  ? t(
                      'customMaps.embed.draft_add_website_hint',
                      'Add at least one authorized website, then publish this map so visitors can view it.'
                    )
                  : t(
                      'customMaps.embed.draft_publish_hint',
                      'This map is still a draft. Publish it so authorized websites can load it.'
                    )}
              </p>
              {canPublish && (
                <button
                  type="button"
                  disabled={isSavingWebsites}
                  onClick={handlePublishNow}
                  className="px-3.5 py-2 rounded-xl bg-[#0d9488] hover:bg-[#0b7e74] text-white font-bold shrink-0 cursor-pointer"
                >
                  {t('customMaps.actions.publish', 'Publish map')}
                </button>
              )}
            </div>
          )}

          {/* Authorized Websites */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-stone-700">
                {t('customMaps.websites.title', 'Authorized websites')}
              </h3>
              <span className="text-[11px] font-mono tabular-nums text-stone-500">
                {websites.length}/{maxAuthorizedWebsites}
              </span>
            </div>

            <form onSubmit={handleAddWebsite} className="flex gap-2">
              <div className="relative flex-1">
                <Globe className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  type="text"
                  value={websiteInput}
                  onChange={(e) => setWebsiteInput(e.target.value)}
                  disabled={atLimit || isSavingWebsites}
                  placeholder={t('customMaps.websites.placeholder', 'example.com or *.example.com')}
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs text-stone-900 outline-none focus:ring-2 focus:ring-[#0d9488]/30 focus:border-[#0d9488]"
                />
              </div>
              <button
                type="submit"
                disabled={atLimit || isSavingWebsites || !websiteInput.trim()}
                className="px-3.5 py-2 rounded-xl bg-[#081e2b] hover:bg-[#0e2a38] disabled:opacity-40 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#00a88f]" />
                {t('customMaps.websites.add', 'Add')}
              </button>
            </form>

            {websiteError && (
              <p className="text-xs font-semibold text-red-600" role="alert">
                {websiteError}
              </p>
            )}

            {websites.length === 0 ? (
              <p className="text-xs text-stone-500 bg-stone-50 border border-dashed border-stone-200 rounded-xl p-3">
                {t('customMaps.websites.empty', 'No websites authorized yet. Add the domain where you will paste the embed code.')}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {websites.map((domain) => (
                  <li
                    key={domain}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-stone-50 border border-stone-200 text-xs"
                  >
                    <span className="font-mono text-stone-800 truncate">{domain}</span>
                    <button
                      type="button"
                      disabled={isSavingWebsites}
                      onClick={() => handleRemoveWebsite(domain)}
                      aria-label={t('customMaps.websites.remove', 'Remove website')}
                      className="p-1 text-stone-400 hover:text-red-600 rounded-lg transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {map.status === 'published' && (
              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs text-stone-600">
                  {map.externalAccessPaused
                    ? t('customMaps.embed.paused_label', 'External embedding is paused.')
                    : t('customMaps.embed.active_label', 'External embedding is active on authorized websites.')}
                </span>
                <button
                  type="button"
                  disabled={isSavingWebsites}
                  onClick={handleTogglePause}
                  className="px-3 py-1.5 rounded-xl border border-stone-200 hover:bg-stone-50 text-xs font-bold text-stone-700 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  {map.externalAccessPaused ? (
                    <>
                      <PlayCircle className="w-3.5 h-3.5 text-[#0d9488]" />
                      {t('customMaps.embed.resume', 'Resume embedding')}
                    </>
                  ) : (
                    <>
                      <PauseCircle className="w-3.5 h-3.5 text-amber-600" />
                      {t('customMaps.embed.pause', 'Pause embedding')}
                    </>
                  )}
                </button>
              </div>
            )}
          </section>

          {/* Embed Parameters & Code */}
          <section className="space-y-3 pt-2 border-t border-stone-100">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-stone-700">
              {t('customMaps.embed.snippet_heading', 'HTML embed code')}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-stone-600 mb-1">
                  {t('customMaps.embed.width_label', 'Width')}
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={widthMode}
                    onChange={(e) => setWidthMode(e.target.value as 'responsive' | 'custom')}
                    className="flex-1 px-2.5 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs font-medium text-stone-800"
                  >
                    <option value="responsive">{t('customMaps.embed.width_responsive', '100% (Responsive)')}</option>
                    <option value="custom">{t('customMaps.embed.width_fixed', 'Fixed (px)')}</option>
                  </select>
                  {widthMode === 'custom' && (
                    <input
                      type="number"
                      min={240}
                      max={2400}
                      value={customWidthPx}
                      onChange={(e) => setCustomWidthPx(e.target.value)}
                      className="w-20 px-2 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs font-mono"
                    />
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-stone-600 mb-1">
                  {t('customMaps.embed.height_label', 'Height (px)')}
                </label>
                <input
                  type="number"
                  min={200}
                  max={2000}
                  value={heightPx}
                  onChange={(e) => setHeightPx(Math.max(200, Math.min(2000, Number(e.target.value) || 450)))}
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs font-mono text-stone-800"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-stone-600 mb-1">
                  {t('customMaps.embed.title_label', 'Accessible frame title')}
                </label>
                <input
                  type="text"
                  value={iframeTitle}
                  onChange={(e) => setIframeTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs text-stone-800"
                />
              </div>
            </div>

            <div className="relative bg-stone-900 text-stone-100 rounded-2xl p-4 font-mono text-[11px] leading-relaxed overflow-x-auto">
              <pre className="whitespace-pre-wrap break-all pr-24">{snippet}</pre>
              <button
                type="button"
                onClick={handleCopySnippet}
                data-testid="copy-embed-snippet-button"
                className="absolute top-3 right-3 px-3 py-1.5 rounded-xl bg-[#0d9488] hover:bg-[#0b7e74] text-white font-sans text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? t('shareFilters.copied', 'Copied') : t('customMaps.embed.copy_code', 'Copy embed code')}
              </button>
            </div>
          </section>

          {/* Simple Platform Instructions */}
          <section className="space-y-2 pt-2 border-t border-stone-100 text-xs text-stone-600">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-stone-700">
              {t('customMaps.embed.instructions_title', 'Quick setup instructions')}
            </h3>
            <ul className="space-y-1.5 list-disc pl-5">
              <li>
                <strong className="text-stone-800">{t('customMaps.embed.inst_html_title', 'HTML / Website builder:')}</strong>{' '}
                {t('customMaps.embed.inst_html_desc', 'Paste the <iframe> code above into your page HTML where the map should appear.')}
              </li>
              <li>
                <strong className="text-stone-800">WordPress:</strong>{' '}
                {t('customMaps.embed.inst_wp_desc', 'Add a "Custom HTML" block in your page editor and paste the snippet.')}
              </li>
              <li>
                <strong className="text-stone-800">Wix / Squarespace / Webflow:</strong>{' '}
                {t('customMaps.embed.inst_cms_desc', 'Insert an "Embed HTML" or "Code" block and paste the snippet.')}
              </li>
            </ul>
          </section>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-stone-100 bg-stone-50 flex items-center justify-between gap-3">
          {onOpenPreview ? (
            <button
              type="button"
              onClick={onOpenPreview}
              className="px-4 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-100 text-xs font-bold text-stone-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#0d9488]" />
              {t('customMaps.actions.preview', 'Preview')}
            </button>
          ) : (
            <div />
          )}

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-[#081e2b] hover:bg-[#0e2a38] text-white text-xs font-bold cursor-pointer"
          >
            {t('tour.done', 'Done')}
          </button>
        </div>
      </div>
    </div>
  );
};
