import React, { useMemo, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Code2,
  Compass,
  Copy,
  Eye,
  Folder,
  Globe,
  Layers,
  MapPin,
  Moon,
  Pencil,
  Plus,
  Save,
  Sun,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  ContentFormat,
  CustomMap,
  CustomMapLimits,
  Note,
  NotePrivacy,
} from '../types';
import {
  buildEmbedIframeSnippet,
  CUSTOM_MAP_ACCENT_COLORS,
  getEffectiveNotePrivacy,
  isNotePublishedToPublic,
  normalizeAuthorizedWebsite,
} from '../lib/customMaps';
import { buildEmbedUrl } from '../lib/viewRouting';
import { resolveMapId } from '../lib/mapConfig';
import { resolveDefaultNoteLanguage } from '../lib/language';
import { copyTextToClipboard } from '../lib/clipboard';
import { isNoteExpired, timestampToCalendarDate } from '../lib/expiration';
import { normalizeGroupName } from '../lib/groups';
import { getNoteLanguageTag } from '../lib/noteTranslation';
import { getPlainTextExcerpt } from '../lib/richText';
import {
  assignExistingNoteToMap,
  deleteNoteAndPublishedCopies,
  removeNoteFromCustomMap,
  updateCustomMap,
} from '../services/customMapsService';
import { EmbedMapView } from './EmbedMapView';
import { EmbedMapDialog } from './EmbedMapDialog';
import { NoteCreator } from './NoteCreator';
import { NoteTranslation } from './NoteTranslation';
import { DeleteConfirmModal } from './DeleteConfirmModal';
import { useSpatialNotesOptional } from '../context/SpatialNotesContext';

interface CustomMapEditorProps {
  map: CustomMap;
  allOwnerMaps: CustomMap[];
  ownerNotes: Note[];
  publicNotes: Note[];
  availableGroups: string[];
  limits: CustomMapLimits;
  isMapUnavailable?: boolean;
  onBack: () => void;
}

const metaEnv = (import.meta as unknown as { env?: Record<string, string> })?.env;
const MAP_ID = resolveMapId(
  process.env.GOOGLE_MAPS_MAP_ID ||
    metaEnv?.VITE_GOOGLE_MAPS_MAP_ID ||
    metaEnv?.VITE_GOOGLE_MAPS_PLATFORM_MAP_ID ||
    metaEnv?.GOOGLE_MAPS_MAP_ID
);

