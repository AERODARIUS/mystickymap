import React, { useMemo, useState } from 'react';
import { Map as GoogleMap, useMap } from '@vis.gl/react-google-maps';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  Code2,
  Eye,
  Globe,
  Layers,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  CustomMap,
  CustomMapLimits,
  Note,
} from '../types';
import { resolveMapId, WORLD_VIEW_CENTER } from '../lib/mapConfig';
import {
  createCustomMap,
  deleteCustomMapAndDetachNotes,
  updateCustomMap,
} from '../services/customMapsService';
import { CustomMapEditor } from './CustomMapEditor';
import { EmbedMapView } from './EmbedMapView';
import { EmbedMapDialog } from './EmbedMapDialog';
import { DeleteConfirmModal } from './DeleteConfirmModal';
import { useSpatialNotesOptional } from '../context/SpatialNotesContext';

interface MyMapsViewProps {
  user: User;
  maps: CustomMap[];
  loading: boolean;
  error: string | null;
  ownerNotes: Note[];
  publicNotes: Note[];
  availableGroups: string[];
  limits: CustomMapLimits;
  monthlyLoads: number;
  isFeatureEnabled: boolean;
  selectedMapId: string | null;
  onSelectMapId: (mapId: string | null) => void;
  userLocation: { lat: number; lng: number } | null;
  isEmailUnverified: boolean;
  onRequestVerifyEmail: () => void;
  isMapUnavailable?: boolean;
}

const metaEnv = (import.meta as unknown as { env?: Record<string, string> })?.env;
const MAP_ID = resolveMapId(
  process.env.GOOGLE_MAPS_MAP_ID ||
    metaEnv?.VITE_GOOGLE_MAPS_MAP_ID ||
    metaEnv?.VITE_GOOGLE_MAPS_PLATFORM_MAP_ID ||
    metaEnv?.GOOGLE_MAPS_MAP_ID
);

function CreateViewportTracker({
  onChange,
}: {
  onChange: (center: { lat: number; lng: number }, zoom: number) => void;
}) {
  const map = useMap();
  React.useEffect(() => {
    if (!map) return;
    const handleIdle = () => {
      const center = map.getCenter?.();
      const zoom = map.getZoom?.();
      if (center && typeof zoom === 'number') {
        onChange(
          { lat: Number(center.lat().toFixed(6)), lng: Number(center.lng().toFixed(6)) },
          Math.round(zoom)
        );
      }
    };
    const listener = map.addListener?.('idle', handleIdle);
    return () => {
      listener?.remove?.();
    };
  }, [map, onChange]);
  return null;
}

