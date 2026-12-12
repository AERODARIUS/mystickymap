import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Globe,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { db, logAnalyticsEvent } from '../firebase';
import {
  CustomMap,
  CustomMapGlobalSettings,
  UserCustomMapUsage,
} from '../types';
import {
  DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS,
  getCurrentMonthKey,
  getEffectiveMonthlyLoads,
  resolveEffectiveLimits,
} from '../lib/customMaps';
import { useCustomMapConfig } from '../hooks/useCustomMapConfig';
import {
  adminToggleCustomMapDisabled,
  adminUpdateGlobalCustomMapSettings,
  adminUpdateUserLimitsOverride,
} from '../services/customMapsService';

interface AdminCustomMapsManagerProps {
  user: User | null;
}

export const AdminCustomMapsManager: React.FC<AdminCustomMapsManagerProps> = ({ user }) => {
  const { t } = useTranslation();
  const { settings } = useCustomMapConfig(null);
  const [maps, setMaps] = useState<CustomMap[]>([]);
  const [usageByUid, setUsageByUid] = useState<Record<string, UserCustomMapUsage>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // Global draft controls (user edits override live settings until saved)
  const [draftOverride, setDraftOverride] = useState<Partial<CustomMapGlobalSettings> | null>(null);
  const effectiveDraft: CustomMapGlobalSettings = {
    ...settings,
    ...(draftOverride || {}),
  };

  const [isSavingGlobal, setIsSavingGlobal] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [busyMapId, setBusyMapId] = useState<string | null>(null);

  // Per-user override modal
  const [overrideTargetUid, setOverrideTargetUid] = useState<string | null>(null);
  const [overrideMaxMaps, setOverrideMaxMaps] = useState('');
  const [overrideMaxNotes, setOverrideMaxNotes] = useState('');
  const [overrideMaxWebsites, setOverrideMaxWebsites] = useState('');
  const [overrideMonthlyLoads, setOverrideMonthlyLoads] = useState('');
  const [isSavingOverride, setIsSavingOverride] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let unsubMaps = () => {};
    let unsubUsage = () => {};

    try {
      const mapsQ = query(collection(db, 'customMaps'), orderBy('updatedAt', 'desc'));
      unsubMaps = onSnapshot(
        mapsQ,
        (snap) => {
          if (cancelled) return;
          setMaps(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as CustomMap));
          setLoading(false);
          setError(null);
        },
        (err) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      );

      unsubUsage = onSnapshot(
        collection(db, 'userCustomMapUsage'),
        (snap) => {
          if (cancelled) return;
          const next: Record<string, UserCustomMapUsage> = {};
          for (const d of snap.docs) {
            next[d.id] = d.data() as UserCustomMapUsage;
          }
          setUsageByUid(next);
        },
        () => {
          // Ignore non-critical usage listing errors
        }
      );
    } catch {
      // Ignore mocked Firestore errors in tests
    }

    return () => {
      cancelled = true;
      unsubMaps();
      unsubUsage();
    };
  }, []);

  const filteredMaps = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return maps;
    return maps.filter((m) => {
      const matchName = m.name.toLowerCase().includes(q);
      const matchOwner =
        (m.ownerName || '').toLowerCase().includes(q) || m.ownerId.toLowerCase().includes(q);
      const matchSite = (m.authorizedWebsites || []).some((w) => w.toLowerCase().includes(q));
      const matchId = m.id.toLowerCase().includes(q);
      return matchName || matchOwner || matchSite || matchId;
    });
  }, [maps, search]);

  const handleSaveGlobal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setIsSavingGlobal(true);
    setSaveMessage(null);
    setError(null);
    try {
      await adminUpdateGlobalCustomMapSettings(user.uid, effectiveDraft);
      setDraftOverride(null);
      setSaveMessage(t('admin.customMaps.global_saved', 'Global settings saved.'));
      logAnalyticsEvent('admin_custom_maps_settings_update', {
        enabled: effectiveDraft.enabled,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSavingGlobal(false);
    }
  };

  const handleToggleDisableMap = async (map: CustomMap) => {
    const nextDisabled = !map.adminDisabled;
    setBusyMapId(map.id);
    setError(null);
    try {
      await adminToggleCustomMapDisabled(
        map.id,
        nextDisabled,
        nextDisabled ? t('admin.customMaps.disable_reason', 'Disabled by administrator') : undefined
      );
      logAnalyticsEvent('admin_custom_map_toggle_disable', {
        map_id: map.id,
        disabled: nextDisabled,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMapId(null);
    }
  };

  const openUserOverrideModal = (uid: string) => {
    const existing = usageByUid[uid]?.limitsOverride;
    setOverrideTargetUid(uid);
    setOverrideMaxMaps(
      existing?.maxMapsPerUser !== undefined ? String(existing.maxMapsPerUser) : ''
    );
    setOverrideMaxNotes(
      existing?.maxNotesPerMap !== undefined ? String(existing.maxNotesPerMap) : ''
    );
    setOverrideMaxWebsites(
      existing?.maxAuthorizedWebsitesPerMap !== undefined
        ? String(existing.maxAuthorizedWebsitesPerMap)
        : ''
    );
    setOverrideMonthlyLoads(
      existing?.monthlyLoadsPerUser !== undefined ? String(existing.monthlyLoadsPerUser) : ''
    );
  };

  const handleSaveUserOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideTargetUid) return;
    setIsSavingOverride(true);
    setError(null);
    try {
      const nextOverride: UserCustomMapUsage['limitsOverride'] = {};
      if (overrideMaxMaps.trim() !== '') {
        nextOverride.maxMapsPerUser = Math.max(0, Math.round(Number(overrideMaxMaps)));
      }
      if (overrideMaxNotes.trim() !== '') {
        nextOverride.maxNotesPerMap = Math.max(1, Math.round(Number(overrideMaxNotes)));
      }
      if (overrideMaxWebsites.trim() !== '') {
        nextOverride.maxAuthorizedWebsitesPerMap = Math.max(
          1,
          Math.round(Number(overrideMaxWebsites))
        );
      }
      if (overrideMonthlyLoads.trim() !== '') {
        nextOverride.monthlyLoadsPerUser = Math.max(0, Math.round(Number(overrideMonthlyLoads)));
      }
      await adminUpdateUserLimitsOverride(overrideTargetUid, nextOverride);
      setOverrideTargetUid(null);
      setSaveMessage(t('admin.customMaps.override_saved', 'User limits updated.'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSavingOverride(false);
    }
  };

  const currentMonth = getCurrentMonthKey();

  return (
    <div className="space-y-6">
      {/* Global Custom Maps Configuration */}
      <form
        onSubmit={handleSaveGlobal}
        className="bg-white border border-stone-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-stone-900">
              {t('admin.customMaps.title', 'Global Custom Maps settings & quotas')}
            </h3>
            <p className="text-xs text-stone-500 mt-0.5">
              {t(
                'admin.customMaps.subtitle',
                'Control global access and per-user operational limits to keep costs predictable.'
              )}
            </p>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-semibold text-stone-800 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={effectiveDraft.enabled}
              onChange={(e) =>
                setDraftOverride((prev) => ({ ...(prev || {}), enabled: e.target.checked }))
              }
              className="w-4 h-4 accent-[#0d9488] rounded cursor-pointer"
            />
            <span>{t('admin.customMaps.enable_toggle', 'Enable custom maps')}</span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">
              {t('admin.customMaps.max_maps_per_user', 'Max maps / user')}
            </label>
            <input
              type="number"
              min={0}
              max={1000}
              value={effectiveDraft.maxMapsPerUser}
              onChange={(e) =>
                setDraftOverride((prev) => ({
                  ...(prev || {}),
                  maxMapsPerUser: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className="w-full px-3 py-2 rounded-lg border border-stone-200 bg-stone-50 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">
              {t('admin.customMaps.max_notes_per_map', 'Max notes / map')}
            </label>
            <input
              type="number"
              min={1}
              max={1000}
              value={effectiveDraft.maxNotesPerMap}
              onChange={(e) =>
                setDraftOverride((prev) => ({
                  ...(prev || {}),
                  maxNotesPerMap: Math.max(1, Number(e.target.value) || DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS.maxNotesPerMap),
                }))
              }
              className="w-full px-3 py-2 rounded-lg border border-stone-200 bg-stone-50 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">
              {t('admin.customMaps.max_websites_per_map', 'Max websites / map')}
            </label>
            <input
              type="number"
              min={1}
              max={100}
              value={effectiveDraft.maxAuthorizedWebsitesPerMap}
              onChange={(e) =>
                setDraftOverride((prev) => ({
                  ...(prev || {}),
                  maxAuthorizedWebsitesPerMap: Math.max(
                    1,
                    Number(e.target.value) || DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS.maxAuthorizedWebsitesPerMap
                  ),
                }))
              }
              className="w-full px-3 py-2 rounded-lg border border-stone-200 bg-stone-50 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">
              {t('admin.customMaps.monthly_loads_per_user', 'Embed loads / month / user')}
            </label>
            <input
              type="number"
              min={0}
              max={1000000}
              value={effectiveDraft.monthlyLoadsPerUser}
              onChange={(e) =>
                setDraftOverride((prev) => ({
                  ...(prev || {}),
                  monthlyLoadsPerUser: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className="w-full px-3 py-2 rounded-lg border border-stone-200 bg-stone-50 text-xs font-mono"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 pt-1">
          {saveMessage ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
              <CheckCircle2 className="w-4 h-4" />
              {saveMessage}
            </span>
          ) : (
            <span />
          )}

          <button
            type="submit"
            disabled={isSavingGlobal}
            className="px-4 py-2 rounded-lg bg-[#081e2b] hover:bg-[#0e2a38] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5 text-[#00a88f]" />
            {isSavingGlobal
              ? t('admin.customMaps.saving', 'Saving...')
              : t('admin.customMaps.save_settings', 'Save settings')}
          </button>
        </div>
      </form>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-lg flex items-start gap-3 text-xs text-red-800">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          <p>{error}</p>
        </div>
      )}

      {/* Search & Table */}
      <div className="bg-white border border-stone-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('admin.customMaps.search_placeholder', 'Search by map, owner, UID, or domain...')}
            className="w-full pl-9 pr-3 py-2 bg-stone-50 border border-stone-200 rounded-lg text-xs text-stone-800 outline-none focus:ring-2 focus:ring-[#0d9488]"
          />
        </div>
        <span className="text-xs font-mono tabular-nums text-stone-500">
          {t('admin.customMaps.maps_count', {
            shown: filteredMaps.length,
            total: maps.length,
            defaultValue: `${filteredMaps.length} / ${maps.length} maps`,
          })}
        </span>
      </div>

      {loading ? (
        <div className="bg-white border border-stone-200 rounded-xl p-10 text-center text-xs text-stone-500">
          {t('admin.customMaps.loading', 'Loading custom maps...')}
        </div>
      ) : (
        <div className="bg-white border border-stone-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-stone-50 border-b border-stone-200 text-stone-600 font-semibold">
                <th className="py-2.5 px-3">{t('admin.customMaps.col_map', 'Map')}</th>
                <th className="py-2.5 px-3">{t('admin.customMaps.col_owner', 'Owner')}</th>
                <th className="py-2.5 px-3">{t('admin.customMaps.col_status', 'Status')}</th>
                <th className="py-2.5 px-3">{t('admin.customMaps.col_websites', 'Authorized websites')}</th>
                <th className="py-2.5 px-3 whitespace-nowrap">
                  {t('admin.customMaps.col_loads', {
                    month: currentMonth,
                    defaultValue: `Loads (${currentMonth})`,
                  })}
                </th>
                <th className="py-2.5 px-3 text-right">{t('admin.customMaps.col_actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {filteredMaps.map((m) => {
                const usage = usageByUid[m.ownerId];
                const effLimits = resolveEffectiveLimits(settings, usage);
                const loads = getEffectiveMonthlyLoads(usage, currentMonth);
                const isBusy = busyMapId === m.id;
                return (
                  <tr key={m.id} className="hover:bg-stone-50/70 align-top">
                    <td className="py-2.5 px-3">
                      <p className="font-semibold text-stone-900">{m.name}</p>
                      <p className="font-mono text-[11px] text-stone-500">
                        {m.id} ·{' '}
                        {t('admin.customMaps.notes_count', {
                          count: m.noteCount ?? 0,
                          defaultValue: `${m.noteCount ?? 0} notes`,
                        })}
                      </p>
                    </td>
                    <td className="py-2.5 px-3">
                      <p className="font-medium text-stone-800">
                        {m.ownerName || t('common.explorer', 'Explorer')}
                      </p>
                      <p className="font-mono text-[11px] text-stone-500">{m.ownerId}</p>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {m.adminDisabled ? (
                        <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 text-[11px] font-bold">
                          {t('admin.customMaps.status_disabled', 'Disabled (Admin)')}
                        </span>
                      ) : m.status === 'published' ? (
                        <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                          {m.externalAccessPaused
                            ? t('admin.customMaps.status_published_paused', 'Published (Paused)')
                            : t('admin.customMaps.status_published', 'Published')}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-stone-100 text-stone-700 text-[11px] font-bold">
                          {t('admin.customMaps.status_draft', 'Draft')}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 max-w-xs">
                      {(m.authorizedWebsites || []).length === 0 ? (
                        <span className="text-stone-400">
                          {t('admin.customMaps.none_websites', 'None')}
                        </span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {m.authorizedWebsites.map((site) => (
                            <span
                              key={site}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-stone-100 font-mono text-[11px] text-stone-700"
                            >
                              <Globe className="w-2.5 h-2.5 text-[#0d9488]" />
                              {site}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap text-stone-700">
                      {loads} / {effLimits.monthlyLoadsPerUser}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openUserOverrideModal(m.ownerId)}
                          title={t('admin.customMaps.adjust_limits', 'Adjust limits for this user')}
                          aria-label={t('admin.customMaps.adjust_limits', 'Adjust limits for this user')}
                          className="p-1.5 rounded-md bg-stone-100 hover:bg-stone-200 text-stone-700 cursor-pointer"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleDisableMap(m)}
                          title={
                            m.adminDisabled
                              ? t('admin.customMaps.enable_map', 'Re-enable map')
                              : t('admin.customMaps.disable_map', 'Disable map')
                          }
                          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
                            m.adminDisabled
                              ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                              : 'bg-red-50 hover:bg-red-100 text-red-700'
                          }`}
                        >
                          {m.adminDisabled ? (
                            <>
                              <ShieldCheck className="w-3.5 h-3.5" />
                              {t('admin.customMaps.enable_action', 'Re-enable')}
                            </>
                          ) : (
                            <>
                              <Ban className="w-3.5 h-3.5" />
                              {t('admin.customMaps.disable_action', 'Disable')}
                            </>
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredMaps.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-stone-500">
                    {t('admin.customMaps.empty', 'No custom maps match your search.')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* User Quota Override Modal */}
      {overrideTargetUid && (
        <div
          className="fixed inset-0 z-[120] bg-stone-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveUserOverride}
            className="w-full max-w-md bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-stone-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-stone-900">
                  {t('admin.customMaps.override_title', 'Per-user quota override')}
                </h3>
                <p className="font-mono text-[11px] text-stone-500">{overrideTargetUid}</p>
              </div>
              <button
                type="button"
                onClick={() => setOverrideTargetUid(null)}
                aria-label={t('common.close', 'Close')}
                className="p-1 text-stone-400 hover:text-stone-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-stone-600 mb-1">
                  {t('admin.customMaps.override_max_maps', 'Max maps')}
                </label>
                <input
                  type="number"
                  min={0}
                  placeholder={String(settings.maxMapsPerUser)}
                  value={overrideMaxMaps}
                  onChange={(e) => setOverrideMaxMaps(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-stone-200 bg-stone-50 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-stone-600 mb-1">
                  {t('admin.customMaps.override_max_notes', 'Max notes / map')}
                </label>
                <input
                  type="number"
                  min={1}
                  placeholder={String(settings.maxNotesPerMap)}
                  value={overrideMaxNotes}
                  onChange={(e) => setOverrideMaxNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-stone-200 bg-stone-50 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-stone-600 mb-1">
                  {t('admin.customMaps.override_max_websites', 'Max websites / map')}
                </label>
                <input
                  type="number"
                  min={1}
                  placeholder={String(settings.maxAuthorizedWebsitesPerMap)}
                  value={overrideMaxWebsites}
                  onChange={(e) => setOverrideMaxWebsites(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-stone-200 bg-stone-50 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-stone-600 mb-1">
                  {t('admin.customMaps.override_monthly_loads', 'Loads / month')}
                </label>
                <input
                  type="number"
                  min={0}
                  placeholder={String(settings.monthlyLoadsPerUser)}
                  value={overrideMonthlyLoads}
                  onChange={(e) => setOverrideMonthlyLoads(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-stone-200 bg-stone-50 font-mono"
                />
              </div>
            </div>
            <div className="px-5 py-3 border-t border-stone-100 bg-stone-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOverrideTargetUid(null)}
                className="px-3.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs font-semibold text-stone-700 cursor-pointer"
              >
                {t('admin.customMaps.cancel', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={isSavingOverride}
                className="px-4 py-1.5 rounded-lg bg-[#081e2b] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {isSavingOverride
                  ? t('admin.customMaps.saving', 'Saving...')
                  : t('admin.customMaps.save_limits', 'Save limits')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
