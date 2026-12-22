import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AdvancedMarker, useMap, useMapsLibrary } from '@vis.gl/react-google-maps';
import { motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import {
  Languages,
  Pencil,
  Trash2,
  Check,
  Share2,
  FileText,
  QrCode,
  Lock,
  Globe,
  Link,
  MessageSquare,
  AlertTriangle,
  Layers,
  ArrowLeft,
  Folder,
  X,
} from 'lucide-react';
import { User } from 'firebase/auth';
import { Note } from '../types';
import { resolveNoteLanguageDisplay } from '../lib/language';
import { normalizeGroupName } from '../lib/groups';
import { useFeatureFlags } from '../hooks/useFeatureFlags';
import { useIsSmallScreen } from '../hooks/useIsSmallScreen';
import { useMapViewport } from '../hooks/useMapViewport';
import { getPlainTextExcerpt } from '../lib/richText';
import {
  clusterNotes,
  compareNotesDeterministically,
  getCoordinateKey,
  isValidLocation,
  shouldZoomCluster,
  type CoincidentMarkerCluster,
  type LatLngLiteral,
  type SpatialMarkerCluster,
} from '../lib/markerClustering';
import { ClusterNotesSheet } from './ClusterNotesSheet';
import { SpeechButton } from './SpeechButton';
import { NoteContent } from './NoteTranslation';
import { DeleteConfirmModal } from './DeleteConfirmModal';
import { handleFirestoreError, OperationType, logAnalyticsEvent } from '../firebase';
import { MapOverlayErrorBoundary } from './MapOverlayErrorBoundary';
import { deleteNoteAndPublishedCopies } from '../services/customMapsService';
import { areaMarkers } from '../lib/areaMarkers';
import type { SpatialClusterCellDoc } from '../lib/spatialTypes';

interface MapMarkersProps {
  user: User | null;
  notes: Note[];
  userLocation: { lat: number; lng: number } | null;
  isCreating: boolean;
  editingNote: Note | null;
  placementStep?: 'editing_content' | 'placing_location';
  draftLocation: { lat: number; lng: number } | null;
  draftColor: string;
  draftEmoji: string;
  selectedNote: Note | null;
  copyStatus: string | null;
  setDraftLocation: (loc: { lat: number; lng: number } | null) => void;
  setSelectedNote: (note: Note | null) => void;
  setEditingNote: (note: Note | null) => void;
  copyToClipboard: (id: string) => void;
  onGenerateQRCode: (id: string) => void;
  onShowComments: (note: Note) => void;
  onReportNote: (note: Note) => void;
  isMapUnavailable?: boolean;
  spatialClusterCells?: SpatialClusterCellDoc[];
  isSpatialClustersMode?: boolean;
  isSpatialFilteredWithClusters?: boolean;
  spatialOffline?: boolean;
  spatialFailed?: boolean;
  onRetrySpatial?: () => void;
  onEnsureNoteDetail?: (noteId: string) => Promise<Note | null> | void;
}

interface GroupContext {
  id: string;
  coordKey?: string;
  noteIds?: string[];
  position: LatLngLiteral;
  triggerElement?: HTMLElement | null;
}

interface RealGoogleMapLike {
  getDiv?: () => { isConnected?: boolean } | null;
  getProjection?: () => unknown;
}

function NoteInfoWindow({
  position: { lat, lng },
  onCloseClick,
  children,
}: {
  position: LatLngLiteral;
  onCloseClick: () => void;
  children: React.ReactNode;
}) {
  const map = useMap();
  const maps = useMapsLibrary('maps');
  const [content] = useState(() => document.createElement('div'));

  // Reopening the window on viewport updates pans back to the note. Keep one
  // native window open and let React update its contents in place.
  useEffect(() => {
    if (!map || !maps) return;
    const popup = new maps.InfoWindow({ position: { lat, lng }, content });
    const close = popup.addListener('closeclick', onCloseClick);
    // Allow the initial fit for pins near an edge, then leave the camera alone.
    const visible = popup.addListener('visible', () => {
      visible.remove();
      popup.setOptions({ disableAutoPan: true });
    });
    popup.open({ map, shouldFocus: false });

    return () => {
      visible.remove();
      close.remove();
      popup.close();
    };
  }, [map, maps, lat, lng, content, onCloseClick]);

  return createPortal(children, content);
}

export const MapMarkers = ({
  user,
  notes,
  userLocation,
  isCreating,
  editingNote,
  placementStep = 'editing_content',
  draftLocation,
  draftColor,
  draftEmoji,
  selectedNote,
  copyStatus,
  setDraftLocation,
  setSelectedNote,
  setEditingNote,
  copyToClipboard,
  onGenerateQRCode,
  onShowComments,
  onReportNote,
  isMapUnavailable = false,
  spatialClusterCells = [],
  isSpatialClustersMode = false,
  isSpatialFilteredWithClusters = false,
  spatialOffline = false,
  spatialFailed = false,
  onRetrySpatial,
  onEnsureNoteDetail,
}: MapMarkersProps) => {
  const { t, i18n } = useTranslation();
  const { flags } = useFeatureFlags();
  const isSmallScreen = useIsSmallScreen();
  const map = useMap();
  const viewport = useMapViewport(15);
  const areaBadges = useMemo(() => isSpatialClustersMode
    ? areaMarkers(spatialClusterCells, viewport.zoom, viewport.bounds) : [],
    [isSpatialClustersMode, spatialClusterCells, viewport.zoom, viewport.bounds]);
  const compactCount = useMemo(() => new Intl.NumberFormat(i18n?.language, {
    notation: 'compact', maximumFractionDigits: 1,
  }), [i18n?.language]);

  const isRealMap = Boolean(map && typeof (map as { getDiv?: unknown }).getDiv === 'function');
  const [readyMap, setReadyMap] = useState<unknown>(null);
  const areMapOverlaysReady = Boolean(
    map && (isRealMap ? readyMap === map : !isMapUnavailable)
  );

  useEffect(() => {
    if (!isRealMap || !map || isMapUnavailable) return;

    let cancelled = false;
    let rafId = 0;
    const listeners: Array<{ remove?: () => void }> = [];

    const checkAndMarkReady = () => {
      if (cancelled) return;
      const realMap = map as unknown as RealGoogleMapLike;
      const div = typeof realMap.getDiv === 'function' ? realMap.getDiv() : null;
      const hasProjection =
        typeof realMap.getProjection !== 'function' || Boolean(realMap.getProjection());

      if (div && div.isConnected && hasProjection) {
        if (rafId && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafId);
        }
        if (typeof requestAnimationFrame === 'function') {
          rafId = requestAnimationFrame(() => {
            if (!cancelled) {
              setReadyMap(map);
            }
          });
        } else {
          setReadyMap(map);
        }
      }
    };

    if (typeof map.addListener === 'function') {
      listeners.push(map.addListener('tilesloaded', checkAndMarkReady));
      listeners.push(map.addListener('idle', checkAndMarkReady));
      listeners.push(map.addListener('projection_changed', checkAndMarkReady));
    }

    checkAndMarkReady();

    return () => {
      cancelled = true;
      if (rafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      for (const listener of listeners) {
        listener?.remove?.();
      }
    };
  }, [isRealMap, map, isMapUnavailable]);

  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [activeGroup, setActiveGroup] = useState<GroupContext | null>(null);
  const [lastGroupContext, setLastGroupContext] = useState<GroupContext | null>(null);
  const infoWindowScrollRef = useRef<HTMLDivElement | null>(null);
  const [infoWindowMountNonce, setInfoWindowMountNonce] = useState(0);

  const handleInfoWindowScrollRef = useCallback((node: HTMLDivElement | null) => {
    if (infoWindowScrollRef.current === node) return;
    infoWindowScrollRef.current = node;
    setInfoWindowMountNonce((n) => n + 1);
  }, []);

  const visibleNotes = useMemo(
    () => (isSpatialClustersMode ? [] : notes.filter((n) => n.id !== editingNote?.id)),
    [isSpatialClustersMode, notes, editingNote?.id]
  );

  const clusters = useMemo(
    () =>
      isSpatialClustersMode
        ? []
        : clusterNotes(visibleNotes, { zoom: viewport.zoom, bounds: viewport.bounds }),
    [isSpatialClustersMode, visibleNotes, viewport.zoom, viewport.bounds]
  );

  const resolveGroupNotes = useCallback(
    (group: GroupContext | null): Note[] => {
      if (!group) return [];
      if (group.coordKey) {
        return visibleNotes
          .filter((n) => isValidLocation(n.location) && getCoordinateKey(n.location) === group.coordKey)
          .sort(compareNotesDeterministically);
      }
      if (group.noteIds && group.noteIds.length > 0) {
        const idSet = new Set(group.noteIds);
        return visibleNotes
          .filter((n) => idSet.has(n.id))
          .sort(compareNotesDeterministically);
      }
      return [];
    },
    [visibleNotes]
  );

  const activeGroupNotes = useMemo(
    () => (isCreating || editingNote ? [] : resolveGroupNotes(activeGroup)),
    [activeGroup, editingNote, isCreating, resolveGroupNotes]
  );

  const lastGroupNotes = useMemo(
    () => resolveGroupNotes(lastGroupContext),
    [lastGroupContext, resolveGroupNotes]
  );

  const isGroupSheetOpen = Boolean(!isCreating && !editingNote && activeGroup && activeGroupNotes.length > 0);

  useEffect(() => {
    if (!activeGroup || activeGroupNotes.length > 0) return;
    const timer = setTimeout(() => {
      setActiveGroup(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [activeGroup, activeGroupNotes.length]);

  useEffect(() => {
    if (!lastGroupContext || lastGroupNotes.length > 0) return;
    const timer = setTimeout(() => {
      setLastGroupContext(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [lastGroupContext, lastGroupNotes.length]);

  // Keep selectedNote synced with latest snapshot updates when available & hydrate partial body
  const [hydratedDetail, setHydratedDetail] = useState<Note | null>(null);
  const resolvedSelectedNote = useMemo(() => {
    if (!selectedNote) return null;
    const fromList = notes.find((n) => n.id === selectedNote.id);
    if (fromList && !fromList.isPartialBody) return fromList;
    if (hydratedDetail && hydratedDetail.id === selectedNote.id) return hydratedDetail;
    return fromList ?? selectedNote;
  }, [notes, selectedNote, hydratedDetail]);

  useEffect(() => {
    if (!selectedNote || !selectedNote.isPartialBody || !onEnsureNoteDetail) return;
    let active = true;
    Promise.resolve(onEnsureNoteDetail(selectedNote.id)).then((fullNote) => {
      if (active && fullNote) {
        setHydratedDetail(fullNote);
      }
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedNote, onEnsureNoteDetail]);

  const selectedNoteGroup = useMemo(
    () => (resolvedSelectedNote ? normalizeGroupName(resolvedSelectedNote.group) : undefined),
    [resolvedSelectedNote]
  );

  // Isolate InfoWindow touch/pointer/wheel scrolling from Google Maps gesture handlers
  useEffect(() => {
    const el = infoWindowScrollRef.current;
    if (!el) return;

    el.scrollTop = 0;

    const events = ['touchstart', 'touchmove', 'pointerdown', 'pointermove', 'wheel'] as const;
    const stopPropagation = (event: Event) => {
      event.stopPropagation();
    };

    const attachedTargets = new Set<HTMLElement>();
    const attach = (target: HTMLElement | null) => {
      if (!target || attachedTargets.has(target)) return;
      for (const evt of events) {
        target.addEventListener(evt, stopPropagation, { passive: true });
      }
      attachedTargets.add(target);
    };

    attach(el);
    attach(el.closest('.gm-style-iw-c'));

    let rafId: number | null = null;
    if (!el.closest('.gm-style-iw-c') && typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        attach(el.closest('.gm-style-iw-c'));
      });
    }

    return () => {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      for (const target of attachedTargets) {
        for (const evt of events) {
          target.removeEventListener(evt, stopPropagation);
        }
      }
      attachedTargets.clear();
    };
  }, [infoWindowMountNonce, resolvedSelectedNote?.id]);

  // Escape key dismissal for full-screen note view on small screens
  useEffect(() => {
    if (!isSmallScreen || !resolvedSelectedNote || deleteId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setSelectedNote(null);
        setLastGroupContext(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isSmallScreen, resolvedSelectedNote, deleteId, setSelectedNote]);

  const handleDelete = async () => {
    if (!deleteId) return;
    setIsDeleting(true);
    try {
      const targetNote = notes.find((n) => n.id === deleteId);
      if (targetNote) {
        await deleteNoteAndPublishedCopies(targetNote);
      } else {
        await deleteNoteAndPublishedCopies({ id: deleteId, customMapIds: [] } as unknown as Note);
      }
      logAnalyticsEvent('note_delete', { note_id: deleteId });
      setSelectedNote(null);
      setDeleteId(null);
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.DELETE, `notes/${deleteId}`);
      } catch {
        // Logged and reported via handleFirestoreError; avoid unhandled rejection in async click handler
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSelectSingleNote = useCallback(
    (note: Note) => {
      setActiveGroup(null);
      setLastGroupContext(null);
      setSelectedNote(note);
      logAnalyticsEvent('note_view', {
        note_id: note.id,
        mode: 'map_marker',
        privacy: note.privacy,
      });
    },
    [setSelectedNote]
  );

  const handleOpenCoincidentGroup = useCallback(
    (item: CoincidentMarkerCluster) => {
      const triggerElement =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setSelectedNote(null);
      setLastGroupContext(null);
      setActiveGroup({
        id: item.id,
        coordKey: item.coordKey,
        position: item.position,
        triggerElement,
      });
    },
    [setSelectedNote]
  );

  const handleClusterClick = useCallback(
    (item: SpatialMarkerCluster) => {
      if (map && shouldZoomCluster(item, viewport.zoom)) {
        setActiveGroup(null);
        const latSpan = Math.abs(item.bounds.north - item.bounds.south);
        const lngSpan = Math.abs(item.bounds.east - item.bounds.west);

        if (latSpan < 0.0004 && lngSpan < 0.0004) {
          map.panTo(item.position);
          map.setZoom(Math.min(19, Math.max(viewport.zoom + 2, 18)));
        } else if (typeof map.fitBounds === 'function') {
          map.fitBounds(item.bounds, { top: 80, right: 48, bottom: 120, left: 48 });
        } else {
          map.panTo(item.position);
          map.setZoom(Math.min(18, viewport.zoom + 2));
        }
        return;
      }

      const triggerElement =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setSelectedNote(null);
      setLastGroupContext(null);
      setActiveGroup({
        id: item.id,
        noteIds: item.notes.map((n) => n.id),
        position: item.position,
        triggerElement,
      });
    },
    [map, setSelectedNote, viewport.zoom]
  );

  const handleSelectNoteFromGroup = useCallback(
    (note: Note) => {
      setLastGroupContext(activeGroup);
      setActiveGroup(null);
      setSelectedNote(note);
      logAnalyticsEvent('note_view', {
        note_id: note.id,
        mode: 'cluster_list',
        privacy: note.privacy,
      });
    },
    [activeGroup, setSelectedNote]
  );

  const handleCloseGroupSheet = useCallback(() => {
    setActiveGroup(null);
  }, []);

  const handleCloseNote = useCallback(() => {
    setSelectedNote(null);
    setLastGroupContext(null);
  }, [setSelectedNote]);

  const hasGroupBackButton = Boolean(lastGroupContext && lastGroupNotes.length > 1);

  const fullScreenNoteDialog =
    resolvedSelectedNote && !isCreating && !editingNote && isSmallScreen ? (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="fullscreen-note-author"
        data-testid="fullscreen-note-view"
        className="fixed inset-0 z-[90] bg-white flex flex-col h-[100dvh] w-full"
      >
        {/* Top Bar */}
        <div
          className={`shrink-0 flex items-center gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] bg-white ${
            hasGroupBackButton
              ? 'justify-between pb-3 border-b border-stone-100'
              : 'justify-end pb-1'
          }`}
        >
          {hasGroupBackButton && lastGroupContext && (
            <button
              type="button"
              onClick={() => {
                setSelectedNote(null);
                setActiveGroup(lastGroupContext);
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-teal-50 hover:bg-teal-100 text-[#0d9488] text-xs font-bold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0d9488]"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                {t('cluster.back_to_list', {
                  count: lastGroupNotes.length,
                  defaultValue: `Back to ${lastGroupNotes.length} notes`,
                })}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCloseNote}
            aria-label={t('common.close', 'Close')}
            className="min-w-[44px] min-h-[44px] rounded-full bg-stone-100 hover:bg-stone-200 text-stone-700 flex items-center justify-center transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0d9488]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Note Content */}
        <div
          ref={handleInfoWindowScrollRef}
          data-testid="fullscreen-note-scroll-container"
          className={`flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y scrollbar-thin px-5 pb-5 ${
            hasGroupBackButton ? 'pt-5' : 'pt-2'
          }`}
        >
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-stone-100">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-11 h-11 rounded-full flex items-center justify-center shrink-0 border-2 border-white shadow-md"
                style={{ backgroundColor: resolvedSelectedNote.color || '#10b981' }}
                aria-hidden="true"
              >
                {resolvedSelectedNote.emoji ? (
                  <span className="text-xl leading-none">{resolvedSelectedNote.emoji}</span>
                ) : (
                  <FileText className="w-5 h-5 text-white" />
                )}
              </div>
              <div className="min-w-0">
                <p className="text-[10px] text-stone-400 uppercase tracking-wider font-semibold">
                  {t('anchor.created_by')}
                </p>
                <p id="fullscreen-note-author" className="text-sm font-bold text-stone-900 truncate">
                  {user && resolvedSelectedNote.authorId === user.uid
                    ? t('qr.view.you')
                    : resolvedSelectedNote.authorName || t('common.explorer', 'Explorer')}
                </p>
              </div>
            </div>

            {resolvedSelectedNote.privacy === 'private' ? (
              <div className="inline-flex items-center gap-1 px-2.5 py-1 bg-rose-50 text-rose-600 rounded-md text-[10px] font-bold whitespace-nowrap shrink-0">
                <Lock className="w-3 h-3" />
                {t('creator.private')}
              </div>
            ) : resolvedSelectedNote.privacy === 'unlisted' ? (
              <div className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 text-amber-600 rounded-md text-[10px] font-bold whitespace-nowrap shrink-0">
                <Link className="w-3 h-3" />
                {t('common.unlisted', 'UNLISTED')}
              </div>
            ) : (
              <div className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 text-emerald-600 rounded-md text-[10px] font-bold whitespace-nowrap shrink-0">
                <Globe className="w-3 h-3" />
                {t('creator.public')}
              </div>
            )}
          </div>

          {(selectedNoteGroup || resolvedSelectedNote.language || Boolean(resolvedSelectedNote.createdAt)) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-3 text-xs text-stone-500">
              <span>
                {resolvedSelectedNote.createdAt?.toDate
                  ? resolvedSelectedNote.createdAt.toDate().toLocaleDateString()
                  : '—'}
              </span>
              {resolvedSelectedNote.language && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-stone-600 uppercase text-[11px]">
                    <Languages className="w-3.5 h-3.5" aria-hidden="true" />
                    {resolveNoteLanguageDisplay(resolvedSelectedNote.language)}
                  </span>
                </>
              )}
              {selectedNoteGroup && (
                <span
                  data-testid="info-window-group-badge"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-50 text-[#0d9488] border border-teal-100 text-[11px] font-bold max-w-full truncate"
                >
                  <Folder className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{selectedNoteGroup}</span>
                </span>
              )}
            </div>
          )}

          <div className="mt-5 text-base text-stone-800 font-medium leading-relaxed">
            {resolvedSelectedNote.isPartialBody && (
              <p className="text-[11px] font-semibold text-[#0d9488] mb-2">
                {t('spatial.loading_full_note', 'Loading full note...')}
              </p>
            )}
            <NoteContent
              key={resolvedSelectedNote.id}
              noteId={resolvedSelectedNote.id}
              privacy={resolvedSelectedNote.privacy}
              content={resolvedSelectedNote.content || ''}
              contentFormat={resolvedSelectedNote.contentFormat}
              language={resolvedSelectedNote.language}
              variant="note"
              tone="light"
              stopLinkPropagation
            />
          </div>
        </div>

        {/* Bottom Sticky Action Bar */}
        <div className="shrink-0 border-t border-stone-100 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="flex flex-wrap items-center justify-start gap-2.5">
            <SpeechButton
              text={resolvedSelectedNote.content || ''}
              language={resolvedSelectedNote.language}
              contentFormat={resolvedSelectedNote.contentFormat}
              className="bg-emerald-50 text-emerald-600 hover:bg-emerald-100 min-w-[44px] min-h-[44px] flex items-center justify-center"
            />
            <button
              type="button"
              onClick={() => {
                logAnalyticsEvent('comments_open', { note_id: resolvedSelectedNote.id });
                onShowComments(resolvedSelectedNote);
              }}
              className="min-w-[44px] min-h-[44px] p-2.5 bg-sky-50 hover:bg-sky-100 text-sky-600 rounded-full transition-colors flex items-center justify-center"
              title={t('comments.reply')}
            >
              <MessageSquare className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onGenerateQRCode(resolvedSelectedNote.id)}
              className="min-w-[44px] min-h-[44px] p-2.5 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-full transition-colors flex items-center justify-center"
              title={t('anchor.generate_qr')}
            >
              <QrCode className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => copyToClipboard(resolvedSelectedNote.id)}
              className="min-w-[44px] min-h-[44px] p-2.5 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-full transition-colors flex items-center justify-center"
              title={t('anchor.share_link')}
            >
              {copyStatus === resolvedSelectedNote.id ? (
                <Check className="w-4 h-4 text-emerald-600" />
              ) : (
                <Share2 className="w-4 h-4" />
              )}
            </button>
            {user && (
              <>
                {resolvedSelectedNote.authorId === user.uid && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingNote(resolvedSelectedNote);
                      setSelectedNote(null);
                    }}
                    className="min-w-[44px] min-h-[44px] p-2.5 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-full transition-colors flex items-center justify-center"
                    title={t('anchor.edit_note')}
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                )}
                {resolvedSelectedNote.authorId === user.uid && (
                  <button
                    type="button"
                    onClick={() => setDeleteId(resolvedSelectedNote.id)}
                    className="min-w-[44px] min-h-[44px] p-2.5 bg-red-50 hover:bg-red-100 text-red-500 rounded-full transition-colors flex items-center justify-center"
                    title={t('anchor.delete_note')}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                {flags.enableModeration && (
                  <button
                    type="button"
                    onClick={() => onReportNote(resolvedSelectedNote)}
                    className="min-w-[44px] min-h-[44px] p-2.5 bg-amber-50 hover:bg-amber-100 text-amber-600 rounded-full transition-colors flex items-center justify-center"
                    title={t('anchor.report_note', 'Report Note')}
                  >
                    <AlertTriangle className="w-4 h-4" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    ) : null;

  return (
    <>
      <DeleteConfirmModal
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        isLoading={isDeleting}
      />

      {fullScreenNoteDialog &&
        (typeof document !== 'undefined'
          ? createPortal(fullScreenNoteDialog, document.body)
          : fullScreenNoteDialog)}

      {(isSpatialFilteredWithClusters || spatialOffline || spatialFailed) && !isCreating && !editingNote && (
        <div
          data-testid="spatial-map-status-banner"
          className="fixed top-20 left-1/2 -translate-x-1/2 z-30 px-4 max-w-md w-full pointer-events-none flex flex-col items-center gap-1.5"
        >
          {isSpatialFilteredWithClusters && (
            <div role="status" className="px-3 py-1 rounded-full bg-white/95 shadow-sm text-xs font-semibold text-stone-700">
              {t('spatial.wide_zoom_filtered_notice')}
            </div>
          )}
          {spatialOffline && (
            <div
              role="status"
              className="pointer-events-auto px-3.5 py-2 rounded-2xl bg-amber-50/95 backdrop-blur-sm border border-amber-200 shadow-lg text-xs font-semibold text-amber-950 text-center"
            >
              {t(
                'spatial.offline_notice',
                'You are offline. Showing cached public notes; reconnect to refresh.'
              )}
            </div>
          )}
          {spatialFailed && !spatialOffline && (
            <div
              role="status"
              className="pointer-events-auto inline-flex items-center gap-2.5 px-3.5 py-2 rounded-2xl bg-red-50/95 backdrop-blur-sm border border-red-200 shadow-lg text-xs font-semibold text-red-900"
            >
              <span>{t('spatial.retry_failed', 'Some area notes could not load.')}</span>
              {onRetrySpatial && (
                <button
                  type="button"
                  onClick={onRetrySpatial}
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-red-100 text-red-700 border border-red-200 font-bold transition-colors"
                >
                  {t('spatial.retry_action', 'Retry')}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {areMapOverlaysReady && (
        <MapOverlayErrorBoundary resetKey={map}>
          {userLocation && (
            <AdvancedMarker position={userLocation}>
              <div className="relative" aria-hidden="true">
                <div className="absolute inset-0 bg-blue-500 rounded-full animate-ping opacity-20" />
                <div className="w-4 h-4 bg-blue-600 rounded-full border-2 border-white shadow-lg" />
              </div>
            </AdvancedMarker>
          )}

          {(isCreating || editingNote) && draftLocation && placementStep === 'editing_content' && (
            <AdvancedMarker
              position={draftLocation}
              draggable={true}
              onDragEnd={(e) => {
                if (e.latLng) {
                  setDraftLocation({ lat: e.latLng.lat(), lng: e.latLng.lng() });
                }
              }}
            >
              <motion.div
                initial={{ scale: 0, y: 20 }}
                animate={{ scale: 1, y: 0 }}
                className="flex items-center justify-center w-12 h-12 rounded-full shadow-2xl border-4 border-white z-50 cursor-grab active:cursor-grabbing"
                style={{ backgroundColor: draftColor }}
              >
                <span className="text-2xl">{draftEmoji}</span>
                <div
                  className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-3 h-3 rotate-45 border-r-4 border-b-4 border-white"
                  style={{ backgroundColor: draftColor }}
                />
                <div
                  className="absolute -inset-4 border-2 border-dashed rounded-full animate-[spin_4s_linear_infinite]"
                  style={{ borderColor: draftColor, opacity: 0.5 }}
                />
              </motion.div>
            </AdvancedMarker>
          )}

          {!isCreating && !editingNote && areaBadges.map((cell) => {
                const sizeClass =
                  cell.count >= 100
                    ? 'w-14 h-14 text-sm'
                    : cell.count >= 10
                      ? 'w-12 h-12 text-xs'
                      : 'w-11 h-11 text-xs';
                const ariaLabel = t('spatial.cluster_zoom_hint', { count: cell.count });
                const focusArea = () => {
                  if (!map) return;
                  const current = map.getZoom?.() ?? viewport.zoom;
                  map.panTo(cell.centroid);
                  map.setZoom(Math.min(20, Math.max(Math.floor(current) + 2, cell.z + 1)));
                };
                return (
                  <AdvancedMarker
                    key={`coarse-${cell.cellKey}`}
                    position={cell.position}
                    clickable={true}
                    title={ariaLabel}
                    onClick={focusArea}
                    zIndex={25}
                  >
                    <span
                      aria-hidden="true"
                      data-testid={`marker-coarse-cluster-${cell.cellKey}`}
                      className={`area-badge relative flex items-center justify-center ${sizeClass} rounded-full bg-[#081e2b] text-white font-black border-2 border-white ring-4 ring-[#0d9488]/30 shadow-xl motion-safe:transition-transform motion-safe:hover:scale-105 motion-safe:active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a88f] focus-visible:ring-offset-2 cursor-pointer tabular-nums`}
                    >
                      <span key={cell.count}>{cell.count >= 1000 ? compactCount.format(cell.count) : cell.count}</span>
                    </span>
                  </AdvancedMarker>
                );
              })}

          {clusters.map((item) => {
        if (item.kind === 'single') {
          const { note } = item;
          const excerpt =
            getPlainTextExcerpt(note.content || '', note.contentFormat, 60) ||
            t('cluster.empty_note', 'Untitled note');
          const fallbackAuthor = t('common.explorer', 'Explorer');
          const ariaLabel = t('cluster.single_aria', {
            author: note.authorName || fallbackAuthor,
            excerpt,
            defaultValue: `Note by ${note.authorName || fallbackAuthor}: ${excerpt}`,
          });

          return (
            <AdvancedMarker
              key={item.id}
              position={item.position}
              clickable={true}
              zIndex={resolvedSelectedNote?.id === note.id ? 30 : 10}
              onClick={() => handleSelectSingleNote(note)}
            >
              <button
                type="button"
                aria-label={ariaLabel}
                data-testid={`marker-single-${note.id}`}
                className="relative flex items-center justify-center w-10 h-10 rounded-full shadow-xl border-2 border-white transition-transform hover:scale-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0d9488] focus-visible:ring-offset-2 cursor-pointer"
                style={{ backgroundColor: note.color || '#10b981' }}
              >
                {note.emoji ? (
                  <span className="text-xl leading-none" aria-hidden="true">
                    {note.emoji}
                  </span>
                ) : (
                  <FileText className="w-5 h-5 text-white" aria-hidden="true" />
                )}
                <div
                  aria-hidden="true"
                  className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-2 h-2 rotate-45 border-r-2 border-b-2 border-white"
                  style={{ backgroundColor: note.color || '#10b981' }}
                />
              </button>
            </AdvancedMarker>
          );
        }

        if (item.kind === 'coincident') {
          const leadNote = item.notes[0];
          const pinColor = leadNote?.color || '#0d9488';
          const ariaLabel = t('cluster.coincident_aria', {
            count: item.noteCount,
            defaultValue: `${item.noteCount} notes at this exact location. Activate to view list.`,
          });

          return (
            <AdvancedMarker
              key={item.id}
              position={item.position}
              clickable={true}
              zIndex={20}
              onClick={() => handleOpenCoincidentGroup(item)}
            >
              <button
                type="button"
                aria-label={ariaLabel}
                data-testid={`marker-coincident-${item.coordKey}`}
                className="relative group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0d9488] focus-visible:ring-offset-2 rounded-full"
              >
                {/* Stacked pin layer behind primary pin */}
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-1 w-10 h-10 rounded-full bg-white/90 border-2 border-stone-200 shadow-md rotate-6 transition-transform group-hover:rotate-12"
                />
                <div
                  className="relative flex items-center justify-center w-11 h-11 rounded-full shadow-xl border-2 border-white transition-transform group-hover:scale-110 group-active:scale-95"
                  style={{ backgroundColor: pinColor }}
                >
                  {leadNote?.emoji ? (
                    <span className="text-xl leading-none" aria-hidden="true">
                      {leadNote.emoji}
                    </span>
                  ) : (
                    <Layers className="w-5 h-5 text-white" aria-hidden="true" />
                  )}
                  <div
                    aria-hidden="true"
                    className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-2.5 h-2.5 rotate-45 border-r-2 border-b-2 border-white"
                    style={{ backgroundColor: pinColor }}
                  />
                </div>
                <span
                  aria-hidden="true"
                  className="absolute -top-2 -right-2 min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#081e2b] text-white text-[11px] font-black leading-none flex items-center justify-center border-2 border-white shadow-lg tabular-nums"
                >
                  {item.noteCount}
                </span>
              </button>
            </AdvancedMarker>
          );
        }

        // Spatial cluster
        const sizeClass =
          item.noteCount >= 100
            ? 'w-14 h-14 text-sm'
            : item.noteCount >= 10
              ? 'w-12 h-12 text-xs'
              : 'w-11 h-11 text-xs';
        const ariaLabel = t('cluster.cluster_aria', {
          count: item.noteCount,
          defaultValue: `Cluster of ${item.noteCount} notes. Activate to zoom in.`,
        });

        return (
          <AdvancedMarker
            key={item.id}
            position={item.position}
            clickable={true}
            zIndex={25}
            onClick={() => handleClusterClick(item)}
          >
            <button
              type="button"
              aria-label={ariaLabel}
              data-testid={`marker-cluster-${item.id}`}
              className={`relative flex items-center justify-center ${sizeClass} rounded-full bg-[#081e2b] text-white font-black border-2 border-white ring-4 ring-[#0d9488]/30 shadow-xl transition-transform hover:scale-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a88f] focus-visible:ring-offset-2 cursor-pointer tabular-nums`}
            >
              <span aria-hidden="true">{item.noteCount}</span>
            </button>
          </AdvancedMarker>
        );
      })}
        </MapOverlayErrorBoundary>
      )}

      <ClusterNotesSheet
        isOpen={isGroupSheetOpen}
        notes={activeGroupNotes}
        user={user}
        onSelectNote={handleSelectNoteFromGroup}
        onClose={handleCloseGroupSheet}
        returnFocusElement={activeGroup?.triggerElement ?? null}
      />

      {areMapOverlaysReady && resolvedSelectedNote && !isCreating && !editingNote && !isSmallScreen && (
        <MapOverlayErrorBoundary resetKey={resolvedSelectedNote.id}>
        <NoteInfoWindow
          key={resolvedSelectedNote.id}
          position={resolvedSelectedNote.location}
          onCloseClick={handleCloseNote}
        >
          <div
            ref={handleInfoWindowScrollRef}
            data-testid="info-window-scroll-container"
            className="p-3 max-w-[min(280px,calc(100vw-64px))] max-h-[min(320px,55dvh)] overflow-y-auto overscroll-contain touch-pan-y scrollbar-thin"
          >
            {lastGroupContext && lastGroupNotes.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedNote(null);
                  setActiveGroup(lastGroupContext);
                }}
                className="mb-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-teal-50 hover:bg-teal-100 text-[#0d9488] text-[11px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0d9488]"
              >
                <ArrowLeft className="w-3 h-3" aria-hidden="true" />
                <span>
                  {t('cluster.back_to_list', {
                    count: lastGroupNotes.length,
                    defaultValue: `Back to ${lastGroupNotes.length} notes`,
                  })}
                </span>
              </button>
            )}

            <div className="flex items-center gap-2 mb-2 pb-2 border-b border-stone-100">
              <div className="flex-1 min-w-0">
                <p className="text-[8px] text-stone-400 uppercase tracking-tighter">
                  {t('anchor.created_by')}
                </p>
                <p className="text-[10px] font-bold text-stone-900 truncate">
                  {user && resolvedSelectedNote.authorId === user.uid
                    ? t('qr.view.you')
                    : resolvedSelectedNote.authorName || t('common.explorer', 'Explorer')}
                </p>
              </div>
              {resolvedSelectedNote.privacy === 'private' ? (
                <div className="flex items-center gap-1 px-1.5 py-0.5 bg-rose-50 text-rose-600 rounded text-[8px] font-bold">
                  <Lock className="w-2.5 h-2.5" />
                  {t('creator.private')}
                </div>
              ) : resolvedSelectedNote.privacy === 'unlisted' ? (
                <div className="flex items-center gap-1 px-1.5 py-0.5 bg-amber-50 text-amber-600 rounded text-[8px] font-bold">
                  <Link className="w-2.5 h-2.5" />
                  {t('common.unlisted', 'UNLISTED')}
                </div>
              ) : (
                <div className="flex items-center gap-1 px-1.5 py-0.5 bg-emerald-50 text-emerald-600 rounded text-[8px] font-bold">
                  <Globe className="w-2.5 h-2.5" />
                  {t('creator.public')}
                </div>
              )}
            </div>
            {selectedNoteGroup && (
              <div className="mb-2">
                <span
                  data-testid="info-window-group-badge"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-50 text-[#0d9488] border border-teal-100 text-[10px] font-bold max-w-full truncate"
                >
                  <Folder className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{selectedNoteGroup}</span>
                </span>
              </div>
            )}
            <div className="text-sm text-stone-800 font-medium leading-relaxed">
              {resolvedSelectedNote.isPartialBody && (
                <p className="text-[11px] font-semibold text-[#0d9488] mb-1.5">
                  {t('spatial.loading_full_note', 'Loading full note...')}
                </p>
              )}
              <NoteContent
                key={resolvedSelectedNote.id}
                noteId={resolvedSelectedNote.id}
                privacy={resolvedSelectedNote.privacy}
                content={resolvedSelectedNote.content || ''}
                contentFormat={resolvedSelectedNote.contentFormat}
                language={resolvedSelectedNote.language}
                variant="compact"
                tone="light"
                stopLinkPropagation
              />
            </div>
            <div className="flex items-center justify-between gap-2 mt-3 pt-2 border-t border-stone-100/50">
              <p className="text-[10px] text-stone-400">
                {resolvedSelectedNote.createdAt?.toDate
                  ? resolvedSelectedNote.createdAt.toDate().toLocaleDateString()
                  : '—'}
              </p>
              {resolvedSelectedNote.language && (
                <div className="flex items-center gap-1 px-1.5 py-0.5 bg-stone-100 rounded text-[9px] font-bold text-stone-500 uppercase tracking-wider shrink-0">
                  <Languages className="w-2.5 h-2.5" />
                  {resolveNoteLanguageDisplay(resolvedSelectedNote.language)}
                </div>
              )}
            </div>
            <div className="mt-4">
              <div className="flex flex-wrap items-center justify-start gap-3">
                <SpeechButton
                  text={resolvedSelectedNote.content || ''}
                  language={resolvedSelectedNote.language}
                  contentFormat={resolvedSelectedNote.contentFormat}
                  className="bg-emerald-50 text-emerald-600 hover:bg-emerald-100 p-2.5"
                />
                <button
                  onClick={() => {
                    logAnalyticsEvent('comments_open', { note_id: resolvedSelectedNote.id });
                    onShowComments(resolvedSelectedNote);
                  }}
                  className="p-2.5 bg-sky-50 hover:bg-sky-100 text-sky-600 rounded-full transition-colors flex items-center justify-center"
                  title={t('comments.reply')}
                >
                  <MessageSquare className="w-4 h-4" />
                </button>
                <button
                  onClick={() => onGenerateQRCode(resolvedSelectedNote.id)}
                  className="p-2.5 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-full transition-colors flex items-center justify-center"
                  title={t('anchor.generate_qr')}
                >
                  <QrCode className="w-4 h-4" />
                </button>
                <button
                  onClick={() => copyToClipboard(resolvedSelectedNote.id)}
                  className="p-2.5 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-full transition-colors flex items-center justify-center"
                  title={t('anchor.share_link')}
                >
                  {copyStatus === resolvedSelectedNote.id ? (
                    <Check className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <Share2 className="w-4 h-4" />
                  )}
                </button>
                {user && (
                  <>
                    {resolvedSelectedNote.authorId === user.uid && (
                      <button
                        onClick={() => {
                          setEditingNote(resolvedSelectedNote);
                          setSelectedNote(null);
                        }}
                        className="p-2.5 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-full transition-colors flex items-center justify-center"
                        title={t('anchor.edit_note')}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    )}
                    {resolvedSelectedNote.authorId === user.uid && (
                      <button
                        onClick={() => setDeleteId(resolvedSelectedNote.id)}
                        className="p-2.5 bg-red-50 hover:bg-red-100 text-red-500 rounded-full transition-colors flex items-center justify-center"
                        title={t('anchor.delete_note')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                    {flags.enableModeration && (
                      <button
                        onClick={() => onReportNote(resolvedSelectedNote)}
                        className="p-2.5 bg-amber-50 hover:bg-amber-100 text-amber-600 rounded-full transition-colors flex items-center justify-center"
                        title={t('anchor.report_note', 'Report Note')}
                      >
                        <AlertTriangle className="w-4 h-4" />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </NoteInfoWindow>
        </MapOverlayErrorBoundary>
      )}
    </>
  );
};