export const MyMapsView: React.FC<MyMapsViewProps> = ({
  user,
  maps,
  loading,
  error,
  ownerNotes,
  publicNotes,
  availableGroups,
  limits,
  monthlyLoads,
  isFeatureEnabled,
  selectedMapId,
  onSelectMapId,
  userLocation,
  isEmailUnverified,
  onRequestVerifyEmail,
  isMapUnavailable = false,
}) => {
  const { t } = useTranslation();
  const spatial = useSpatialNotesOptional();
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createDesc, setCreateDesc] = useState('');
  const [createCenter, setCreateCenter] = useState<{ lat: number; lng: number }>(
    () => userLocation || WORLD_VIEW_CENTER
  );
  const [createZoom, setCreateZoom] = useState(() => (userLocation ? 12 : 3));
  const [isSubmittingCreate, setIsSubmittingCreate] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [previewingMap, setPreviewingMap] = useState<CustomMap | null>(null);
  const [embeddingMap, setEmbeddingMap] = useState<CustomMap | null>(null);
  const [deletingMap, setDeletingMap] = useState<CustomMap | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [busyMapId, setBusyMapId] = useState<string | null>(null);

  const selectedMap = useMemo(
    () => (selectedMapId ? maps.find((m) => m.id === selectedMapId) ?? null : null),
    [maps, selectedMapId]
  );

  const atMapLimit = maps.length >= limits.maxMapsPerUser;

  const openCreateModal = () => {
    if (!isFeatureEnabled) return;
    if (isEmailUnverified) {
      onRequestVerifyEmail();
      return;
    }
    if (atMapLimit) return;
    setCreateName('');
    setCreateDesc('');
    setCreateCenter(userLocation || WORLD_VIEW_CENTER);
    setCreateZoom(userLocation ? 12 : 3);
    setCreateError(null);
    setIsCreateOpen(true);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createName.trim()) {
      setCreateError(t('customMaps.error_name_required', 'Map name is required.'));
      return;
    }
    setIsSubmittingCreate(true);
    setCreateError(null);
    try {
      const newId = await createCustomMap({
        user,
        name: createName.trim(),
        description: createDesc.trim(),
        initialCenter: createCenter,
        initialZoom: createZoom,
      });
      setIsCreateOpen(false);
      onSelectMapId(newId);
    } catch {
      setCreateError(t('customMaps.error_create', 'Could not create custom map.'));
    } finally {
      setIsSubmittingCreate(false);
    }
  };

  const handleTogglePublish = async (map: CustomMap) => {
    if (map.adminDisabled) return;
    if (map.status !== 'published' && (map.authorizedWebsites || []).length === 0) {
      setEmbeddingMap(map);
      return;
    }
    setBusyMapId(map.id);
    try {
      await updateCustomMap(map.id, {
        status: map.status === 'published' ? 'draft' : 'published',
        externalAccessPaused: false,
      });
    } finally {
      setBusyMapId(null);
    }
  };

  const handleConfirmDeleteMap = async () => {
    if (!deletingMap) return;
    setIsDeleting(true);
    try {
      await deleteCustomMapAndDetachNotes(deletingMap.id, ownerNotes);
      setDeletingMap(null);
    } finally {
      setIsDeleting(false);
    }
  };

  if (selectedMap) {
    return (
      <CustomMapEditor
        key={selectedMap.id}
        map={selectedMap}
        allOwnerMaps={maps}
        ownerNotes={ownerNotes}
        publicNotes={publicNotes}
        availableGroups={availableGroups}
        limits={limits}
        isMapUnavailable={isMapUnavailable}
        onBack={() => onSelectMapId(null)}
      />
    );
  }

  return (
    <div
      data-testid="my-maps-view"
      className="w-full h-full overflow-y-auto bg-stone-50 pt-24 pb-16 px-4 sm:px-6"
    >
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-black text-[#081e2b] tracking-tight">
              {t('nav.my_maps', 'My Maps')}
            </h1>
            <p className="text-sm text-stone-500 mt-0.5">
              {t('customMaps.subtitle', 'Create, customize, and embed interactive maps on your websites.')}
            </p>
          </div>

          <button
            type="button"
            disabled={!isFeatureEnabled || atMapLimit}
            onClick={openCreateModal}
            data-testid="create-custom-map-button"
            className="px-5 py-3 rounded-2xl bg-[#081e2b] hover:bg-[#0e2a38] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 shadow-lg transition-all cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4 text-[#00a88f]" aria-hidden="true" />
            <span>{t('customMaps.create_button', 'Create map')}</span>
          </button>
        </div>

        {/* Usage Summary Bar */}
        <div className="bg-white border border-stone-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-stone-400">
                {t('customMaps.usage.maps_label', 'Custom maps')}
              </p>
              <p className="text-sm font-black text-stone-900 font-mono tabular-nums">
                {maps.length} / {limits.maxMapsPerUser}
              </p>
            </div>
            {atMapLimit && (
              <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-800">
                {t('customMaps.usage.map_limit_reached', 'Map limit reached')}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 sm:border-l sm:border-stone-100 sm:pl-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-stone-400">
                {t('customMaps.usage.loads_label', 'Monthly embed loads')}
              </p>
              <p className="text-sm font-black text-stone-900 font-mono tabular-nums">
                {monthlyLoads} / {limits.monthlyLoadsPerUser}
              </p>
            </div>
            {limits.monthlyLoadsPerUser > 0 && monthlyLoads >= limits.monthlyLoadsPerUser && (
              <span className="px-2.5 py-1 rounded-lg bg-red-50 border border-red-200 text-[11px] font-bold text-red-700">
                {t('customMaps.usage.loads_limit_reached', 'Quota reached')}
              </span>
            )}
          </div>
        </div>

        {!isFeatureEnabled && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <p>
              {t(
                'customMaps.feature_disabled_banner',
                'Custom maps creation is temporarily disabled by the administrator.'
              )}
            </p>
          </div>
        )}

        {error && (
          <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-800">
            {error}
          </div>
        )}

        {/* Maps List or Empty State */}
        {loading ? (
          <div className="bg-white border border-stone-200 rounded-3xl p-12 flex justify-center">
            <div className="w-7 h-7 border-4 border-stone-200 border-t-[#0d9488] rounded-full animate-spin" />
          </div>
        ) : maps.length === 0 ? (
          <div
            data-testid="my-maps-empty-state"
            className="bg-white border border-stone-200 rounded-3xl p-10 sm:p-14 text-center space-y-4"
          >
            <div className="w-14 h-14 rounded-2xl bg-teal-50 text-[#0d9488] flex items-center justify-center mx-auto">
              <Layers className="w-7 h-7" aria-hidden="true" />
            </div>
            <div className="max-w-md mx-auto space-y-1.5">
              <h2 className="text-lg font-black text-stone-900">
                {t('customMaps.empty_title', 'No custom maps yet')}
              </h2>
              <p className="text-xs text-stone-500 leading-relaxed">
                {t(
                  'customMaps.empty_desc',
                  'Build your own interactive map with custom or shared Spotheon notes and embed it on authorized websites in minutes.'
                )}
              </p>
            </div>
            <button
              type="button"
              disabled={!isFeatureEnabled || atMapLimit}
              onClick={openCreateModal}
              className="px-5 py-2.5 rounded-xl bg-[#0d9488] hover:bg-[#0b7e74] disabled:opacity-45 text-white text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {t('customMaps.create_first', 'Create your first map')}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {maps.map((map) => {
              const attachedCount = ownerNotes.filter(
                (n) => Array.isArray(n.customMapIds) && n.customMapIds.includes(map.id)
              ).length;
              const isBusy = busyMapId === map.id;
              const websites = map.authorizedWebsites || [];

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
                <article
                  key={map.id}
                  data-testid={`custom-map-card-${map.id}`}
                  className="bg-white border border-stone-200 rounded-3xl p-4 sm:p-5 flex flex-col sm:flex-row gap-4 shadow-sm hover:border-stone-300 transition-colors"
                >
                  {/* Visual Mini Preview Badge */}
                  <div
                    onClick={() => onSelectMapId(map.id)}
                    className={`w-full sm:w-36 h-28 rounded-2xl border shrink-0 flex flex-col items-center justify-center gap-1 cursor-pointer transition-opacity hover:opacity-90 ${
                      map.appearance?.theme === 'dark'
                        ? 'bg-[#081e2b] border-stone-800 text-white'
                        : 'bg-stone-100 border-stone-200 text-stone-800'
                    }`}
                  >
                    <div
                      className="w-8 h-8 rounded-full flex items-center justify-center text-white shadow"
                      style={{ backgroundColor: map.appearance?.accentColor || '#0d9488' }}
                    >
                      <MapPin className="w-4 h-4" />
                    </div>
                    <span className="text-[10px] font-mono opacity-75">
                      {map.appearance?.theme === 'dark'
                        ? t('customMaps.appearance.dark', 'Dark')
                        : t('customMaps.appearance.light', 'Light')}
                    </span>
                  </div>

                  {/* Details & Actions */}
                  <div className="flex-1 min-w-0 flex flex-col justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-base font-black text-stone-900 truncate">
                          {map.name}
                        </h2>
                        <span
                          className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-bold shrink-0 ${statusBadge.cls}`}
                        >
                          {statusBadge.label}
                        </span>
                      </div>

                      {map.description && (
                        <p className="text-xs text-stone-600 line-clamp-2">{map.description}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-stone-500">
                        <span className="font-semibold text-stone-700">
                          {t('anchor.notes_count', {
                            count: attachedCount,
                            defaultValue: `${attachedCount} notes`,
                          })}
                        </span>

                        <span className="inline-flex items-center gap-1 min-w-0">
                          <Globe className="w-3.5 h-3.5 text-[#0d9488] shrink-0" />
                          <span className="truncate">
                            {websites.length > 0
                              ? websites.join(', ')
                              : t('customMaps.websites.none_short', 'No authorized websites')}
                          </span>
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-stone-100">
                      <button
                        type="button"
                        onClick={() => onSelectMapId(map.id)}
                        className="px-3.5 py-1.5 rounded-xl bg-[#081e2b] hover:bg-[#0e2a38] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5 text-[#00a88f]" />
                        {t('customMaps.actions.edit', 'Edit')}
                      </button>

                      <button
                        type="button"
                        onClick={() => setPreviewingMap(map)}
                        className="px-3.5 py-1.5 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-stone-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        {t('customMaps.actions.preview', 'Preview')}
                      </button>

                      <button
                        type="button"
                        onClick={() => setEmbeddingMap(map)}
                        className="px-3.5 py-1.5 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-stone-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Code2 className="w-3.5 h-3.5 text-[#0d9488]" />
                        {t('customMaps.actions.embed', 'Embed')}
                      </button>

                      <button
                        type="button"
                        disabled={isBusy || Boolean(map.adminDisabled)}
                        onClick={() => void handleTogglePublish(map)}
                        className="px-3.5 py-1.5 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 disabled:opacity-45 text-stone-700 text-xs font-bold cursor-pointer"
                      >
                        {map.status === 'published'
                          ? t('customMaps.actions.unpublish', 'Unpublish')
                          : t('customMaps.actions.publish', 'Publish')}
                      </button>

                      <button
                        type="button"
                        onClick={() => setDeletingMap(map)}
                        aria-label={t('customMaps.actions.delete', 'Delete map')}
                        className="ml-auto p-2 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Create Custom Map Modal */}
      {isCreateOpen && (
        <div
          className="fixed inset-0 z-[105] bg-stone-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-custom-map-title"
        >
          <form
            onSubmit={handleCreateSubmit}
            className="w-full max-w-lg max-h-[90dvh] bg-white rounded-3xl shadow-2xl border border-stone-200 flex flex-col overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-stone-100 flex items-center justify-between gap-3">
              <h2 id="create-custom-map-title" className="text-base font-black text-stone-900">
                {t('customMaps.create_title', 'Create custom map')}
              </h2>
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                className="p-1.5 rounded-xl text-stone-400 hover:text-stone-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto">
              <div>
                <label htmlFor="new-map-name" className="block text-xs font-bold text-stone-700 mb-1">
                  {t('customMaps.fields.name', 'Map name')}
                </label>
                <input
                  id="new-map-name"
                  type="text"
                  required
                  maxLength={120}
                  value={createName}
                  onChange={(e) => setCreateName(e.target.value)}
                  placeholder={t('customMaps.fields.name_placeholder', 'e.g. Our locations')}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 bg-stone-50 text-xs font-medium text-stone-900 outline-none focus:ring-2 focus:ring-[#0d9488]/30 focus:border-[#0d9488]"
                />
              </div>

              <div>
                <label htmlFor="new-map-desc" className="block text-xs font-bold text-stone-700 mb-1">
                  {t('customMaps.fields.description', 'Description (optional)')}
                </label>
                <textarea
                  id="new-map-desc"
                  rows={2}
                  maxLength={500}
                  value={createDesc}
                  onChange={(e) => setCreateDesc(e.target.value)}
                  placeholder={t('customMaps.fields.description_placeholder', 'Describe what visitors will find on this map...')}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 bg-stone-50 text-xs text-stone-900 outline-none focus:ring-2 focus:ring-[#0d9488]/30 resize-none"
                />
              </div>

              {!isMapUnavailable && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-stone-700">
                      {t('customMaps.editor.geo_heading', 'Initial viewport')}
                    </span>
                    <span className="font-mono text-[11px] text-stone-500">
                      {createCenter.lat.toFixed(3)}, {createCenter.lng.toFixed(3)} · z{createZoom}
                    </span>
                  </div>
                  <div className="h-44 rounded-2xl overflow-hidden border border-stone-200">
                    <GoogleMap
                      defaultCenter={createCenter}
                      defaultZoom={createZoom}
                      mapId={MAP_ID}
                      clickableIcons={false}
                      disableDefaultUI
                      gestureHandling="greedy"
                      style={{ width: '100%', height: '100%' }}
                    >
                      <CreateViewportTracker
                        onChange={(center, zoom) => {
                          setCreateCenter(center);
                          setCreateZoom(zoom);
                        }}
                      />
                    </GoogleMap>
                  </div>
                </div>
              )}

              {createError && (
                <p className="text-xs font-semibold text-red-600" role="alert">
                  {createError}
                </p>
              )}
            </div>

            <div className="px-6 py-4 border-t border-stone-100 bg-stone-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                className="px-4 py-2 rounded-xl border border-stone-200 bg-white text-xs font-bold text-stone-700 cursor-pointer"
              >
                {t('comments.cancel', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={isSubmittingCreate || !createName.trim()}
                className="px-5 py-2 rounded-xl bg-[#081e2b] hover:bg-[#0e2a38] disabled:opacity-45 text-white text-xs font-extrabold cursor-pointer"
              >
                {t('customMaps.create_button', 'Create map')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Owner Preview Modal from Map List */}
      {previewingMap && (
        <div
          className="fixed inset-0 z-[110] bg-stone-950/75 backdrop-blur-sm flex flex-col p-4 sm:p-8"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex items-center justify-between gap-4 text-white mb-3">
            <h2 className="text-sm font-black truncate">{previewingMap.name}</h2>
            <button
              type="button"
              onClick={() => setPreviewingMap(null)}
              className="px-4 py-2 rounded-xl bg-white text-stone-900 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <X className="w-4 h-4" />
              {t('cluster.close', 'Close')}
            </button>
          </div>
          <div className="flex-1 rounded-3xl overflow-hidden border border-white/15 shadow-2xl">
            <EmbedMapView
              previewMap={previewingMap}
              previewNotes={ownerNotes.filter(
                (n) => Array.isArray(n.customMapIds) && n.customMapIds.includes(previewingMap.id)
              )}
              publicNotes={spatial?.enabled ? undefined : publicNotes}
              isOwnerPreview
              isMapUnavailable={isMapUnavailable}
            />
          </div>
        </div>
      )}

      {/* Embed Dialog from Map List */}
      {embeddingMap && (
        <EmbedMapDialog
          map={maps.find((m) => m.id === embeddingMap.id) || embeddingMap}
          maxAuthorizedWebsites={limits.maxAuthorizedWebsitesPerMap}
          isOpen
          onClose={() => setEmbeddingMap(null)}
          onOpenPreview={() => {
            setPreviewingMap(embeddingMap);
            setEmbeddingMap(null);
          }}
        />
      )}

      {/* Delete Map Confirmation */}
      <DeleteConfirmModal
        isOpen={Boolean(deletingMap)}
        onClose={() => setDeletingMap(null)}
        onConfirm={() => void handleConfirmDeleteMap()}
        isLoading={isDeleting}
        title={t('customMaps.delete_title', 'Delete custom map')}
        message={t(
          'customMaps.delete_confirm',
          'Are you sure you want to delete this custom map? Your underlying notes will be preserved.'
        )}
      />
    </div>
  );
};
