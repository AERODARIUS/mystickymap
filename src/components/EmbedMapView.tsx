import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  useMap,
} from '@vis.gl/react-google-maps';
import { User } from 'firebase/auth';
import {
  and,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  or,
  orderBy,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Folder,
  List,
  Locate,
  Minus,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { db } from '../firebase';
import {
  CustomMap,
  CustomMapGlobalSettings,
  Note,
  PublishedMapNote,
} from '../types';
import {
  computeNotesBounds,
  DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS,
  filterPublicNotesForCustomMap,
  isFramedContext,
  isNoteEligibleForPublishedEmbed,
  isWebsiteAuthorized,
  publishedMapNoteToNote,
  resolveEmbedParentOrigin,
} from '../lib/customMaps';
import {
  buildPublicActiveNotesQuery,
  DEFAULT_PUBLIC_QUERY_SKEW_BUFFER_MS,
} from '../lib/notesQuery';
import { resolveMapId, WORLD_VIEW_CENTER } from '../lib/mapConfig';
import { extractAvailableGroups, getGroupKey, normalizeGroupName } from '../lib/groups';
import { getPlainTextExcerpt, markdownToPlainText } from '../lib/richText';
import { getNoteLanguageTag } from '../lib/noteTranslation';
import { checkAndRecordEmbedLoad } from '../services/customMapsService';
import { Logo } from './Logo';
import { NoteContent, NoteTranslation } from './NoteTranslation';
import { useFeatureFlags } from '../hooks/useFeatureFlags';
import { useSpatialNotesOptional } from '../context/SpatialNotesContext';
import type { TileBounds } from '../lib/spatialTypes';

export type EmbedBlockReason =
  | 'feature_disabled'
  | 'unavailable'
  | 'direct_access'
  | 'unauthorized_website'
  | 'quota_exceeded';

interface EmbedMapViewProps {
  mapId?: string;
  currentUser?: User | null;
  publicNotes?: Note[];
  isMapUnavailable?: boolean;
  previewMap?: CustomMap | null;
  previewNotes?: Note[];
  isOwnerPreview?: boolean;
  onViewportChange?: (viewport: { lat: number; lng: number; zoom: number; bounds?: TileBounds | null }) => void;
  compact?: boolean;
}

const metaEnv = (import.meta as unknown as { env?: Record<string, string> })?.env;
const MAP_ID = resolveMapId(
  process.env.GOOGLE_MAPS_MAP_ID ||
    metaEnv?.VITE_GOOGLE_MAPS_MAP_ID ||
    metaEnv?.VITE_GOOGLE_MAPS_PLATFORM_MAP_ID ||
    metaEnv?.GOOGLE_MAPS_MAP_ID
);

function EmbedMapController({
  mapConfig,
  notes,
  selectedNote,
  visitorLocation,
  zoomCommand,
  onViewportChange,
}: {
  mapConfig: CustomMap;
  notes: Note[];
  selectedNote: Note | null;
  visitorLocation: { lat: number; lng: number } | null;
  zoomCommand: { delta: number; nonce: number } | null;
  onViewportChange?: (viewport: { lat: number; lng: number; zoom: number; bounds?: TileBounds | null }) => void;
}) {
  const map = useMap();
  const hasAutoFittedRef = useRef<string | null>(null);
  const lastAppliedZoomNonceRef = useRef<number>(0);

  useEffect(() => {
    if (!map || !onViewportChange) return;
    const handleIdle = () => {
      const center = map.getCenter?.();
      const zoom = map.getZoom?.();
      if (center && typeof zoom === 'number') {
        let bounds: TileBounds | null = null;
        const rawBounds = typeof map.getBounds === 'function' ? map.getBounds() : null;
        if (rawBounds) {
          const ne = rawBounds.getNorthEast?.();
          const sw = rawBounds.getSouthWest?.();
          if (ne && sw) {
            bounds = {
              north: ne.lat(),
              south: sw.lat(),
              east: ne.lng(),
              west: sw.lng(),
            };
          }
        }
        onViewportChange({
          lat: Number(center.lat().toFixed(6)),
          lng: Number(center.lng().toFixed(6)),
          zoom: Math.round(zoom),
          bounds,
        });
      }
    };
    handleIdle();
    const listener = map.addListener?.('idle', handleIdle);
    return () => {
      listener?.remove?.();
    };
  }, [map, onViewportChange]);

  useEffect(() => {
    if (!map) return;
    if (!mapConfig.autoFitBounds) {
      hasAutoFittedRef.current = null;
      return;
    }
    if (notes.length === 0) return;

    const fitSignature = `${mapConfig.id}:${notes.length}:${mapConfig.autoFitBounds}`;
    if (hasAutoFittedRef.current === fitSignature) return;
    hasAutoFittedRef.current = fitSignature;

    if (notes.length === 1) {
      map.panTo?.(notes[0].location);
      const currentZoom = map.getZoom?.() ?? mapConfig.initialZoom;
      if (currentZoom < 12) {
        map.setZoom?.(13);
      }
      return;
    }

    const bounds = computeNotesBounds(notes);
    if (bounds && typeof map.fitBounds === 'function') {
      map.fitBounds(bounds, 48);
    }
  }, [map, mapConfig.id, mapConfig.autoFitBounds, mapConfig.initialZoom, notes]);

  useEffect(() => {
    if (!map || !selectedNote?.location) return;
    map.panTo?.(selectedNote.location);
  }, [map, selectedNote]);

  useEffect(() => {
    if (!map || !visitorLocation) return;
    map.panTo?.(visitorLocation);
    const currentZoom = map.getZoom?.() ?? mapConfig.initialZoom;
    if (currentZoom < 14) {
      map.setZoom?.(14);
    }
  }, [map, visitorLocation, mapConfig.initialZoom]);

  useEffect(() => {
    if (!map || !zoomCommand || zoomCommand.nonce === lastAppliedZoomNonceRef.current) return;
    lastAppliedZoomNonceRef.current = zoomCommand.nonce;
    const currentZoom = map.getZoom?.() ?? mapConfig.initialZoom;
    const nextZoom = Math.max(2, Math.min(20, currentZoom + zoomCommand.delta));
    map.setZoom?.(nextZoom);
  }, [map, zoomCommand, mapConfig.initialZoom]);

  return null;
}

export const EmbedMapView: React.FC<EmbedMapViewProps> = ({
  mapId,
  currentUser = null,
  publicNotes: passedPublicNotes,
  isMapUnavailable = false,
  previewMap = null,
  previewNotes,
  isOwnerPreview = false,
  onViewportChange,
  compact = false,
}) => {
  const { t } = useTranslation();
  const { flags } = useFeatureFlags();
  const spatial = useSpatialNotesOptional();
  const useSpatialPublic = Boolean(flags.enableSpatialLoading && spatial?.enabled);
  const isInlinePreview = Boolean(previewMap);

  const [embedViewport, setEmbedViewport] = useState<{
    lat: number;
    lng: number;
    zoom: number;
    bounds?: TileBounds | null;
  } | null>(null);

  const handleEmbedViewportChange = useCallback(
    (vp: { lat: number; lng: number; zoom: number; bounds?: TileBounds | null }) => {
      setEmbedViewport(vp);
      onViewportChange?.(vp);
    },
    [onViewportChange]
  );

  const [remoteState, setRemoteState] = useState<{
    resolvedKey: string | null;
    map: CustomMap | null;
    blockReason: EmbedBlockReason | null;
    effectiveOwnerPreview: boolean;
  }>({
    resolvedKey: null,
    map: null,
    blockReason: null,
    effectiveOwnerPreview: false,
  });

  const [publishedNotes, setPublishedNotes] = useState<Note[]>([]);
  const [fetchedPublicNotes, setFetchedPublicNotes] = useState<Note[]>([]);
  const loadTrackedKeyRef = useRef<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGroupKey, setSelectedGroupKey] = useState<string>('all');
  const [isListOpen, setIsListOpen] = useState(false);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [hydratedSelectedNote, setHydratedSelectedNote] = useState<Note | null>(null);
  const [visitorLocation, setVisitorLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [geoStatus, setGeoStatus] = useState<'idle' | 'locating' | 'denied'>('idle');
  const [zoomCommand, setZoomCommand] = useState<{ delta: number; nonce: number } | null>(null);

  const resolveKey = isInlinePreview ? 'inline-preview' : `${mapId || ''}:${currentUser?.uid || 'anon'}`;

  useEffect(() => {
    if (isInlinePreview || !mapId) return;

    let cancelled = false;

    const verifyAndLoad = async () => {
      try {
        let settings: CustomMapGlobalSettings = DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS;
        try {
          const settingsSnap = await getDoc(doc(db, 'customMapSettings', 'global'));
          if (settingsSnap.exists()) {
            const raw = settingsSnap.data() as Partial<CustomMapGlobalSettings>;
            settings = {
              ...DEFAULT_CUSTOM_MAP_GLOBAL_SETTINGS,
              ...raw,
              enabled: raw.enabled ?? true,
            };
          }
        } catch {
          // Fallback to defaults if global settings doc cannot be fetched
        }

        if (cancelled) return;
        if (!settings.enabled) {
          setRemoteState({
            resolvedKey: resolveKey,
            map: null,
            blockReason: 'feature_disabled',
            effectiveOwnerPreview: false,
          });
          return;
        }

        const mapSnap = await getDoc(doc(db, 'customMaps', mapId));
        if (cancelled) return;

        if (!mapSnap.exists()) {
          setRemoteState({
            resolvedKey: resolveKey,
            map: null,
            blockReason: 'unavailable',
            effectiveOwnerPreview: false,
          });
          return;
        }

        const loadedMap = { id: mapSnap.id, ...mapSnap.data() } as CustomMap;
        const urlWantsPreview =
          typeof window !== 'undefined' &&
          new URLSearchParams(window.location.search).get('preview') === '1';
        const verifiedOwnerPreview = Boolean(
          (isOwnerPreview || urlWantsPreview) &&
            currentUser?.uid &&
            currentUser.uid === loadedMap.ownerId
        );

        if (!verifiedOwnerPreview) {
          if (
            loadedMap.status !== 'published' ||
            loadedMap.adminDisabled === true ||
            loadedMap.externalAccessPaused === true
          ) {
            setRemoteState({
              resolvedKey: resolveKey,
              map: null,
              blockReason: 'unavailable',
              effectiveOwnerPreview: false,
            });
            return;
          }

          if (!isFramedContext()) {
            setRemoteState({
              resolvedKey: resolveKey,
              map: null,
              blockReason: 'direct_access',
              effectiveOwnerPreview: false,
            });
            return;
          }

          const parentOrigin = resolveEmbedParentOrigin();
          if (!isWebsiteAuthorized(parentOrigin, loadedMap.authorizedWebsites || [])) {
            setRemoteState({
              resolvedKey: resolveKey,
              map: null,
              blockReason: 'unauthorized_website',
              effectiveOwnerPreview: false,
            });
            return;
          }

          if (loadTrackedKeyRef.current !== mapId) {
            loadTrackedKeyRef.current = mapId;
            const loadResult = await checkAndRecordEmbedLoad(loadedMap.ownerId, settings);
            if (cancelled) return;
            if (!loadResult.allowed) {
              setRemoteState({
                resolvedKey: resolveKey,
                map: null,
                blockReason: 'quota_exceeded',
                effectiveOwnerPreview: false,
              });
              return;
            }
          }
        }

        setRemoteState({
          resolvedKey: resolveKey,
          map: loadedMap,
          blockReason: null,
          effectiveOwnerPreview: verifiedOwnerPreview,
        });
      } catch {
        if (!cancelled) {
          setRemoteState({
            resolvedKey: resolveKey,
            map: null,
            blockReason: 'unavailable',
            effectiveOwnerPreview: false,
          });
        }
      }
    };

    void verifyAndLoad();

    return () => {
      cancelled = true;
    };
  }, [isInlinePreview, mapId, currentUser?.uid, isOwnerPreview, resolveKey]);

  const activeMap = isInlinePreview ? previewMap : remoteState.map;
  const isResolving = !isInlinePreview && remoteState.resolvedKey !== resolveKey;
  const activeBlockReason = isInlinePreview ? null : remoteState.blockReason;

  // Load published notes belonging to this custom map (for standalone embeds)
  useEffect(() => {
    if (isInlinePreview || !activeMap || activeBlockReason) return;
    if (!activeMap.includeCustomNotes) return;

    let cancelled = false;
    let unsubscribe = () => {};

    try {
      const nowTs = Timestamp.fromMillis(Date.now() + DEFAULT_PUBLIC_QUERY_SKEW_BUFFER_MS);
      const q = query(
        collection(db, 'customMaps', activeMap.id, 'publishedNotes'),
        and(
          where('privacy', '==', 'public'),
          where('moderationState', '==', 'visible'),
          or(where('expiresAt', '==', null), where('expiresAt', '>', nowTs))
        ),
        orderBy('createdAt', 'desc')
      );

      unsubscribe = onSnapshot(
        q,
        (snapshot) => {
          if (cancelled) return;
          const nextNotes = snapshot.docs.map((d) =>
            publishedMapNoteToNote({ id: d.id, ...(d.data() as Omit<PublishedMapNote, 'id'>) })
          );
          setPublishedNotes(nextNotes);
        },
        () => {
          if (!cancelled) {
            setPublishedNotes([]);
          }
        }
      );
    } catch {
      // Ignore mocked Firestore in unit tests
    }

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [isInlinePreview, activeMap, activeBlockReason]);

  // Load public Spotheon notes when includePublicNotes is turned on and caller didn't supply them.
  // When enableSpatialLoading is active, drive bounded spatial viewport/radius queries instead of a global collection query.
  useEffect(() => {
    if (
      !activeMap ||
      activeBlockReason ||
      !activeMap.includePublicNotes ||
      passedPublicNotes !== undefined
    ) {
      spatial?.clearEmbedScope();
      return;
    }

    if (useSpatialPublic && spatial) {
      if (activeMap.publicFilter?.center && activeMap.publicFilter?.radiusMeters) {
        spatial.setEmbedRadiusTarget(
          activeMap.publicFilter.center,
          activeMap.publicFilter.radiusMeters
        );
      } else if (embedViewport?.bounds) {
        spatial.setEmbedViewport(embedViewport.bounds, embedViewport.zoom);
      } else if (activeMap.initialCenter) {
        const c = activeMap.initialCenter;
        spatial.setEmbedViewport(
          {
            north: c.lat + 0.02,
            south: c.lat - 0.02,
            east: c.lng + 0.02,
            west: c.lng - 0.02,
          },
          activeMap.initialZoom || 12
        );
      }
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const snap = await getDocs(buildPublicActiveNotesQuery(db));
        if (cancelled) return;
        const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Note);
        setFetchedPublicNotes(docs);
      } catch {
        if (!cancelled) {
          setFetchedPublicNotes([]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    activeMap,
    activeBlockReason,
    passedPublicNotes,
    useSpatialPublic,
    spatial,
    embedViewport,
  ]);

  useEffect(() => {
    return () => {
      spatial?.clearEmbedScope();
    };
  }, [spatial]);

  const combinedNotes = useMemo(() => {
    if (!activeMap) return [];

    const byId = new Map<string, Note>();

    if (activeMap.includeCustomNotes) {
      const sourceCustomNotes = isInlinePreview && previewNotes ? previewNotes : publishedNotes;
      for (const note of sourceCustomNotes) {
        if (isNoteEligibleForPublishedEmbed(note)) {
          byId.set(note.id, note);
        }
      }
    }

    if (activeMap.includePublicNotes) {
      const publicSource =
        passedPublicNotes ??
        (useSpatialPublic && spatial ? spatial.embedScope.notes : fetchedPublicNotes);
      const eligiblePublic = filterPublicNotesForCustomMap(publicSource, activeMap);
      for (const note of eligiblePublic) {
        if (!byId.has(note.id)) {
          byId.set(note.id, note);
        }
      }
    }

    return Array.from(byId.values());
  }, [
    activeMap,
    isInlinePreview,
    previewNotes,
    publishedNotes,
    passedPublicNotes,
    useSpatialPublic,
    spatial,
    fetchedPublicNotes,
  ]);

  const availableGroups = useMemo(() => extractAvailableGroups(combinedNotes), [combinedNotes]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return combinedNotes.filter((note) => {
      if (selectedGroupKey !== 'all') {
        const noteKey = getGroupKey(note.group);
        if (selectedGroupKey === '__ungrouped__') {
          if (noteKey !== undefined) return false;
        } else if (noteKey !== selectedGroupKey) {
          return false;
        }
      }

      if (q) {
        const plain = markdownToPlainText(note.content || '', note.contentFormat).toLowerCase();
        const groupLabel = (normalizeGroupName(note.group) || '').toLowerCase();
        const author = (note.authorName || '').toLowerCase();
        if (!plain.includes(q) && !groupLabel.includes(q) && !author.includes(q)) {
          return false;
        }
      }

      return true;
    });
  }, [combinedNotes, selectedGroupKey, searchQuery]);

  const baseSelectedNote = useMemo(
    () => filteredNotes.find((n) => n.id === selectedNoteId) ?? null,
    [filteredNotes, selectedNoteId]
  );

  useEffect(() => {
    if (!baseSelectedNote?.isPartialBody || !useSpatialPublic || !spatial) return;
    let active = true;
    void spatial.ensureNoteDetail(baseSelectedNote.id).then((full) => {
      if (active && full) {
        setHydratedSelectedNote(full);
      }
    });
    return () => {
      active = false;
    };
  }, [baseSelectedNote?.id, baseSelectedNote?.isPartialBody, useSpatialPublic, spatial]);

  const selectedNote =
    baseSelectedNote &&
    hydratedSelectedNote &&
    hydratedSelectedNote.id === baseSelectedNote.id &&
    baseSelectedNote.isPartialBody
      ? hydratedSelectedNote
      : baseSelectedNote;

  const handleLocateVisitor = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoStatus('denied');
      return;
    }
    setGeoStatus('locating');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoStatus('idle');
        setVisitorLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
      },
      () => {
        setGeoStatus('denied');
      },
      { enableHighAccuracy: false, timeout: 8000 }
    );
  }, []);

  if (isResolving) {
    return (
      <div
        data-testid="embed-loading"
        className="w-full h-full min-h-[260px] flex items-center justify-center bg-stone-50 text-stone-500"
      >
        <div className="w-8 h-8 border-4 border-stone-200 border-t-[#0d9488] rounded-full animate-spin" />
      </div>
    );
  }

  if (activeBlockReason || !activeMap) {
    const reason = activeBlockReason || 'unavailable';
    const messageMap: Record<EmbedBlockReason, { title: string; body: string }> = {
      feature_disabled: {
        title: t('embed.error_unavailable_title', 'Map unavailable'),
        body: t(
          'embed.error_feature_disabled',
          'Custom embedded maps are temporarily disabled.'
        ),
      },
      unavailable: {
        title: t('embed.error_unavailable_title', 'Map unavailable'),
        body: t(
          'embed.error_unavailable',
          'This custom map is unavailable, unpublished, or could not be found.'
        ),
      },
      direct_access: {
        title: t('embed.error_direct_access_title', 'Authorized embed required'),
        body: t(
          'embed.error_direct_access',
          'This map can only be viewed when embedded on an authorized website.'
        ),
      },
      unauthorized_website: {
        title: t('embed.error_unauthorized_title', 'Website not authorized'),
        body: t(
          'embed.error_unauthorized_website',
          'This website is not authorized to display this map.'
        ),
      },
      quota_exceeded: {
        title: t('embed.error_quota_title', 'Monthly limit reached'),
        body: t(
          'embed.error_quota_exceeded',
          'This map has reached its monthly visitor load limit.'
        ),
      },
    };
    const info = messageMap[reason];

    return (
      <div
        data-testid={`embed-blocked-${reason}`}
        className="w-full h-full min-h-[260px] flex flex-col items-center justify-center bg-stone-50 p-6 text-center"
      >
        <div className="max-w-sm w-full bg-white border border-stone-200 rounded-2xl p-6 shadow-sm space-y-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <h2 className="text-base font-bold text-stone-900">{info.title}</h2>
          <p className="text-xs text-stone-600 leading-relaxed">{info.body}</p>
          <div className="pt-2 flex items-center justify-center gap-1.5 text-[11px] font-semibold text-stone-500">
            <Logo variant="icon" className="w-4 h-4" />
            <span>{t('embed.powered_by', 'Powered by Spotheon')}</span>
          </div>
        </div>
      </div>
    );
  }

  const isDark = activeMap.appearance?.theme === 'dark';
  const accentColor = activeMap.appearance?.accentColor || '#0d9488';
  const capabilities = activeMap.capabilities;
  const hasTopControls =
    capabilities.search || (capabilities.groupFilters && availableGroups.length > 0) || capabilities.notesList;

  const surfaceClass = isDark
    ? 'bg-stone-900/95 text-stone-100 border-stone-700'
    : 'bg-white/95 text-stone-900 border-stone-200';
  const mutedTextClass = isDark ? 'text-stone-400' : 'text-stone-500';
  const rootHeightClass = isInlinePreview ? 'w-full h-full' : 'w-full h-[100dvh]';

  return (
    <div
      data-testid="embed-map-root"
      data-theme={isDark ? 'dark' : 'light'}
      className={`relative ${rootHeightClass} overflow-hidden font-sans ${
        isDark ? 'bg-stone-950 text-stone-100' : 'bg-stone-100 text-stone-900'
      }`}
    >
      {isMapUnavailable ? (
        <div className="w-full h-full flex items-center justify-center p-6 text-center">
          <p className="text-xs text-stone-500">
            {t('embed.error_map_service', 'Unable to load map tiles right now.')}
          </p>
        </div>
      ) : (
        <GoogleMap
          key={`${activeMap.id}-${isDark ? 'dark' : 'light'}`}
          defaultCenter={activeMap.initialCenter || WORLD_VIEW_CENTER}
          defaultZoom={activeMap.initialZoom || 12}
          mapId={MAP_ID}
          colorScheme={isDark ? 'DARK' : 'LIGHT'}
          clickableIcons={false}
          disableDefaultUI
          gestureHandling="greedy"
          style={{ width: '100%', height: '100%' }}
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        >
          <EmbedMapController
            mapConfig={activeMap}
            notes={filteredNotes}
            selectedNote={selectedNote}
            visitorLocation={visitorLocation}
            zoomCommand={zoomCommand}
            onViewportChange={handleEmbedViewportChange}
          />

          {filteredNotes.map((note) => {
            const isSelected = selectedNote?.id === note.id;
            const pinBg = note.color || accentColor;
            return (
              <AdvancedMarker
                key={note.id}
                position={note.location}
                onClick={() => setSelectedNoteId(note.id)}
              >
                <button
                  type="button"
                  aria-label={getPlainTextExcerpt(note.content || '', note.contentFormat, 60)}
                  className={`relative flex items-center justify-center w-9 h-9 rounded-full shadow-lg border-2 transition-transform cursor-pointer ${
                    isSelected ? 'scale-125 border-white ring-2 ring-black/20' : 'border-white hover:scale-110'
                  }`}
                  style={{ backgroundColor: pinBg }}
                >
                  <span className="text-base leading-none">{note.emoji || '📍'}</span>
                </button>
              </AdvancedMarker>
            );
          })}

          {visitorLocation && (
            <AdvancedMarker position={visitorLocation}>
              <div
                aria-label={t('embed.your_location', 'Your location')}
                className="w-4 h-4 rounded-full bg-blue-500 border-2 border-white shadow-md ring-4 ring-blue-500/25"
              />
            </AdvancedMarker>
          )}
        </GoogleMap>
      )}

      {/* Top Controls Overlay */}
      {hasTopControls && (
        <div
          className={`absolute top-3 left-3 right-3 z-20 flex flex-col gap-2 pointer-events-none ${
            compact ? 'max-w-full' : ''
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 pointer-events-auto">
            {capabilities.search && (
              <div
                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border backdrop-blur-sm shadow-md flex-1 min-w-[160px] max-w-xs ${surfaceClass}`}
              >
                <Search className={`w-3.5 h-3.5 shrink-0 ${mutedTextClass}`} aria-hidden="true" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('embed.search_placeholder', 'Search notes...')}
                  aria-label={t('embed.search_placeholder', 'Search notes...')}
                  className="w-full bg-transparent text-xs outline-none placeholder:text-stone-400"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label={t('creator.clear_text', 'Clear text')}
                    className={`p-0.5 rounded ${mutedTextClass}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {capabilities.notesList && (
              <button
                type="button"
                onClick={() => setIsListOpen((prev) => !prev)}
                aria-expanded={isListOpen}
                className={`px-3 py-1.5 rounded-xl border backdrop-blur-sm shadow-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${surfaceClass}`}
              >
                <List className="w-3.5 h-3.5" style={{ color: accentColor }} aria-hidden="true" />
                <span>
                  {t('embed.notes_count', {
                    count: filteredNotes.length,
                    defaultValue: `${filteredNotes.length} notes`,
                  })}
                </span>
              </button>
            )}
          </div>

          {capabilities.groupFilters && availableGroups.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pointer-events-auto scrollbar-none">
              <button
                type="button"
                onClick={() => setSelectedGroupKey('all')}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold whitespace-nowrap shadow-sm transition-colors cursor-pointer ${
                  selectedGroupKey === 'all'
                    ? 'text-white border-transparent'
                    : `${surfaceClass} hover:opacity-90`
                }`}
                style={selectedGroupKey === 'all' ? { backgroundColor: accentColor } : undefined}
              >
                {t('groups.all_active', 'All')}
              </button>
              {availableGroups.map((groupLabel) => {
                const key = groupLabel.toLowerCase();
                const active = selectedGroupKey === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSelectedGroupKey(active ? 'all' : key)}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold whitespace-nowrap shadow-sm inline-flex items-center gap-1 transition-colors cursor-pointer ${
                      active ? 'text-white border-transparent' : `${surfaceClass} hover:opacity-90`
                    }`}
                    style={active ? { backgroundColor: accentColor } : undefined}
                  >
                    <Folder className="w-3 h-3" aria-hidden="true" />
                    <span>{groupLabel}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Owner preview badge */}
      {(isInlinePreview || remoteState.effectiveOwnerPreview) && (
        <div className="absolute bottom-3 left-3 z-20 pointer-events-none">
          <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#081e2b]/85 text-white text-[10px] font-bold backdrop-blur-sm shadow">
            {t('embed.owner_preview_badge', 'Owner preview · Does not use visitor quota')}
          </span>
        </div>
      )}

      {/* Right side Navigation Controls (Zoom & Geolocation) */}
      {(capabilities.zoomControls || capabilities.geolocation) && (
        <div className="absolute right-3 bottom-12 z-20 flex flex-col gap-2">
          {capabilities.geolocation && (
            <button
              type="button"
              onClick={handleLocateVisitor}
              title={
                geoStatus === 'denied'
                  ? t('embed.geo_denied', 'Location permission denied')
                  : t('embed.locate_me', 'Center on my location')
              }
              aria-label={t('embed.locate_me', 'Center on my location')}
              className={`p-2 rounded-xl border shadow-md backdrop-blur-sm transition-colors cursor-pointer ${surfaceClass} ${
                geoStatus === 'locating' ? 'animate-pulse' : ''
              }`}
            >
              <Locate
                className="w-4 h-4"
                style={{ color: visitorLocation ? accentColor : undefined }}
                aria-hidden="true"
              />
            </button>
          )}

          {capabilities.zoomControls && (
            <div className={`flex flex-col rounded-xl border shadow-md backdrop-blur-sm overflow-hidden ${surfaceClass}`}>
              <button
                type="button"
                onClick={() => setZoomCommand((prev) => ({ delta: 1, nonce: (prev?.nonce ?? 0) + 1 }))}
                aria-label={t('embed.zoom_in', 'Zoom in')}
                className={`p-2 transition-colors cursor-pointer border-b ${
                  isDark ? 'border-stone-700 hover:bg-stone-800' : 'border-stone-200 hover:bg-stone-50'
                }`}
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setZoomCommand((prev) => ({ delta: -1, nonce: (prev?.nonce ?? 0) + 1 }))}
                aria-label={t('embed.zoom_out', 'Zoom out')}
                className={`p-2 transition-colors cursor-pointer ${
                  isDark ? 'hover:bg-stone-800' : 'hover:bg-stone-50'
                }`}
              >
                <Minus className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Collapsible Notes List Drawer */}
      {capabilities.notesList && isListOpen && (
        <div
          data-testid="embed-notes-drawer"
          className={`absolute left-3 top-16 bottom-12 w-72 max-w-[calc(100%-1.5rem)] z-30 rounded-2xl border shadow-xl backdrop-blur-md flex flex-col overflow-hidden ${surfaceClass}`}
        >
          <div
            className={`px-3.5 py-2.5 border-b flex items-center justify-between gap-2 ${
              isDark ? 'border-stone-700' : 'border-stone-200'
            }`}
          >
            <span className="text-xs font-bold truncate">{activeMap.name}</span>
            <button
              type="button"
              onClick={() => setIsListOpen(false)}
              aria-label={t('common.close', 'Close')}
              className={`p-1 rounded-lg ${mutedTextClass}`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-stone-200/50">
            {filteredNotes.length === 0 ? (
              <div className={`p-6 text-center text-xs ${mutedTextClass}`}>
                {t('embed.no_notes', 'No notes match the current view.')}
              </div>
            ) : (
              filteredNotes.map((note) => {
                const groupLabel = normalizeGroupName(note.group);
                const excerpt = getPlainTextExcerpt(note.content || '', note.contentFormat, 90);
                return (
                  <div key={note.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedNoteId(note.id);
                        if (compact) setIsListOpen(false);
                      }}
                      className={`w-full text-left px-3.5 py-2.5 flex items-start gap-2.5 transition-colors cursor-pointer ${
                        selectedNoteId === note.id
                          ? isDark
                            ? 'bg-stone-800'
                            : 'bg-teal-50/70'
                          : isDark
                            ? 'hover:bg-stone-800/60'
                            : 'hover:bg-stone-50'
                      }`}
                    >
                      <span
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-sm shrink-0 border border-white/20"
                        style={{ backgroundColor: note.color || accentColor }}
                      >
                        {note.emoji || '📍'}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p
                          className="text-xs font-semibold line-clamp-2"
                          lang={excerpt ? getNoteLanguageTag(note.language) : undefined}
                          dir="auto"
                        >
                          {excerpt || t('cluster.empty_note', 'Untitled note')}
                        </p>
                        {groupLabel && (
                          <span className={`text-[10px] font-medium ${mutedTextClass}`}>
                            {groupLabel}
                          </span>
                        )}
                      </div>
                    </button>
                    <div className="px-3.5 pb-2 empty:hidden">
                      <NoteTranslation
                        noteId={note.id}
                        privacy={note.privacy}
                        content={note.content || ''}
                        contentFormat={note.contentFormat}
                        language={note.language}
                        tone={isDark ? 'dark' : 'light'}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Selected Note Read-Only Card */}
      {selectedNote && (
        <div
          data-testid="embed-selected-note-card"
          className={`absolute left-3 right-14 bottom-12 sm:right-auto sm:w-80 z-30 rounded-2xl border shadow-2xl backdrop-blur-md p-3.5 space-y-2 ${surfaceClass}`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-7 h-7 rounded-lg flex items-center justify-center text-sm shrink-0"
                style={{ backgroundColor: selectedNote.color || accentColor }}
              >
                {selectedNote.emoji || '📍'}
              </span>
              <div className="min-w-0">
                <p className="text-xs font-bold truncate">
                  {selectedNote.authorName || t('common.explorer', 'Explorer')}
                </p>
                {normalizeGroupName(selectedNote.group) && (
                  <p className={`text-[10px] truncate ${mutedTextClass}`}>
                    {normalizeGroupName(selectedNote.group)}
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedNoteId(null)}
              aria-label={t('common.close', 'Close')}
              className={`p-1 rounded-lg shrink-0 ${mutedTextClass}`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="text-xs max-h-36 overflow-y-auto pr-1">
            <NoteContent
              key={selectedNote.id}
              noteId={selectedNote.id}
              privacy={selectedNote.privacy}
              content={selectedNote.content || ''}
              contentFormat={selectedNote.contentFormat}
              language={selectedNote.language}
              variant="compact"
              tone={isDark ? 'dark' : 'light'}
            />
          </div>
        </div>
      )}

      {/* Mandatory Spotheon Attribution */}
      <a
        href={typeof window !== 'undefined' ? window.location.origin : '/'}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="embed-powered-by-spotheon"
        className={`absolute bottom-3 right-3 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border shadow-sm backdrop-blur-sm text-[11px] font-semibold transition-opacity hover:opacity-90 ${surfaceClass}`}
      >
        <Logo variant="icon" className="w-4 h-4" />
        <span>{t('embed.powered_by', 'Powered by Spotheon')}</span>
      </a>
    </div>
  );
};