export const CustomMapEditor: React.FC<CustomMapEditorProps> = ({
  map,
  allOwnerMaps,
  ownerNotes,
  publicNotes,
  availableGroups,
  limits,
  isMapUnavailable = false,
  onBack,
}) => {
  const { t } = useTranslation();
  const spatial = useSpatialNotesOptional();
  const [mobileTab, setMobileTab] = useState<'settings' | 'preview'>('settings');
  const [isFullscreenPreview, setIsFullscreenPreview] = useState(false);
  const [isEmbedDialogOpen, setIsEmbedDialogOpen] = useState(false);

  // Editable draft config initialized from map (component is keyed by map.id by parent)
  const [name, setName] = useState(map.name);
  const [description, setDescription] = useState(map.description || '');
  const [initialCenter, setInitialCenter] = useState(map.initialCenter);
  const [initialZoom, setInitialZoom] = useState(map.initialZoom);
  const [autoFitBounds, setAutoFitBounds] = useState(map.autoFitBounds);
  const [theme, setTheme] = useState<'light' | 'dark'>(map.appearance?.theme || 'light');
  const [accentColor, setAccentColor] = useState(map.appearance?.accentColor || '#0d9488');
  const [capabilities, setCapabilities] = useState(map.capabilities);
  const [includeCustomNotes, setIncludeCustomNotes] = useState(map.includeCustomNotes);
  const [includePublicNotes, setIncludePublicNotes] = useState(map.includePublicNotes);
  const [publicRadiusKm, setPublicRadiusKm] = useState<string>(() =>
    map.publicFilter?.radiusMeters ? String(Math.round(map.publicFilter.radiusMeters / 1000)) : '25'
  );
  const [publicGroupsText, setPublicGroupsText] = useState<string>(() =>
    (map.publicFilter?.groups || []).join(', ')
  );
  const [embedHeightPx, setEmbedHeightPx] = useState(450);
  const [quickWebsiteInput, setQuickWebsiteInput] = useState('');
  const [quickWebsiteError, setQuickWebsiteError] = useState<string | null>(null);

  const [previewViewport, setPreviewViewport] = useState<{
    lat: number;
    lng: number;
    zoom: number;
  } | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [snippetCopied, setSnippetCopied] = useState(false);

  // Note modal state (create or edit inside custom map)
  const [noteModalState, setNoteModalState] = useState<{
    open: boolean;
    editingNote: Note | null;
  }>({ open: false, editingNote: null });
  const [noteLoc, setNoteLoc] = useState<{ lat: number; lng: number }>(map.initialCenter);
  const [noteColor, setNoteColor] = useState('#0d9488');
  const [noteEmoji, setNoteEmoji] = useState('📝');
  const [noteContent, setNoteContent] = useState('');
  const [noteFormat, setNoteFormat] = useState<ContentFormat>('markdown');
  const [noteLanguage, setNoteLanguage] = useState(() => resolveDefaultNoteLanguage());
  const [notePrivacy, setNotePrivacy] = useState<NotePrivacy>('public');
  const [noteHasExp, setNoteHasExp] = useState(false);
  const [noteExpDate, setNoteExpDate] = useState('');
  const [noteGroup, setNoteGroup] = useState('');
  const [notePublishPublic, setNotePublishPublic] = useState(false);
  const [noteCustomMapIds, setNoteCustomMapIds] = useState<string[]>([map.id]);

  const [isExistingPickerOpen, setIsExistingPickerOpen] = useState(false);
  const [existingSearch, setExistingSearch] = useState('');
  const [noteActionBusyId, setNoteActionBusyId] = useState<string | null>(null);
  const [permanentDeleteNote, setPermanentDeleteNote] = useState<Note | null>(null);
  const [isDeletingNote, setIsDeletingNote] = useState(false);

  const mapNotes = useMemo(
    () =>
      ownerNotes.filter(
        (n) => Array.isArray(n.customMapIds) && n.customMapIds.includes(map.id)
      ),
    [ownerNotes, map.id]
  );

  const eligibleExistingNotes = useMemo(() => {
    const q = existingSearch.trim().toLowerCase();
    return ownerNotes.filter((n) => {
      if (Array.isArray(n.customMapIds) && n.customMapIds.includes(map.id)) {
        return false;
      }
      if (!q) return true;
      const plain = getPlainTextExcerpt(n.content || '', n.contentFormat, 200).toLowerCase();
      const grp = (normalizeGroupName(n.group) || '').toLowerCase();
      return plain.includes(q) || grp.includes(q);
    });
  }, [ownerNotes, map.id, existingSearch]);

  const parsedPublicFilter = useMemo(() => {
    const km = Number(publicRadiusKm);
    const radiusMeters = Number.isFinite(km) && km > 0 ? Math.round(km * 1000) : null;
    const groups = publicGroupsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      center: initialCenter,
      radiusMeters,
      groups,
    };
  }, [publicRadiusKm, publicGroupsText, initialCenter]);

  const livePreviewMap: CustomMap = useMemo(
    () => ({
      ...map,
      name: name.trim() || map.name,
      description: description.trim() || undefined,
      initialCenter,
      initialZoom,
      autoFitBounds,
      appearance: { theme, accentColor },
      capabilities,
      includeCustomNotes,
      includePublicNotes,
      publicFilter: parsedPublicFilter,
    }),
    [
      map,
      name,
      description,
      initialCenter,
      initialZoom,
      autoFitBounds,
      theme,
      accentColor,
      capabilities,
      includeCustomNotes,
      includePublicNotes,
      parsedPublicFilter,
    ]
  );

  const embedSnippet = useMemo(
    () =>
      buildEmbedIframeSnippet({
        embedUrl: buildEmbedUrl(map.id),
        title: name.trim() || map.name,
        width: '100%',
        heightPx: embedHeightPx,
      }),
    [map.id, map.name, name, embedHeightPx]
  );

  const persistMapSettings = async (extra?: Partial<Parameters<typeof updateCustomMap>[1]>) => {
    setSaveError(null);
    setSaveMessage(null);
    if (!name.trim()) {
      setSaveError(t('customMaps.error_name_required', 'Map name is required.'));
      return false;
    }

    setIsSaving(true);
    try {
      await updateCustomMap(map.id, {
        name: name.trim(),
        description,
        initialCenter,
        initialZoom,
        autoFitBounds,
        appearance: { theme, accentColor },
        capabilities,
        includeCustomNotes,
        includePublicNotes,
        publicFilter: parsedPublicFilter,
        ...extra,
      });
      setSaveMessage(t('customMaps.saved_notice', 'Saved'));
      window.setTimeout(() => setSaveMessage(null), 2000);
      return true;
    } catch {
      setSaveError(t('customMaps.error_save', 'Could not update map settings.'));
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handleTogglePublish = async () => {
    if (map.adminDisabled) return;
    const isCurrentlyPublished = map.status === 'published';
    if (!isCurrentlyPublished && (map.authorizedWebsites || []).length === 0) {
      setSaveError(
        t(
          'customMaps.embed.draft_add_website_hint',
          'Add at least one authorized website before publishing.'
        )
      );
      setIsEmbedDialogOpen(true);
      return;
    }

    await persistMapSettings({
      status: isCurrentlyPublished ? 'draft' : 'published',
      externalAccessPaused: false,
    });
  };

  const handleQuickAddWebsite = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuickWebsiteError(null);
    const websites = map.authorizedWebsites || [];
    if (websites.length >= limits.maxAuthorizedWebsitesPerMap) {
      setQuickWebsiteError(
        t('customMaps.websites.limit_reached', {
          limit: limits.maxAuthorizedWebsitesPerMap,
          defaultValue: `Maximum of ${limits.maxAuthorizedWebsitesPerMap} authorized websites reached.`,
        })
      );
      return;
    }
    const normalized = normalizeAuthorizedWebsite(quickWebsiteInput);
    if (!normalized.valid || !normalized.value) {
      setQuickWebsiteError(
        t(normalized.errorKey || 'customMaps.websites.error_invalid', 'Enter a valid domain.')
      );
      return;
    }
    if (websites.includes(normalized.value)) {
      setQuickWebsiteError(t('customMaps.websites.error_duplicate', 'This website is already authorized.'));
      return;
    }
    setIsSaving(true);
    try {
      await updateCustomMap(map.id, {
        authorizedWebsites: [...websites, normalized.value],
      });
      setQuickWebsiteInput('');
    } catch {
      setQuickWebsiteError(t('customMaps.error_save', 'Could not update map settings.'));
    } finally {
      setIsSaving(false);
    }
  };

  const openCreateNoteModal = () => {
    if (mapNotes.length >= limits.maxNotesPerMap) {
      setSaveError(
        t('customMaps.notes.limit_reached', {
          limit: limits.maxNotesPerMap,
          defaultValue: `This map has reached its limit of ${limits.maxNotesPerMap} notes.`,
        })
      );
      return;
    }
    setNoteLoc(previewViewport ? { lat: previewViewport.lat, lng: previewViewport.lng } : initialCenter);
    setNoteColor(accentColor);
    setNoteEmoji('📍');
    setNoteContent('');
    setNoteFormat('markdown');
    setNoteLanguage(resolveDefaultNoteLanguage());
    setNotePrivacy('public');
    setNoteHasExp(false);
    setNoteExpDate('');
    setNoteGroup('');
    setNotePublishPublic(false);
    setNoteCustomMapIds([map.id]);
    setNoteModalState({ open: true, editingNote: null });
  };

  const openEditNoteModal = (target: Note) => {
    setNoteLoc(target.location);
    setNoteColor(target.color || '#0d9488');
    setNoteEmoji(target.emoji || '📍');
    setNoteContent(target.content || '');
    setNoteFormat(target.contentFormat || 'plain');
    setNoteLanguage(target.language || resolveDefaultNoteLanguage());
    setNotePrivacy(getEffectiveNotePrivacy(target));
    const hasExp = target.expiresAt !== null && target.expiresAt !== undefined;
    setNoteHasExp(hasExp);
    setNoteExpDate(hasExp ? timestampToCalendarDate(target.expiresAt) : '');
    setNoteGroup(normalizeGroupName(target.group) || '');
    setNotePublishPublic(isNotePublishedToPublic(target));
    setNoteCustomMapIds(
      Array.isArray(target.customMapIds) && target.customMapIds.length > 0
        ? target.customMapIds
        : [map.id]
    );
    setNoteModalState({ open: true, editingNote: target });
  };

  const handleAssignExisting = async (note: Note) => {
    if (mapNotes.length >= limits.maxNotesPerMap) return;
    setNoteActionBusyId(note.id);
    try {
      await assignExistingNoteToMap(note, map.id, ownerNotes);
    } finally {
      setNoteActionBusyId(null);
    }
  };

  const handleDetachNote = async (note: Note) => {
    setNoteActionBusyId(note.id);
    try {
      await removeNoteFromCustomMap(note, map.id, ownerNotes);
    } finally {
      setNoteActionBusyId(null);
    }
  };

  const handleConfirmPermanentDelete = async () => {
    if (!permanentDeleteNote) return;
    setIsDeletingNote(true);
    try {
      await deleteNoteAndPublishedCopies(permanentDeleteNote, ownerNotes);
      setPermanentDeleteNote(null);
    } finally {
      setIsDeletingNote(false);
    }
  };

  const handleCopySnippet = async () => {
    const ok = await copyTextToClipboard(embedSnippet);
    if (ok) {
      setSnippetCopied(true);
      window.setTimeout(() => setSnippetCopied(false), 2000);
    }
  };

  const statusBadge = map.adminDisabled
    ? {
        label: t('customMaps.status.admin_disabled', 'Disabled by admin'),
        cls: 'bg-red-100 text-red-800 border-red-200',
      }
    : map.status === 'published' && map.externalAccessPaused
      ? {
          label: t('customMaps.status.paused', 'Paused'),
          cls: 'bg-amber-100 text-amber-800 border-amber-200',
        }
      : map.status === 'published'
        ? {
            label: t('customMaps.status.published', 'Published'),
            cls: 'bg-emerald-100 text-emerald-800 border-emerald-200',
          }
        : {
            label: t('customMaps.status.draft', 'Draft'),
            cls: 'bg-stone-100 text-stone-700 border-stone-200',
          };

  return (
    <div className="w-full h-full flex flex-col bg-stone-50 overflow-hidden">
      {/* Top Editor Header */}
      <header className="bg-white border-b border-stone-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0 z-20">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="px-3 py-1.5 rounded-xl border border-stone-200 hover:bg-stone-50 text-xs font-bold text-stone-700 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('nav.my_maps', 'My Maps')}</span>
          </button>
          <div className="min-w-0 flex items-center gap-2.5">
            <h1 className="text-base sm:text-lg font-black text-stone-900 truncate">
              {name.trim() || map.name}
            </h1>
            <span className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-bold shrink-0 ${statusBadge.cls}`}>
              {statusBadge.label}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {saveMessage && (
            <span className="text-xs font-bold text-emerald-700 inline-flex items-center gap-1">
              <Check className="w-3.5 h-3.5" />
              {saveMessage}
            </span>
          )}

          <button
            type="button"
            disabled={isSaving}
            onClick={() => void persistMapSettings()}
            className="px-3.5 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-xs font-bold text-stone-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5 text-[#0d9488]" />
            {t('customMaps.actions.save', 'Save')}
          </button>

          <button
            type="button"
            onClick={() => setIsFullscreenPreview(true)}
            className="px-3.5 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-xs font-bold text-stone-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5 text-stone-600" />
            {t('customMaps.actions.preview', 'Preview')}
          </button>

          <button
            type="button"
            onClick={() => setIsEmbedDialogOpen(true)}
            className="px-3.5 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-xs font-bold text-stone-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Code2 className="w-3.5 h-3.5 text-[#0d9488]" />
            {t('customMaps.actions.embed', 'Embed')}
          </button>

          <button
            type="button"
            disabled={isSaving || Boolean(map.adminDisabled)}
            onClick={handleTogglePublish}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 ${
              map.status === 'published'
                ? 'bg-stone-800 hover:bg-stone-900 text-white'
                : 'bg-[#0d9488] hover:bg-[#0b7e74] text-white'
            }`}
          >
            {map.status === 'published'
              ? t('customMaps.actions.unpublish', 'Unpublish')
              : t('customMaps.actions.publish', 'Publish')}
          </button>
        </div>
      </header>

      {map.adminDisabled && (
        <div className="px-4 sm:px-6 py-2.5 bg-red-50 border-b border-red-200 text-xs text-red-900 flex items-center gap-2 shrink-0">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          <span>
            {t('customMaps.admin_disabled_banner', 'This map was disabled by an administrator and cannot be published.')}
            {map.adminDisableReason ? ` (${map.adminDisableReason})` : ''}
          </span>
        </div>
      )}

      {saveError && (
        <div className="px-4 sm:px-6 py-2 bg-red-50 border-b border-red-200 text-xs font-semibold text-red-700 flex items-center justify-between gap-2 shrink-0">
          <span>{saveError}</span>
          <button type="button" onClick={() => setSaveError(null)} className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Mobile Tab Bar */}
      <div className="lg:hidden bg-white border-b border-stone-200 px-4 py-2 flex gap-2 shrink-0">
        <button
          type="button"
          onClick={() => setMobileTab('settings')}
          className={`flex-1 py-2 rounded-xl text-xs font-bold transition-colors ${
            mobileTab === 'settings' ? 'bg-[#081e2b] text-white' : 'bg-stone-100 text-stone-600'
          }`}
        >
          {t('customMaps.editor.tab_settings', 'Settings & Notes')}
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('preview')}
          className={`flex-1 py-2 rounded-xl text-xs font-bold transition-colors ${
            mobileTab === 'preview' ? 'bg-[#081e2b] text-white' : 'bg-stone-100 text-stone-600'
          }`}
        >
          {t('customMaps.editor.tab_preview', 'Preview & Code')}
        </button>
      </div>

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[400px_1fr] overflow-hidden">
        {/* Left Panel: Configuration & Note Management */}
        <aside
          className={`bg-white border-r border-stone-200 overflow-y-auto p-5 space-y-6 ${
            mobileTab === 'settings' ? 'block' : 'hidden lg:block'
          }`}
        >
          {/* General */}
          <section className="space-y-3">
            <h2 className="text-xs font-extrabold uppercase tracking-wide text-stone-500">
              {t('customMaps.editor.general_heading', 'General')}
            </h2>
            <div>
              <label htmlFor="custom-map-name" className="block text-xs font-bold text-stone-700 mb-1">
                {t('customMaps.fields.name', 'Map name')}
              </label>
              <input
                id="custom-map-name"
                type="text"
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs font-medium text-stone-900 outline-none focus:ring-2 focus:ring-[#0d9488]/30 focus:border-[#0d9488]"
              />
            </div>

            <div>
              <label htmlFor="custom-map-desc" className="block text-xs font-bold text-stone-700 mb-1">
                {t('customMaps.fields.description', 'Description (optional)')}
              </label>
              <textarea
                id="custom-map-desc"
                rows={2}
                maxLength={500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('customMaps.fields.description_placeholder', 'Describe what visitors will find on this map...')}
                className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs text-stone-900 outline-none focus:ring-2 focus:ring-[#0d9488]/30 focus:border-[#0d9488] resize-none"
              />
            </div>
          </section>

          {/* Geographic Configuration */}
          <section className="space-y-3 pt-4 border-t border-stone-100">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wide text-stone-500">
                {t('customMaps.editor.geo_heading', 'Initial viewport')}
              </h2>
              {previewViewport && (
                <button
                  type="button"
                  onClick={() => {
                    setInitialCenter({ lat: previewViewport.lat, lng: previewViewport.lng });
                    setInitialZoom(previewViewport.zoom);
                  }}
                  className="text-[11px] font-bold text-[#0d9488] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Compass className="w-3 h-3" />
                  {t('customMaps.fields.use_preview_viewport', 'Use current preview')}
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] font-bold text-stone-500 mb-1">
                  {t('customMaps.fields.coordinates_lat', 'Lat')}
                </label>
                <input
                  type="number"
                  step="0.0001"
                  value={initialCenter.lat}
                  onChange={(e) =>
                    setInitialCenter((prev) => ({ ...prev, lat: Number(e.target.value) || 0 }))
                  }
                  className="w-full px-2 py-1.5 rounded-lg border border-stone-200 bg-stone-50 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-stone-500 mb-1">
                  {t('customMaps.fields.coordinates_lng', 'Lng')}
                </label>
                <input
                  type="number"
                  step="0.0001"
                  value={initialCenter.lng}
                  onChange={(e) =>
                    setInitialCenter((prev) => ({ ...prev, lng: Number(e.target.value) || 0 }))
                  }
                  className="w-full px-2 py-1.5 rounded-lg border border-stone-200 bg-stone-50 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-stone-500 mb-1">
                  {t('customMaps.fields.zoom', 'Zoom')}
                </label>
                <input
                  type="number"
                  min={1}
                  max={21}
                  value={initialZoom}
                  onChange={(e) =>
                    setInitialZoom(Math.max(1, Math.min(21, Number(e.target.value) || 12)))
                  }
                  className="w-full px-2 py-1.5 rounded-lg border border-stone-200 bg-stone-50 text-xs font-mono"
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs font-semibold text-stone-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoFitBounds}
                onChange={(e) => setAutoFitBounds(e.target.checked)}
                className="w-4 h-4 accent-[#0d9488] rounded cursor-pointer"
              />
              <span>{t('customMaps.fields.auto_fit', 'Automatically fit viewport to published notes')}</span>
            </label>
          </section>

          {/* Appearance */}
          <section className="space-y-3 pt-4 border-t border-stone-100">
            <h2 className="text-xs font-extrabold uppercase tracking-wide text-stone-500">
              {t('customMaps.editor.appearance_heading', 'Appearance')}
            </h2>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTheme('light')}
                className={`py-2 px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                  theme === 'light'
                    ? 'border-[#0d9488] bg-teal-50/70 text-[#0d9488]'
                    : 'border-stone-200 text-stone-600 hover:bg-stone-50'
                }`}
              >
                <Sun className="w-4 h-4" />
                {t('customMaps.appearance.light', 'Light')}
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={`py-2 px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                  theme === 'dark'
                    ? 'border-[#0d9488] bg-[#081e2b] text-white'
                    : 'border-stone-200 text-stone-600 hover:bg-stone-50'
                }`}
              >
                <Moon className="w-4 h-4" />
                {t('customMaps.appearance.dark', 'Dark')}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-stone-700">
                {t('customMaps.appearance.accent', 'Primary accent')}
              </span>
              <div className="flex items-center gap-1.5">
                {CUSTOM_MAP_ACCENT_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={t('customMaps.appearance.accent_aria', {
                      color: hex,
                      defaultValue: `Accent ${hex}`,
                    })}
                    onClick={() => setAccentColor(hex)}
                    className={`w-6 h-6 rounded-full border-2 transition-transform cursor-pointer ${
                      accentColor === hex ? 'border-stone-900 scale-110' : 'border-stone-200'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>
          </section>

          {/* Capabilities */}
          <section className="space-y-2.5 pt-4 border-t border-stone-100">
            <h2 className="text-xs font-extrabold uppercase tracking-wide text-stone-500">
              {t('customMaps.editor.capabilities_heading', 'Map capabilities')}
            </h2>

            {(
              [
                ['search', t('customMaps.capabilities.search', 'Search notes')],
                ['groupFilters', t('customMaps.capabilities.group_filters', 'Group filters')],
                ['notesList', t('customMaps.capabilities.notes_list', 'Notes list')],
                ['geolocation', t('customMaps.capabilities.geolocation', 'Visitor geolocation')],
                ['zoomControls', t('customMaps.capabilities.zoom_controls', 'Zoom & navigation controls')],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2.5 text-xs font-semibold text-stone-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={capabilities[key]}
                  onChange={(e) =>
                    setCapabilities((prev) => ({ ...prev, [key]: e.target.checked }))
                  }
                  className="w-4 h-4 accent-[#0d9488] rounded cursor-pointer"
                />
                <span>{label}</span>
              </label>
            ))}
          </section>

          {/* Content Distribution & Notes */}
          <section className="space-y-3 pt-4 border-t border-stone-100">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wide text-stone-500">
                {t('customMaps.editor.content_heading', 'Content & notes')}
              </h2>
              <span className="text-[11px] font-mono tabular-nums text-stone-500">
                {mapNotes.length}/{limits.maxNotesPerMap}
              </span>
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2.5 text-xs font-semibold text-stone-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeCustomNotes}
                  onChange={(e) => setIncludeCustomNotes(e.target.checked)}
                  className="w-4 h-4 accent-[#0d9488] rounded cursor-pointer"
                />
                <span>{t('customMaps.content.include_custom', 'Include my custom notes')}</span>
              </label>

              <label className="flex items-center gap-2.5 text-xs font-semibold text-stone-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includePublicNotes}
                  onChange={(e) => setIncludePublicNotes(e.target.checked)}
                  className="w-4 h-4 accent-[#0d9488] rounded cursor-pointer"
                />
                <span>{t('customMaps.content.include_public', 'Include public Spotheon notes')}</span>
              </label>
            </div>

            {includePublicNotes && (
              <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 space-y-2">
                <div>
                  <label className="block text-[11px] font-bold text-stone-600 mb-1">
                    {t('customMaps.content.public_radius', 'Radius around initial center (km, blank = all)')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20000}
                    value={publicRadiusKm}
                    onChange={(e) => setPublicRadiusKm(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-stone-600 mb-1">
                    {t('customMaps.content.public_groups', 'Only include groups (comma-separated, optional)')}
                  </label>
                  <input
                    type="text"
                    value={publicGroupsText}
                    onChange={(e) => setPublicGroupsText(e.target.value)}
                    placeholder="food, jobs, events"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs"
                  />
                </div>
              </div>
            )}

            <p className="text-[11px] text-stone-500 leading-relaxed">
              {t(
                'customMaps.content.exclusivity_note',
                'Notes created here default to embed-exclusive unless you also select Public Spotheon map.'
              )}
            </p>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={mapNotes.length >= limits.maxNotesPerMap}
                onClick={openCreateNoteModal}
                data-testid="custom-map-create-note-button"
                className="flex-1 px-3 py-2 rounded-xl bg-[#081e2b] hover:bg-[#0e2a38] disabled:opacity-40 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#00a88f]" />
                {t('customMaps.notes.create', 'Create note')}
              </button>

              <button
                type="button"
                disabled={mapNotes.length >= limits.maxNotesPerMap}
                onClick={() => setIsExistingPickerOpen(true)}
                data-testid="custom-map-add-existing-button"
                className="flex-1 px-3 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 disabled:opacity-40 text-stone-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5 text-[#0d9488]" />
                {t('customMaps.notes.add_existing', 'Add existing')}
              </button>
            </div>

            {/* Notes attached to this map */}
            <div className="space-y-2 pt-1">
              {mapNotes.length === 0 ? (
                <p className="text-xs text-stone-500 bg-stone-50 border border-dashed border-stone-200 rounded-xl p-3 text-center">
                  {t('customMaps.notes.empty', 'No custom notes attached to this map yet.')}
                </p>
              ) : (
                mapNotes.map((note) => {
                  const effPrivacy = getEffectiveNotePrivacy(note);
                  const expired = isNoteExpired(note);
                  const isBusy = noteActionBusyId === note.id;
                  const grp = normalizeGroupName(note.group);
                  const excerpt = getPlainTextExcerpt(note.content || '', note.contentFormat, 90);
                  return (
                    <div
                      key={note.id}
                      className="p-3 rounded-xl border border-stone-200 bg-stone-50/70 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          <span
                            className="w-7 h-7 rounded-lg flex items-center justify-center text-sm shrink-0"
                            style={{ backgroundColor: note.color || '#0d9488' }}
                          >
                            {note.emoji || '📍'}
                          </span>
                          <div className="min-w-0">
                            <p
                              className="text-xs font-semibold text-stone-900 line-clamp-2"
                              lang={excerpt ? getNoteLanguageTag(note.language) : undefined}
                              dir="auto"
                            >
                              {excerpt || t('cluster.empty_note', 'Untitled note')}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px]">
                              <span className="px-1.5 py-0.5 rounded bg-white border border-stone-200 font-bold text-stone-600 uppercase">
                                {t(`filters.privacy_${effPrivacy}`, effPrivacy)}
                              </span>
                              {!isNotePublishedToPublic(note) && (
                                <span className="px-1.5 py-0.5 rounded bg-teal-50 border border-teal-200 font-bold text-[#0d9488]">
                                  {t('creator.embed_exclusive_badge', 'Embed-exclusive')}
                                </span>
                              )}
                              {expired && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 font-bold text-amber-800">
                                  {t('expiration.expired_badge', 'Expired')}
                                </span>
                              )}
                              {grp && (
                                <span className="inline-flex items-center gap-0.5 text-stone-500">
                                  <Folder className="w-2.5 h-2.5" />
                                  {grp}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>

                      {!noteModalState.open && !isExistingPickerOpen && (
                        <NoteTranslation
                          noteId={note.id}
                          privacy={note.privacy}
                          content={note.content || ''}
                          contentFormat={note.contentFormat}
                          language={note.language}
                        />
                      )}

                      <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-stone-200/70">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openEditNoteModal(note)}
                          className="px-2 py-1 rounded-lg bg-white border border-stone-200 hover:bg-stone-100 text-[11px] font-bold text-stone-700 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          {t('customMaps.notes.edit', 'Edit')}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDetachNote(note)}
                          title={t('customMaps.notes.remove_from_map_hint', 'Remove from this map without deleting the note')}
                          className="px-2 py-1 rounded-lg bg-white border border-stone-200 hover:bg-amber-50 text-[11px] font-bold text-stone-700 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Unlink className="w-3 h-3" />
                          {t('customMaps.notes.remove_from_map', 'Remove')}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setPermanentDeleteNote(note)}
                          title={t('customMaps.notes.delete_permanently', 'Delete permanently')}
                          className="px-2 py-1 rounded-lg bg-red-50 border border-red-200 hover:bg-red-100 text-[11px] font-bold text-red-700 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          {t('comments.delete', 'Delete')}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Embedding Quick Panel */}
          <section className="space-y-3 pt-4 border-t border-stone-100 pb-6">
            <h2 className="text-xs font-extrabold uppercase tracking-wide text-stone-500">
              {t('customMaps.editor.embedding_heading', 'Embedding')}
            </h2>

            <form onSubmit={handleQuickAddWebsite} className="space-y-2">
              <label className="block text-xs font-bold text-stone-700">
                {t('customMaps.websites.title', 'Authorized websites')} ({(map.authorizedWebsites || []).length}/{limits.maxAuthorizedWebsitesPerMap})
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={quickWebsiteInput}
                  onChange={(e) => setQuickWebsiteInput(e.target.value)}
                  placeholder={t('customMaps.websites.placeholder', 'example.com or *.example.com')}
                  className="flex-1 px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs text-stone-900 outline-none focus:ring-2 focus:ring-[#0d9488]/30"
                />
                <button
                  type="submit"
                  disabled={isSaving || !quickWebsiteInput.trim()}
                  className="px-3 py-2 rounded-xl bg-stone-900 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                >
                  {t('customMaps.websites.add', 'Add')}
                </button>
              </div>
              {quickWebsiteError && (
                <p className="text-xs font-semibold text-red-600">{quickWebsiteError}</p>
              )}
              {(map.authorizedWebsites || []).length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {(map.authorizedWebsites || []).map((domain) => (
                    <span
                      key={domain}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-stone-100 border border-stone-200 text-[11px] font-mono text-stone-700"
                    >
                      <Globe className="w-3 h-3 text-[#0d9488]" />
                      {domain}
                    </span>
                  ))}
                </div>
              )}
            </form>

            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1">
                {t('customMaps.embed.height_label', 'Height (px)')}
              </label>
              <input
                type="number"
                min={200}
                max={2000}
                value={embedHeightPx}
                onChange={(e) => setEmbedHeightPx(Math.max(200, Math.min(2000, Number(e.target.value) || 450)))}
                className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs font-mono"
              />
            </div>

            <button
              type="button"
              onClick={() => setIsEmbedDialogOpen(true)}
              className="w-full py-2.5 rounded-xl bg-[#0d9488] hover:bg-[#0b7e74] text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Code2 className="w-4 h-4" />
              {t('customMaps.actions.manage_embed', 'Manage websites & embed code')}
            </button>
          </section>
        </aside>

        {/* Right Panel: Live Preview & HTML Snippet */}
        <main
          className={`flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 ${
            mobileTab === 'preview' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="bg-white rounded-3xl border border-stone-200 shadow-sm p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-stone-800">
                <MapPin className="w-4 h-4 text-[#0d9488]" />
                <span>{t('customMaps.editor.map_preview', 'Map preview')}</span>
              </div>
              <span className="text-[11px] text-stone-500">
                {t('customMaps.editor.preview_hint', 'Pan or zoom preview, then click "Use current preview" to set initial view.')}
              </span>
            </div>

            <div className="w-full h-[380px] sm:h-[440px] rounded-2xl overflow-hidden border border-stone-200">
              <EmbedMapView
                previewMap={livePreviewMap}
                previewNotes={mapNotes}
                publicNotes={spatial?.enabled ? undefined : publicNotes}
                isOwnerPreview
                isMapUnavailable={isMapUnavailable}
                onViewportChange={setPreviewViewport}
                compact
              />
            </div>
          </div>

          <div className="bg-white rounded-3xl border border-stone-200 shadow-sm p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-extrabold text-stone-800">
                <Code2 className="w-4 h-4 text-[#0d9488]" />
                <span>{t('customMaps.embed.snippet_heading', 'HTML embed code')}</span>
              </div>
              <button
                type="button"
                onClick={handleCopySnippet}
                className="px-3.5 py-1.5 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-xs font-bold text-stone-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {snippetCopied ? <Check className="w-3.5 h-3.5 text-[#0d9488]" /> : <Copy className="w-3.5 h-3.5" />}
                {snippetCopied ? t('shareFilters.copied', 'Copied') : t('customMaps.embed.copy_code', 'Copy embed code')}
              </button>
            </div>
            <pre className="p-3.5 rounded-2xl bg-stone-50 border border-stone-200 font-mono text-[11px] text-stone-700 whitespace-pre-wrap break-all">
              {embedSnippet}
            </pre>
          </div>
        </main>
      </div>

      {/* Fullscreen Owner Preview Modal */}
      {isFullscreenPreview && (
        <div
          className="fixed inset-0 z-[110] bg-stone-950/75 backdrop-blur-sm flex flex-col p-4 sm:p-8"
          role="dialog"
          aria-modal="true"
          aria-label={t('customMaps.actions.preview', 'Preview')}
        >
          <div className="flex items-center justify-between gap-4 text-white mb-3">
            <div className="min-w-0">
              <h2 className="text-sm font-black truncate">{livePreviewMap.name}</h2>
              <p className="text-[11px] text-stone-300">
                {t('embed.owner_preview_badge', 'Owner preview · Does not use visitor quota')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsFullscreenPreview(false)}
              className="px-4 py-2 rounded-xl bg-white text-stone-900 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <X className="w-4 h-4" />
              {t('common.close', 'Close')}
            </button>
          </div>
          <div className="flex-1 rounded-3xl overflow-hidden border border-white/15 shadow-2xl">
            <EmbedMapView
              previewMap={livePreviewMap}
              previewNotes={mapNotes}
              publicNotes={spatial?.enabled ? undefined : publicNotes}
              isOwnerPreview
              isMapUnavailable={isMapUnavailable}
            />
          </div>
        </div>
      )}

      {/* Embed Websites & Snippet Modal */}
      <EmbedMapDialog
        map={map}
        maxAuthorizedWebsites={limits.maxAuthorizedWebsitesPerMap}
        isOpen={isEmbedDialogOpen}
        onClose={() => setIsEmbedDialogOpen(false)}
        onOpenPreview={() => {
          setIsEmbedDialogOpen(false);
          setIsFullscreenPreview(true);
        }}
      />

      {/* Create / Edit Note inside Custom Map Modal */}
      {noteModalState.open && (
        <div
          className="fixed inset-0 z-[108] bg-stone-950/60 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-3xl h-[100dvh] sm:h-auto sm:max-h-[92dvh] bg-white sm:rounded-3xl shadow-2xl border border-stone-200 flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-stone-100 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h2 className="text-sm font-black text-stone-900">
                  {noteModalState.editingNote ? t('creator.edit_note') : t('creator.new_note')}
                </h2>
                <p className="text-[11px] text-stone-500">
                  {t('customMaps.notes.click_map_hint', 'Click or drag the pin on the map below to set note location.')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNoteModalState({ open: false, editingNote: null })}
                aria-label={t('common.close', 'Close')}
                className="p-2 rounded-xl text-stone-400 hover:text-stone-700 hover:bg-stone-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto">
              {/* Interactive Pin Placement Map */}
              {!isMapUnavailable && (
                <div className="px-5 pt-4">
                  <div className="h-44 rounded-2xl overflow-hidden border border-stone-200 relative">
                    <GoogleMap
                      defaultCenter={noteLoc}
                      defaultZoom={Math.max(initialZoom, 13)}
                      mapId={MAP_ID}
                      clickableIcons={false}
                      disableDefaultUI
                      gestureHandling="greedy"
                      style={{ width: '100%', height: '100%' }}
                      onClick={(e) => {
                        const latLng = e.detail?.latLng;
                        if (latLng) {
                          setNoteLoc({ lat: latLng.lat, lng: latLng.lng });
                        }
                      }}
                    >
                      <AdvancedMarker
                        position={noteLoc}
                        draggable
                        onDragEnd={(e) => {
                          const latLng = e.latLng;
                          if (latLng) {
                            setNoteLoc({ lat: latLng.lat(), lng: latLng.lng() });
                          }
                        }}
                      >
                        <div
                          className="w-8 h-8 rounded-full border-2 border-white shadow-lg flex items-center justify-center text-base"
                          style={{ backgroundColor: noteColor }}
                        >
                          {noteEmoji}
                        </div>
                      </AdvancedMarker>
                    </GoogleMap>
                  </div>
                  <p className="text-[10px] font-mono text-stone-500 mt-1 text-right">
                    {noteLoc.lat.toFixed(5)}, {noteLoc.lng.toFixed(5)}
                  </p>
                </div>
              )}

              <NoteCreator
                draftLocation={noteLoc}
                color={noteColor}
                setColor={setNoteColor}
                emoji={noteEmoji}
                setEmoji={setNoteEmoji}
                editingNote={noteModalState.editingNote}
                content={noteContent}
                setContent={setNoteContent}
                contentFormat={noteFormat}
                setContentFormat={setNoteFormat}
                language={noteLanguage}
                setLanguage={setNoteLanguage}
                privacy={notePrivacy}
                setPrivacy={setNotePrivacy}
                hasExpiration={noteHasExp}
                setHasExpiration={setNoteHasExp}
                expirationDate={noteExpDate}
                setExpirationDate={setNoteExpDate}
                group={noteGroup}
                setGroup={setNoteGroup}
                availableGroups={availableGroups}
                publishToPublic={notePublishPublic}
                setPublishToPublic={setNotePublishPublic}
                selectedCustomMapIds={noteCustomMapIds}
                setSelectedCustomMapIds={setNoteCustomMapIds}
                customMaps={allOwnerMaps}
                defaultExclusiveMapId={map.id}
                maxNotesPerMap={limits.maxNotesPerMap}
                ownerNotes={ownerNotes}
                submitLabel={t('customMaps.notes.save_note', 'Save note')}
                onNoteCreated={() => setNoteModalState({ open: false, editingNote: null })}
                onCancel={() => setNoteModalState({ open: false, editingNote: null })}
              />
            </div>
          </div>
        </div>
      )}

      {/* Existing Note Picker Modal */}
      {isExistingPickerOpen && (
        <div
          className="fixed inset-0 z-[108] bg-stone-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('customMaps.notes.add_existing_title', 'Add existing notes')}
        >
          <div className="w-full max-w-lg max-h-[85dvh] bg-white rounded-3xl shadow-2xl border border-stone-200 flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-stone-100 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-black text-stone-900">
                  {t('customMaps.notes.add_existing_title', 'Include your existing notes')}
                </h2>
                <p className="text-[11px] text-stone-500">
                  {t(
                    'customMaps.notes.reuse_hint',
                    'Reuse notes across maps without duplicating them.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsExistingPickerOpen(false)}
                aria-label={t('common.close', 'Close')}
                className="p-1.5 rounded-xl text-stone-400 hover:text-stone-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 border-b border-stone-100">
              <input
                type="search"
                value={existingSearch}
                onChange={(e) => setExistingSearch(e.target.value)}
                placeholder={t('anchor.search_placeholder', 'Search notes...')}
                className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs outline-none focus:ring-2 focus:ring-[#0d9488]/30"
              />
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {eligibleExistingNotes.length === 0 ? (
                <p className="text-xs text-stone-500 text-center py-8">
                  {t('customMaps.notes.no_eligible_notes', 'No other notes available to add.')}
                </p>
              ) : (
                eligibleExistingNotes.map((note) => {
                  const isBusy = noteActionBusyId === note.id;
                  const atLimit = mapNotes.length >= limits.maxNotesPerMap;
                  return (
                    <div
                      key={note.id}
                      className="p-3 rounded-xl border border-stone-200 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className="w-7 h-7 rounded-lg flex items-center justify-center text-sm shrink-0"
                          style={{ backgroundColor: note.color || '#0d9488' }}
                        >
                          {note.emoji || '📍'}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-stone-900 line-clamp-2">
                            {getPlainTextExcerpt(note.content || '', note.contentFormat, 100) ||
                              t('cluster.empty_note', 'Untitled note')}
                          </p>
                          <p className="text-[10px] text-stone-500 mt-0.5 uppercase">
                            {t(`filters.privacy_${getEffectiveNotePrivacy(note)}`, getEffectiveNotePrivacy(note))}
                            {normalizeGroupName(note.group) ? ` · ${normalizeGroupName(note.group)}` : ''}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isBusy || atLimit}
                        onClick={() => void handleAssignExisting(note)}
                        className="px-3 py-1.5 rounded-xl bg-[#081e2b] hover:bg-[#0e2a38] disabled:opacity-40 text-white text-xs font-bold shrink-0 cursor-pointer"
                      >
                        {t('customMaps.websites.add', 'Add')}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Permanent Delete Note Confirmation */}
      <DeleteConfirmModal
        isOpen={Boolean(permanentDeleteNote)}
        onClose={() => setPermanentDeleteNote(null)}
        onConfirm={() => void handleConfirmPermanentDelete()}
        isLoading={isDeletingNote}
        title={t('customMaps.notes.delete_permanently', 'Delete note permanently')}
        message={t(
          'customMaps.notes.delete_permanently_confirm',
          'This will permanently delete this note from all maps and Spotheon. To only remove it from this map, use Remove instead.'
        )}
      />
    </div>
  );
};
