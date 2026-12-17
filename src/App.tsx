/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { APIProvider, Map } from '@vis.gl/react-google-maps';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Globe, MailCheck, X } from 'lucide-react';
import { auth, onAuthStateChanged, handleFirestoreError, OperationType, logAnalyticsEvent } from './firebase';
import * as firebaseModule from './firebase';
import { Timestamp } from 'firebase/firestore';
import { User } from 'firebase/auth';

// Components
import { SplashScreen } from './components/SplashScreen';
import { StartupScreen } from './components/StartupScreen';
import { mapQueryWindow, radiusQueryWindow } from './lib/mapWindow';
import { filterAreas } from './lib/areaMarkers';
import { clearNoteTranslationCache } from './lib/noteTranslation';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ARView } from './components/ARView';
import { MapController } from './components/MapController';
import { MapMarkers } from './components/MapMarkers';
import { MapOverlayErrorBoundary } from './components/MapOverlayErrorBoundary';
import { NavigationUI } from './components/NavigationUI';
import { LocationPlacement } from './components/LocationPlacement';
import { AnchorView } from './components/AnchorView';
import { QRNotesView } from './components/QRNotesView';
import { QRCodeDisplay } from './components/QRCodeDisplay';
import { InstallPrompt } from './components/InstallPrompt';
import { CommentsView } from './components/CommentsView';
import { ReportModal } from './components/ReportModal';
import { AdminDashboard } from './components/AdminDashboard';
import { ConsentBanner } from './components/ConsentBanner';
import { ContactArea } from './components/ContactArea';
import { ReleaseNotesDialog } from './components/ReleaseNotesDialog';
import { WelcomeTour } from './components/WelcomeTour';
import { ShareFiltersDialog } from './components/ShareFiltersDialog';
import { AuthModal, AuthModalMode } from './components/AuthModal';
import { MyMapsView } from './components/MyMapsView';
import { EmbedMapView } from './components/EmbedMapView';
import { GroupFilterProvider, useGroupFilter } from './context/GroupFilterContext';
import { SpatialNotesProvider, useSpatialNotesOptional } from './context/SpatialNotesContext';
import type { LatLng as SpatialCenter, TileBounds } from './lib/spatialTypes';
import type { FilterUrlDecodeErrorReason, SharedGeographicArea } from './lib/filterUrlCodec';
import { attachMapsAppCheck } from './lib/mapsAppCheck';
import { verifyProtectedAction } from './lib/fraudDefense';

// Hooks & Utils
import { useNotes } from './hooks/useNotes';
import { useAdmin } from './hooks/useAdmin';
import * as FeatureFlagsModule from './hooks/useFeatureFlags';
import { useLocation } from './hooks/useLocation';
import { useCustomMapConfig } from './hooks/useCustomMapConfig';
import { useCustomMaps } from './hooks/useCustomMaps';
import {
  ContentFormat,
  MAX_NOTE_LENGTH,
  MAX_NOTE_STORAGE_LENGTH,
  Note,
  Comment,
  NotePrivacy,
} from './types';
import { countVisibleCharacters, markdownToPlainText, validateContentLimits } from './lib/richText';
import { timestampToCalendarDate, validateExpirationDateInput } from './lib/expiration';
import { normalizeGroupName, resolveGroupSpelling, validateGroupName } from './lib/groups';
import { applyNearbyNoteFilters } from './lib/noteFilters';
import { resolveDefaultNoteLanguage } from './lib/language';
import { canUserAccessNote, partitionNotesForViewer } from './lib/notesQuery';
import {
  DEFAULT_USER_ZOOM,
  resolveMapId,
  FALLBACK_MAP_CENTER,
} from './lib/mapConfig';
import { copyTextToClipboard } from './lib/clipboard';
import {
  AppView,
  buildMyMapsUrl,
  buildViewUrl,
  getEmbedMapIdFromLocation,
  getMyMapsEditorIdFromPath,
  getPathForView,
  getViewFromPath,
  isMyMapsPath,
} from './lib/viewRouting';
import { getEffectiveNotePrivacy, isNotePublishedToPublic } from './lib/customMaps';
import { saveNoteWithDestinations } from './services/customMapsService';
import { getStoredConsent } from './lib/consent';
import {
  detectReturningGuestAtBoot,
  getIdentityScopeKey,
  readIdentityUiState,
  setSeenReleaseVersionForIdentity,
  setTourDismissedForIdentity,
} from './lib/identityUiState';
import { BUNDLED_RELEASE_ANNOUNCEMENT, ResolvedReleaseAnnouncement } from './release';
import { measureAsync } from './services/performance';
import { logger } from './services/logger';

const metaEnv = (import.meta as unknown as { env?: Record<string, string> })?.env;
const API_KEY =
  process.env.GOOGLE_MAPS_PLATFORM_KEY ||
  metaEnv?.VITE_GOOGLE_MAPS_API_KEY ||
  metaEnv?.GOOGLE_MAPS_PLATFORM_KEY ||
  '';
const MAP_ID = resolveMapId(
  process.env.GOOGLE_MAPS_MAP_ID ||
    metaEnv?.VITE_GOOGLE_MAPS_MAP_ID ||
    metaEnv?.VITE_GOOGLE_MAPS_PLATFORM_MAP_ID ||
    metaEnv?.GOOGLE_MAPS_MAP_ID
);
const hasValidKey = Boolean(API_KEY) && API_KEY !== 'YOUR_API_KEY' && API_KEY !== 'undefined' && API_KEY !== '';

interface AppShellProps {
  user: User | null;
  isAuthReady: boolean;
  notes: Note[];
  myNotes: Note[];
  refreshNotes: () => void;
  hasMoreMyNotes?: boolean;
  onLoadMoreMyNotes?: () => void;
  onViewChange?: (view: AppView) => void;
  onMapWindow?: (bounds: TileBounds, zoom: number) => void;
  authRefreshTick?: number;
  onUserProfileRefresh?: () => void;
  isMapUnavailable?: boolean;
  mapAuthFailureReason?: string | null;
}

const useFeatureFlags = FeatureFlagsModule.useFeatureFlags;
const FeatureFlagsBoundary: React.FC<{ children: React.ReactNode }> =
  Object.prototype.hasOwnProperty.call(FeatureFlagsModule, 'FeatureFlagsProvider') &&
  typeof (FeatureFlagsModule as { FeatureFlagsProvider?: unknown }).FeatureFlagsProvider === 'function'
    ? (FeatureFlagsModule as { FeatureFlagsProvider: React.FC<{ children: React.ReactNode }> }).FeatureFlagsProvider
    : ({ children }) => <>{children}</>;

export function AppShell(props: AppShellProps) {
  const adminResult = useAdmin(props.user);
  return (
    <FeatureFlagsBoundary>
      <AppShellInner {...props} adminResult={adminResult} />
    </FeatureFlagsBoundary>
  );
}

function AppShellInner({
  user,
  adminResult,
  isAuthReady,
  notes,
  myNotes,
  hasMoreMyNotes = false,
  onLoadMoreMyNotes,
  onViewChange,
  onMapWindow,
  authRefreshTick = 0,
  onUserProfileRefresh,
  isMapUnavailable = false,
  mapAuthFailureReason = null,
}: AppShellProps & { adminResult: ReturnType<typeof useAdmin> }) {
  const spatial = useSpatialNotesOptional();
  const [view, setViewState] = useState<AppView>(() => {
    if (typeof window !== 'undefined') {
      return getViewFromPath(window.location.pathname);
    }
    return 'map';
  });
  const [isMyMapsActive, setIsMyMapsActive] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && user) {
      return isMyMapsPath(window.location.pathname);
    }
    return false;
  });
  const [selectedCustomMapId, setSelectedCustomMapId] = useState<string | null>(() => {
    if (typeof window !== 'undefined' && user) {
      return getMyMapsEditorIdFromPath(window.location.pathname);
    }
    return null;
  });
  const [isCreating, setIsCreating] = useState(false);
  const [isTrackingLocation, setIsTrackingLocation] = useState(false);
  const [hasInitiallyPositioned, setHasInitiallyPositioned] = useState(false);
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  const [placementStep, setPlacementStep] = useState<'editing_content' | 'placing_location'>('editing_content');
  
  // Note draft values preserved across step transitions
  const [draftContent, setDraftContent] = useState('');
  const [draftContentFormat, setDraftContentFormat] = useState<ContentFormat>('markdown');
  const [draftLanguage, setDraftLanguage] = useState(() => resolveDefaultNoteLanguage());
  const [draftPrivacy, setDraftPrivacy] = useState<NotePrivacy>('public');
  const [draftColor, setDraftColor] = useState('#0d9488');
  const [draftEmoji, setDraftEmoji] = useState('📝');
  const [draftHasExpiration, setDraftHasExpiration] = useState(false);
  const [draftExpirationDate, setDraftExpirationDate] = useState('');
  const [draftGroup, setDraftGroup] = useState('');
  const [draftPublishToPublic, setDraftPublishToPublic] = useState(true);
  const [draftCustomMapIds, setDraftCustomMapIds] = useState<string[]>([]);

  // Location tracking for note placement
  const [, setOriginalLocation] = useState<{ lat: number, lng: number } | null>(null);
  const [candidateLocation, setCandidateLocation] = useState<{ lat: number, lng: number } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [selectedNote, setSelectedNote] = useState<Note | null>(null);
  const [focusNonce, setFocusNonce] = useState(0);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [qrCodeNoteId, setQrCodeNoteId] = useState<string | null>(null);
  const [commentNote, setCommentNote] = useState<Note | null>(null);
  const [reportingNote, setReportingNote] = useState<Note | null>(null);
  const [reportingComment, setReportingComment] = useState<Comment | null>(null);
  const currentUid = user?.uid ?? null;
  const identityKey = getIdentityScopeKey(currentUid);
  const [isReturningGuestAtBoot] = useState(() => detectReturningGuestAtBoot());

  const [showAdminHubState, setShowAdminHubState] = useState<{ ownerKey: string; open: boolean }>({
    ownerKey: identityKey,
    open: false,
  });
  const [isCookieConsentOpen, setIsCookieConsentOpen] = useState(false);
  const [hasDecidedConsent, setHasDecidedConsent] = useState(() => getStoredConsent() !== null);

  const [identityUiState, setIdentityUiState] = useState(() => readIdentityUiState(currentUid));
  const currentIdentityUiState =
    identityUiState.scopeKey === identityKey
      ? identityUiState
      : readIdentityUiState(currentUid);

  const [releaseDialogState, setReleaseDialogState] = useState<{
    ownerKey: string;
    open: boolean;
    restoreFocusTo: HTMLElement | null;
  }>({ ownerKey: identityKey, open: false, restoreFocusTo: null });

  const [contactDialogState, setContactDialogState] = useState<{
    ownerKey: string;
    open: boolean;
    restoreFocusTo: HTMLElement | null;
  }>({ ownerKey: identityKey, open: false, restoreFocusTo: null });

  const [manualTourState, setManualTourState] = useState<{
    ownerKey: string;
    open: boolean;
    pendingMapMount: boolean;
    nonce: number;
  }>({ ownerKey: identityKey, open: false, pendingMapMount: false, nonce: 0 });

  const [helpMenuOpenState, setHelpMenuOpenState] = useState<{ ownerKey: string; open: boolean }>({
    ownerKey: identityKey,
    open: false,
  });

  const [loginError, setLoginError] = useState<string | null>(null);
  const [authModalState, setAuthModalState] = useState<{ open: boolean; mode: AuthModalMode }>({
    open: false,
    mode: 'signin',
  });
  const hasHandledUrlNote = useRef(false);
  const [isResolvingUrlNote, setIsResolvingUrlNote] = useState(() =>
    typeof window !== 'undefined' && Boolean(new URLSearchParams(window.location.search).get('noteId'))
  );
  const appContentRef = useRef<HTMLDivElement>(null);
  const prevIdentityKeyRef = useRef(identityKey);

  // Hooks
  const { flags, releaseAnnouncement, loading: flagsLoading } = useFeatureFlags();
  const {
    limits: customMapLimits,
    monthlyLoads: customMapMonthlyLoads,
    isFeatureEnabled: isCustomMapsFeatureEnabled,
  } = useCustomMapConfig(user?.uid ?? null);
  const {
    maps: customMaps,
    loading: customMapsLoading,
    error: customMapsError,
  } = useCustomMaps(user, isAuthReady);
  const { isAdmin, roleStatus } = adminResult;
  const isConfirmedNonAdmin =
    isAuthReady && (!user || (roleStatus === 'resolved' && !isAdmin));
  const canOpenAdminHub = isAdmin && flags.enableAdminHub;

  const resolvedAnnouncement: ResolvedReleaseAnnouncement = releaseAnnouncement ?? {
    status: 'active',
    announcement: BUNDLED_RELEASE_ANNOUNCEMENT,
    source: 'bundled',
  };

  const showAdminHub =
    canOpenAdminHub && showAdminHubState.ownerKey === identityKey && showAdminHubState.open;
  const isReleaseDialogOpen =
    isConfirmedNonAdmin && releaseDialogState.ownerKey === identityKey && releaseDialogState.open;
  const isContactOpen =
    isConfirmedNonAdmin &&
    !isCreating &&
    !editingNote &&
    contactDialogState.ownerKey === identityKey &&
    contactDialogState.open;
  const isManualTourOpen =
    isConfirmedNonAdmin &&
    !isCreating &&
    !editingNote &&
    manualTourState.ownerKey === identityKey &&
    manualTourState.open;
  const isPendingManualTour =
    isConfirmedNonAdmin &&
    !isCreating &&
    !editingNote &&
    manualTourState.ownerKey === identityKey &&
    manualTourState.pendingMapMount;
  const isHelpMenuOpen =
    isConfirmedNonAdmin &&
    !isCreating &&
    !editingNote &&
    helpMenuOpenState.ownerKey === identityKey &&
    helpMenuOpenState.open;

  const { t, i18n } = useTranslation();

  const isEmailUnverified = useMemo(() => {
    void authRefreshTick;
    if (!user) return false;
    const active = auth.currentUser?.uid === user.uid ? auth.currentUser : user;
    return active.emailVerified === false;
  }, [user, authRefreshTick]);

  // Keep Firebase Auth emails (verification & password reset) synced with current UI language
  useEffect(() => {
    if (auth && typeof auth === 'object' && 'languageCode' in auth) {
      (auth as { languageCode: string | null }).languageCode = i18n.language || 'en';
    }
  }, [i18n.language]);
  const {
    availableGroups,
    filterNotes,
    sharedFilters,
    activeSharedFiltersCount,
    isSharedSession,
    isSharedSessionBannerDismissed,
    dismissSharedSessionBanner,
    sharedUrlStatus,
    sharedUrlError,
    sharedUrlBudgetExceeded,
    sharedGeoArea,
    exitSharedSession,
    dismissSharedUrlError,
  } = useGroupFilter();

  const [mapViewport, setMapViewport] = useState<{
    lat: number;
    lng: number;
    zoom: number;
    bounds?: TileBounds | null;
  } | null>(null);
  const [isMapShareDialogOpen, setIsMapShareDialogOpen] = useState(false);
  const mapShareButtonRef = useRef<HTMLButtonElement>(null);

  const handleMapViewportChange = useCallback(
    (vp: { lat: number; lng: number; zoom: number; bounds?: TileBounds | null }) => {
      setMapViewport(vp);
      if (vp.bounds) {
        spatial?.setMapViewport(vp.bounds, vp.zoom);
        if (!spatial?.enabled) onMapWindow?.(vp.bounds, vp.zoom);
      }
    },
    [spatial, onMapWindow]
  );

  useEffect(() => {
    onViewChange?.(view);
  }, [onViewChange, view]);

  const hasUrlNoteParam =
    typeof window !== 'undefined' && Boolean(new URLSearchParams(window.location.search).get('noteId'));

  const handlePermissionDenied = useCallback(() => setIsTrackingLocation(false), []);
  const openingMap = view === 'map' && !isMyMapsActive && !isMapUnavailable;
  const resolvingLink = isResolvingUrlNote || sharedUrlStatus === 'loading';
  const [linkTimedOut, setLinkTimedOut] = useState(false);
  useEffect(() => {
    if (!resolvingLink) return;
    const timer = window.setTimeout(() => setLinkTimedOut(true), 8000);
    return () => window.clearTimeout(timer);
  }, [resolvingLink]);
  const { userLocation, heading, isPermissionDenied, isLocating, skipInitialLocation } =
    useLocation(isTrackingLocation, handlePermissionDenied,
      view !== 'map' || (!sharedGeoArea && !hasUrlNoteParam && !resolvingLink && !isMapUnavailable));
  const waitingForLink = resolvingLink && !linkTimedOut;
  const startingMap = openingMap && (waitingForLink ||
    (isLocating && !selectedNote && !sharedGeoArea && !hasUrlNoteParam));

  const hasBlockingInteraction = Boolean(
    startingMap ||
    isCreating ||
    editingNote ||
    qrCodeNoteId ||
    commentNote ||
    isResolvingUrlNote ||
    reportingNote ||
    reportingComment ||
    showAdminHub ||
    isContactOpen ||
    isCookieConsentOpen ||
    !hasDecidedConsent ||
    isHelpMenuOpen ||
    authModalState.open
  );

  const shouldAutoShowTour =
    isConfirmedNonAdmin &&
    !isMyMapsActive &&
    !currentIdentityUiState.tourDismissed &&
    view === 'map' &&
    !hasUrlNoteParam &&
    !isSharedSession &&
    !sharedUrlError &&
    sharedUrlStatus !== 'loading' &&
    !hasBlockingInteraction &&
    !isReleaseDialogOpen &&
    !isManualTourOpen &&
    !isPendingManualTour;

  const showWelcomeTour = isManualTourOpen || shouldAutoShowTour;

  // Reset per-identity transient dialogs, drafts, and note flows on every auth identity change
  useEffect(() => {
    if (prevIdentityKeyRef.current === identityKey) return;
    prevIdentityKeyRef.current = identityKey;

    const timer = window.setTimeout(() => {
      setShowAdminHubState({ ownerKey: identityKey, open: false });
      setReleaseDialogState({ ownerKey: identityKey, open: false, restoreFocusTo: null });
      setContactDialogState({ ownerKey: identityKey, open: false, restoreFocusTo: null });
      setManualTourState((prev) => ({
        ownerKey: identityKey,
        open: false,
        pendingMapMount: false,
        nonce: prev.nonce,
      }));
      setHelpMenuOpenState({ ownerKey: identityKey, open: false });
      setIsCreating(false);
      setEditingNote(null);
      setOriginalLocation(null);
      setCandidateLocation(null);
      setPlacementStep('editing_content');
      setDraftContent('');
      setDraftContentFormat('markdown');
      setDraftHasExpiration(false);
      setDraftExpirationDate('');
      setDraftGroup('');
      setDraftPublishToPublic(true);
      setDraftCustomMapIds([]);
      setIsMyMapsActive(false);
      setSelectedCustomMapId(null);
      if (typeof window !== 'undefined' && isMyMapsPath(window.location.pathname) && !currentUid) {
        window.history.replaceState(null, '', '/map');
      }
      setSelectedNote(null);
      setQrCodeNoteId(null);
      setCommentNote(null);
      setReportingNote(null);
      setReportingComment(null);
    }, 0);

    return () => window.clearTimeout(timer);
  }, [identityKey, currentUid]);

  const handleDismissTour = useCallback(() => {
    setTourDismissedForIdentity(currentUid);
    setIdentityUiState((prev) => ({
      scopeKey: identityKey,
      tourDismissed: true,
      seenReleaseVersion: prev.scopeKey === identityKey ? prev.seenReleaseVersion : currentIdentityUiState.seenReleaseVersion,
    }));
    setManualTourState((prev) => ({
      ownerKey: identityKey,
      open: false,
      pendingMapMount: false,
      nonce: prev.nonce,
    }));
  }, [currentUid, identityKey, currentIdentityUiState.seenReleaseVersion]);

  const spatialEnabled = Boolean(spatial?.enabled);
  const spatialMapNotes = spatial?.mapScope.notes;
  const spatialNearbyNotes = spatial?.nearbyScope.notes;
  const spatialArNotes = spatial?.arScope.notes;

  const mapNotesSource = useMemo(() => {
    if (spatialEnabled && spatialMapNotes) {
      return partitionNotesForViewer(spatialMapNotes, myNotes, user?.uid).activeNotes;
    }
    return notes;
  }, [spatialEnabled, spatialMapNotes, myNotes, user?.uid, notes]);

  const nearbyNotesSource = useMemo(() => {
    if (spatialEnabled && spatialNearbyNotes) {
      return partitionNotesForViewer(spatialNearbyNotes, myNotes, user?.uid).activeNotes;
    }
    return notes;
  }, [spatialEnabled, spatialNearbyNotes, myNotes, user?.uid, notes]);

  const arNotesSource = useMemo(() => {
    if (spatialEnabled && spatialArNotes) {
      return partitionNotesForViewer(spatialArNotes, myNotes, user?.uid).activeNotes;
    }
    return notes;
  }, [spatialEnabled, spatialArNotes, myNotes, user?.uid, notes]);

  const filteredMapNotes = useMemo(() => {
    const groupFiltered = filterNotes(mapNotesSource);
    return applyNearbyNoteFilters(
      groupFiltered,
      { ...sharedFilters, searchTerm: '' },
      { viewerUid: user?.uid }
    );
  }, [filterNotes, mapNotesSource, sharedFilters, user?.uid]);

  const areaCells = spatial?.mapScope.clusterCells;
  const areas = useMemo(() => {
    const cells = areaCells ?? [];
    if (!activeSharedFiltersCount) return { cells, unfiltered: false };
    return filterAreas(cells, sharedFilters, group => filterNotes([{ group }]).length > 0);
  }, [areaCells, activeSharedFiltersCount, sharedFilters, filterNotes]);
  // Owner-only views keep the authorized markers already available locally.
  const showAreas = spatial?.mapScope.mode === 'clusters' && !sharedFilters.onlyMine &&
    (!sharedFilters.privacies.length || sharedFilters.privacies.includes('public')) &&
    (!sharedFilters.moderationStates.length || sharedFilters.moderationStates.includes('visible'));

  const isSelectedNoteExcluded = Boolean(
    view === 'map' &&
      selectedNote &&
      (filterNotes([selectedNote]).length === 0 ||
        applyNearbyNoteFilters(
          [selectedNote],
          { ...sharedFilters, searchTerm: '' },
          { viewerUid: user?.uid }
        ).length === 0)
  );
  const visibleSelectedNote = isSelectedNoteExcluded ? null : selectedNote;

  // Close open map popup permanently if active filters exclude the selected note
  useEffect(() => {
    if (!isSelectedNoteExcluded) return;
    const timer = setTimeout(() => {
      setSelectedNote(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [isSelectedNoteExcluded]);
  
  const handleInitialPositionComplete = useCallback(() => {
    setHasInitiallyPositioned(true);
  }, []);

  const mapCandidateGeoArea = useMemo<SharedGeographicArea | null>(() => {
    if (mapViewport) {
      return {
        lat: Number(mapViewport.lat.toFixed(6)),
        lng: Number(mapViewport.lng.toFixed(6)),
        zoom: Math.round(mapViewport.zoom),
      };
    }
    if (sharedGeoArea) {
      return {
        lat: Number(sharedGeoArea.lat.toFixed(6)),
        lng: Number(sharedGeoArea.lng.toFixed(6)),
        zoom: sharedGeoArea.zoom,
      };
    }
    if (userLocation) {
      return {
        lat: Number(userLocation.lat.toFixed(6)),
        lng: Number(userLocation.lng.toFixed(6)),
        zoom: DEFAULT_USER_ZOOM,
      };
    }
    return null;
  }, [mapViewport, sharedGeoArea, userLocation]);

  const updateView = useCallback((nextView: AppView) => {
    setIsMyMapsActive(false);
    setSelectedCustomMapId(null);
    setViewState(nextView);
    if (typeof window !== 'undefined') {
      const nextPath = getPathForView(nextView);
      if (window.location.pathname !== nextPath) {
        const nextUrl = isSharedSession
          ? buildViewUrl(nextView, { preserveSearch: window.location.search })
          : nextPath;
        window.history.pushState({ view: nextView }, '', nextUrl);
      }
    }
  }, [isSharedSession]);

  const handleOpenMyMaps = useCallback(() => {
    if (!user) return;
    setIsCreating(false);
    setEditingNote(null);
    setIsMyMapsActive(true);
    setSelectedCustomMapId(null);
    if (typeof window !== 'undefined') {
      const nextUrl = buildMyMapsUrl();
      if (window.location.pathname !== nextUrl) {
        window.history.pushState({ view: 'my-maps' }, '', nextUrl);
      }
    }
  }, [user]);

  const handleSelectCustomMapId = useCallback((mapId: string | null) => {
    setSelectedCustomMapId(mapId);
    if (typeof window !== 'undefined') {
      const nextUrl = buildMyMapsUrl(mapId);
      if (window.location.pathname !== nextUrl) {
        window.history.pushState({ view: 'my-maps', mapId }, '', nextUrl);
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isMyMapsPath(window.location.pathname)) {
      if (!user) {
        window.history.replaceState(null, '', '/map');
      }
    } else {
      const initialView = getViewFromPath(window.location.pathname);
      const canonicalPath = getPathForView(initialView);
      if (window.location.pathname !== canonicalPath) {
        window.history.replaceState(
          window.history.state,
          '',
          buildViewUrl(initialView, {
            preserveSearch: window.location.search,
            preserveHash: window.location.hash,
          })
        );
      }
    }

    const handlePopState = () => {
      if (isMyMapsPath(window.location.pathname)) {
        if (user || auth.currentUser) {
          setIsMyMapsActive(true);
          setSelectedCustomMapId(getMyMapsEditorIdFromPath(window.location.pathname));
        } else {
          setIsMyMapsActive(false);
          setSelectedCustomMapId(null);
          window.history.replaceState(null, '', '/map');
          setViewState('map');
        }
        return;
      }
      setIsMyMapsActive(false);
      setSelectedCustomMapId(null);
      setViewState(getViewFromPath(window.location.pathname));
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [user]);

  const handleStartCreate = useCallback(() => {
    if (isEmailUnverified) {
      setAuthModalState({ open: true, mode: 'verify-email' });
      return;
    }
    setIsCreating(true);
    setEditingNote(null);
    setPlacementStep('editing_content');
    setDraftContent('');
    setDraftContentFormat('markdown');
    setDraftLanguage(resolveDefaultNoteLanguage());
    setDraftPrivacy('public');
    setDraftColor('#10b981');
    setDraftEmoji('📝');
    setDraftHasExpiration(false);
    setDraftExpirationDate('');
    setDraftGroup('');
    setDraftPublishToPublic(true);
    setDraftCustomMapIds([]);
    
    const initLoc = userLocation || (mapViewport
      ? { lat: mapViewport.lat, lng: mapViewport.lng } : FALLBACK_MAP_CENTER);
    setOriginalLocation(initLoc);
    setCandidateLocation(initLoc);
    updateView('map');
    logAnalyticsEvent('note_create_start');
  }, [isEmailUnverified, userLocation, mapViewport, updateView]);

  const openEditWithResolvedNote = useCallback((note: Note | null) => {
    setEditingNote(note);
    setIsCreating(false);
    if (note) {
      setSelectedNote(null);
      setCommentNote(null);
      setPlacementStep('editing_content');
      setDraftContent(note.content || '');
      setDraftContentFormat(note.contentFormat || 'plain');
      setDraftLanguage(note.language || resolveDefaultNoteLanguage());
      setDraftPrivacy(getEffectiveNotePrivacy(note) || 'public');
      setDraftColor(note.color || '#10b981');
      setDraftEmoji(note.emoji || '📝');
      const hasExp = note.expiresAt !== null && note.expiresAt !== undefined;
      setDraftHasExpiration(hasExp);
      setDraftExpirationDate(hasExp ? timestampToCalendarDate(note.expiresAt) : '');
      setDraftGroup(normalizeGroupName(note.group) || '');
      setDraftPublishToPublic(isNotePublishedToPublic(note));
      setDraftCustomMapIds(Array.isArray(note.customMapIds) ? note.customMapIds : []);
      
      const loc = note.location || FALLBACK_MAP_CENTER;
      setOriginalLocation(loc);
      setCandidateLocation(loc);
      updateView('map');
      logAnalyticsEvent('note_edit_start', { note_id: note.id });
    } else {
      setDraftHasExpiration(false);
      setDraftExpirationDate('');
      setDraftGroup('');
      setDraftPublishToPublic(true);
      setDraftCustomMapIds([]);
      setOriginalLocation(null);
      setCandidateLocation(null);
    }
  }, [updateView]);

  const handleEditNote = useCallback((note: Note | null) => {
    if (note && isEmailUnverified) {
      setAuthModalState({ open: true, mode: 'verify-email' });
      return;
    }
    if (note && note.isPartialBody && spatial?.enabled) {
      void spatial.ensureNoteDetail(note.id).then((fullNote) => {
        if (fullNote) {
          openEditWithResolvedNote(fullNote);
        }
      });
      return;
    }
    openEditWithResolvedNote(note);
  }, [isEmailUnverified, openEditWithResolvedNote, spatial]);

  const handleProceedToPlacement = useCallback(() => {
    const visibleLength = countVisibleCharacters(
      markdownToPlainText(draftContent, draftContentFormat)
    );
    const validation = validateContentLimits(
      visibleLength,
      draftContent,
      MAX_NOTE_LENGTH,
      MAX_NOTE_STORAGE_LENGTH
    );
    if (!validation.valid) return;
    const expValidation = validateExpirationDateInput(draftHasExpiration, draftExpirationDate);
    if (!expValidation.valid) return;
    const groupValidation = validateGroupName(draftGroup);
    if (!groupValidation.valid) return;
    setPlacementStep('placing_location');
    updateView('map');
    logAnalyticsEvent('note_placement_start', { privacy: draftPrivacy });
  }, [draftContent, draftContentFormat, draftPrivacy, draftHasExpiration, draftExpirationDate, draftGroup, updateView]);

  const handleReturnToEditor = useCallback(() => {
    setPlacementStep('editing_content');
  }, []);

  const handleConfirmPlacement = useCallback(async () => {
    if (!candidateLocation || !auth.currentUser) return;
    if (auth.currentUser.emailVerified === false) {
      setAuthModalState({ open: true, mode: 'verify-email' });
      return;
    }
    const visibleLength = countVisibleCharacters(
      markdownToPlainText(draftContent, draftContentFormat)
    );
    const validation = validateContentLimits(
      visibleLength,
      draftContent,
      MAX_NOTE_LENGTH,
      MAX_NOTE_STORAGE_LENGTH
    );
    if (!validation.valid) return;
    const expValidation = validateExpirationDateInput(draftHasExpiration, draftExpirationDate);
    if (!expValidation.valid) return;
    const groupValidation = validateGroupName(draftGroup);
    if (!groupValidation.valid) return;

    const resolvedGroup = resolveGroupSpelling(draftGroup, availableGroups);

    const expiresAtValue = expValidation.expiresAtDate
      ? Timestamp.fromDate(expValidation.expiresAtDate)
      : null;

    setIsSubmitting(true);
    try {
      await verifyProtectedAction('CREATE_NOTE');
      const saveAction = editingNote ? 'update' : 'create';
      logger.addBreadcrumb('notes', `Submitting note (${saveAction})`, {
        privacy: draftPrivacy,
        hasExpiration: draftHasExpiration,
      });

      await measureAsync(
        'note_save',
        async () => {
          const savedId = await saveNoteWithDestinations({
            user: auth.currentUser!,
            editingNote,
            content: draftContent,
            contentFormat: draftContentFormat,
            location: candidateLocation,
            privacy: draftPrivacy,
            publishToPublic: draftPublishToPublic,
            customMapIds: draftCustomMapIds,
            color: draftColor,
            emoji: draftEmoji,
            language: draftLanguage,
            group: resolvedGroup,
            availableGroups,
            expiresAt: expiresAtValue,
            allOwnerNotes: myNotes,
          });
          logAnalyticsEvent(editingNote ? 'note_update' : 'note_create', {
            note_id: savedId,
            privacy: draftPrivacy,
            has_expiration: draftHasExpiration,
          });
        },
        { action: saveAction, privacy: draftPrivacy }
      );

      setIsCreating(false);
      setEditingNote(null);
      setOriginalLocation(null);
      setCandidateLocation(null);
      setPlacementStep('editing_content');
      setDraftContent('');
      setDraftContentFormat('markdown');
      setDraftHasExpiration(false);
      setDraftExpirationDate('');
      setDraftGroup('');
      setDraftPublishToPublic(true);
      setDraftCustomMapIds([]);
    } catch (error) {
      try {
        handleFirestoreError(
          error,
          editingNote ? OperationType.UPDATE : OperationType.CREATE,
          editingNote ? `notes/${editingNote.id}` : 'notes'
        );
      } catch {
        // Logged and reported via handleFirestoreError; avoid unhandled rejection in async click handler
      }
    } finally {
      setIsSubmitting(false);
    }
  }, [candidateLocation, editingNote, draftContent, draftContentFormat, draftPrivacy, draftPublishToPublic, draftCustomMapIds, draftColor, draftEmoji, draftLanguage, draftHasExpiration, draftExpirationDate, draftGroup, availableGroups, myNotes]);

  const handleCancelNoteFlow = useCallback(() => {
    setIsCreating(false);
    setEditingNote(null);
    setOriginalLocation(null);
    setCandidateLocation(null);
    setPlacementStep('editing_content');
    setDraftContent('');
    setDraftContentFormat('markdown');
    setDraftHasExpiration(false);
    setDraftExpirationDate('');
    setDraftGroup('');
    setDraftPublishToPublic(true);
    setDraftCustomMapIds([]);
    logAnalyticsEvent('note_flow_cancel');
  }, []);

  const handleToggleTracking = useCallback((tracking: boolean) => {
    setIsTrackingLocation(tracking);
    logAnalyticsEvent('location_tracking_toggle', { enabled: tracking });
  }, []);

  const copyToClipboard = useCallback(async (id: string) => {
    try {
      const url = new URL(window.location.origin + window.location.pathname);
      url.searchParams.set('noteId', id);
      const copied = await copyTextToClipboard(url.toString());
      if (copied) {
        setCopyStatus(id);
        logAnalyticsEvent('share_note_link', { note_id: id });
        setTimeout(() => setCopyStatus(null), 2000);
      }
    } catch {
      // Never leak unhandled promise rejection from clipboard/share action
    }
  }, []);

  const handleSetView = useCallback((nextView: AppView) => {
    updateView(nextView);
  }, [updateView]);

  const handleFocusNote = useCallback((note: Note) => {
    updateView('map');
    setSelectedNote(note);
    setFocusNonce((prev) => prev + 1);
    setIsTrackingLocation(false);
    logAnalyticsEvent('note_view', { note_id: note.id, privacy: note.privacy, mode: 'anchor_list' });
  }, [updateView]);

  useEffect(() => {
    logAnalyticsEvent('screen_view', { firebase_screen: view, screen_name: view });
    logger.addBreadcrumb('navigation', `Screen viewed: ${view}`);
  }, [view]);

  useEffect(() => {
    if (!isAuthReady || hasHandledUrlNote.current) return;

    const urlParams = new URLSearchParams(window.location.search);
    const noteIdFromUrl = urlParams.get('noteId');

    let isCancelled = false;

    if (noteIdFromUrl) {
      logAnalyticsEvent('qr_scan', { note_id: noteIdFromUrl, source: 'url_param' });
      logAnalyticsEvent('note_view', { note_id: noteIdFromUrl, mode: 'url_param' });

      const targetNote =
        notes.find(n => n.id === noteIdFromUrl) ||
        myNotes.find(n => n.id === noteIdFromUrl);
      if (targetNote && !targetNote.isPartialBody) {
        setTimeout(() => {
          if (!isCancelled) {
            hasHandledUrlNote.current = true;
            setCommentNote(targetNote);
            setIsResolvingUrlNote(false);
          }
        }, 0);
      } else {
        // Even if we have other notes, this one isn't in the list
        // If not in the discovery list (e.g. Unlisted or out of range), try to fetch it directly
        (async () => {
          try {
            const [{ db: firestoreDb }, { doc, getDoc }] = await Promise.all([
              import('./firebase'),
              import('firebase/firestore'),
            ]);
            if (isCancelled) return;
            const docSnap = await getDoc(doc(firestoreDb, 'notes', noteIdFromUrl));
            if (isCancelled) return;
            if (docSnap.exists()) {
              const data = docSnap.data();
              const fetchedNote = {
                id: docSnap.id,
                ...data,
              } as Note;

              if (canUserAccessNote(fetchedNote, user?.uid, Date.now(), isAdmin)) {
                hasHandledUrlNote.current = true;
                setCommentNote(fetchedNote);
                return;
              }
            }
          } catch {
            // Silently fail if not found, chunk load fails, or no permission
            console.debug("Note from URL not accessible:", noteIdFromUrl);
          } finally {
            if (!isCancelled) {
              setIsResolvingUrlNote(false);
            }
          }
        })();
      }
    }

    return () => {
      isCancelled = true;
    };
  }, [notes, myNotes, isAuthReady, user?.uid, isAdmin]);

  // Wait for map tour targets to mount when replaying walkthrough from a non-map view
  useEffect(() => {
    if (!isPendingManualTour || view !== 'map') return;

    let cancelled = false;
    let rafId = 0;

    const tryStartTour = () => {
      if (cancelled) return;
      const app = appContentRef.current;
      const hasTargets = Boolean(
        app?.querySelector('[data-tour-target="views"]') &&
        app?.querySelector('[data-tour-target="location"]') &&
        app?.querySelector('[data-tour-target="groups"]') &&
        app?.querySelector('[data-tour-target="shareFilters"]') &&
        app?.querySelector('[data-tour-target="help"]')
      );

      if (hasTargets) {
        setManualTourState((prev) => ({
          ownerKey: identityKey,
          open: true,
          pendingMapMount: false,
          nonce: prev.nonce,
        }));
      } else {
        rafId = window.requestAnimationFrame(tryStartTour);
      }
    };

    rafId = window.requestAnimationFrame(tryStartTour);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [isPendingManualTour, view, identityKey]);

  // Coordinate automatic release announcement display (after walkthrough, role check, visibility, and blocking UI)
  const activeAnnouncement =
    resolvedAnnouncement.status === 'active' ? resolvedAnnouncement.announcement : null;
  const activeAnnouncementVersion = activeAnnouncement?.version ?? 0;
  const isGuestFirstVisit =
    !user && !isReturningGuestAtBoot && currentIdentityUiState.seenReleaseVersion === 0;
  const isEligibleForAutoRelease = Boolean(
    isConfirmedNonAdmin &&
    !flagsLoading &&
    activeAnnouncement &&
    currentIdentityUiState.seenReleaseVersion < activeAnnouncementVersion &&
    !showWelcomeTour &&
    !isPendingManualTour &&
    !isReleaseDialogOpen &&
    !hasBlockingInteraction
  );

  useEffect(() => {
    if (!isEligibleForAutoRelease || !activeAnnouncement) return;

    let cancelled = false;
    let rafId = 0;

    const scheduleOrBaseline = () => {
      if (cancelled || document.visibilityState !== 'visible') return;

      // Cancel any previously queued frame if visibility toggled rapidly
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }

      // Run in requestAnimationFrame so any just-closed WelcomeTour releases focus first
      rafId = window.requestAnimationFrame(() => {
        if (cancelled || document.visibilityState !== 'visible') return;

        // Re-check latest identity state so StrictMode/rapid updates remain strictly once-per-version
        const latestState = readIdentityUiState(currentUid);
        if (latestState.seenReleaseVersion >= activeAnnouncementVersion) return;

        if (isGuestFirstVisit) {
          // Preserve first-visit onboarding priority for genuinely new guests while baselining future versions
          setSeenReleaseVersionForIdentity(null, activeAnnouncementVersion);
          setIdentityUiState((prev) => ({
            scopeKey: identityKey,
            tourDismissed: prev.scopeKey === identityKey ? prev.tourDismissed : latestState.tourDismissed,
            seenReleaseVersion: activeAnnouncementVersion,
          }));
          return;
        }

        const previousFocus =
          typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;

        setSeenReleaseVersionForIdentity(currentUid, activeAnnouncementVersion);
        setIdentityUiState((prev) => ({
          scopeKey: identityKey,
          tourDismissed: prev.scopeKey === identityKey ? prev.tourDismissed : latestState.tourDismissed,
          seenReleaseVersion: activeAnnouncementVersion,
        }));
        setReleaseDialogState({
          ownerKey: identityKey,
          open: true,
          restoreFocusTo: previousFocus,
        });
      });
    };

    scheduleOrBaseline();
    document.addEventListener('visibilitychange', scheduleOrBaseline);
    return () => {
      cancelled = true;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      document.removeEventListener('visibilitychange', scheduleOrBaseline);
    };
  }, [
    isEligibleForAutoRelease,
    activeAnnouncement,
    activeAnnouncementVersion,
    isGuestFirstVisit,
    currentUid,
    identityKey,
  ]);

  const handleReplayTourFromHelp = useCallback(() => {
    if (!isConfirmedNonAdmin || isCreating || editingNote) return;
    setReleaseDialogState({ ownerKey: identityKey, open: false, restoreFocusTo: null });
    setContactDialogState({ ownerKey: identityKey, open: false, restoreFocusTo: null });

    if (view !== 'map') {
      setManualTourState((prev) => ({
        ownerKey: identityKey,
        open: false,
        pendingMapMount: true,
        nonce: prev.nonce + 1,
      }));
      updateView('map');
    } else {
      setManualTourState((prev) => ({
        ownerKey: identityKey,
        open: true,
        pendingMapMount: false,
        nonce: prev.nonce + 1,
      }));
    }
  }, [isConfirmedNonAdmin, isCreating, editingNote, identityKey, view, updateView]);

  const handleOpenReleaseNotesFromHelp = useCallback(
    (triggerEl?: HTMLElement | null) => {
      if (!isConfirmedNonAdmin || isCreating || editingNote) return;

      if (
        activeAnnouncement &&
        currentIdentityUiState.seenReleaseVersion < activeAnnouncement.version
      ) {
        setSeenReleaseVersionForIdentity(currentUid, activeAnnouncement.version);
        setIdentityUiState((prev) => ({
          scopeKey: identityKey,
          tourDismissed: prev.scopeKey === identityKey ? prev.tourDismissed : currentIdentityUiState.tourDismissed,
          seenReleaseVersion: activeAnnouncement.version,
        }));
      }

      setReleaseDialogState({
        ownerKey: identityKey,
        open: true,
        restoreFocusTo: triggerEl ?? null,
      });
    },
    [
      isConfirmedNonAdmin,
      isCreating,
      editingNote,
      activeAnnouncement,
      currentIdentityUiState,
      currentUid,
      identityKey,
    ]
  );

  const handleOpenContactFromHelp = useCallback(
    (triggerEl?: HTMLElement | null) => {
      if (!isConfirmedNonAdmin || isCreating || editingNote) return;
      setContactDialogState({
        ownerKey: identityKey,
        open: true,
        restoreFocusTo: triggerEl ?? null,
      });
    },
    [isConfirmedNonAdmin, isCreating, editingNote, identityKey]
  );

  const handleHelpMenuOpenChange = useCallback(
    (open: boolean) => {
      setHelpMenuOpenState({ ownerKey: identityKey, open });
    },
    [identityKey]
  );

  const handleLogin = useCallback(() => {
    setLoginError(null);
    setAuthModalState({
      open: true,
      mode: isEmailUnverified ? 'verify-email' : 'signin',
    });
  }, [isEmailUnverified]);

  const handleLogout = async () => {
    try {
      logAnalyticsEvent('logout');
      setAuthModalState({ open: false, mode: 'signin' });
      await auth.signOut();
    } catch (error) {
      console.error("Logout failed:", error);
    }
  };

  if (startingMap) {
    return waitingForLink ? <StartupScreen stage="link" /> :
      <StartupScreen stage="location" onSkip={skipInitialLocation} />;
  }
  const linkedLocation = hasUrlNoteParam ? commentNote?.location : undefined;
  return (
    <>
      <div ref={appContentRef} inert={showWelcomeTour} className="relative w-full h-[100dvh] bg-stone-50 font-sans overflow-hidden">
        {/* Main View */}
        <div className="absolute inset-0">
          {isMyMapsActive && user ? (
            <MyMapsView
              user={user}
              maps={customMaps}
              loading={customMapsLoading}
              error={customMapsError}
              ownerNotes={myNotes}
              publicNotes={mapNotesSource}
              availableGroups={availableGroups}
              limits={customMapLimits}
              monthlyLoads={customMapMonthlyLoads}
              isFeatureEnabled={isCustomMapsFeatureEnabled}
              selectedMapId={selectedCustomMapId}
              onSelectMapId={handleSelectCustomMapId}
              userLocation={userLocation}
              isEmailUnverified={isEmailUnverified}
              onRequestVerifyEmail={() => setAuthModalState({ open: true, mode: 'verify-email' })}
              isMapUnavailable={isMapUnavailable}
            />
          ) : view === 'map' ? (
            isMapUnavailable ? (
              <div
                data-testid="map-auth-fallback"
                className="flex items-center justify-center w-full h-full bg-stone-900 text-stone-100 p-6"
              >
                <div className="max-w-md w-full bg-stone-800/95 border border-stone-700 rounded-2xl p-6 shadow-2xl space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
                      <AlertTriangle className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-lg font-bold text-white">
                        {mapAuthFailureReason === 'InvalidAppCheckTokenMapError'
                          ? t(
                              'mapFallback.app_check_title',
                              'Firebase App Check blocked Maps API key verification'
                            )
                          : t(
                              'mapFallback.auth_failed_title',
                              'Google Maps failed to load or authorize'
                            )}
                      </h2>
                      <p className="text-xs text-stone-400">
                        {mapAuthFailureReason || 'AuthFailure'}
                      </p>
                    </div>
                  </div>
                  <p className="text-sm text-stone-300 leading-relaxed">
                    {mapAuthFailureReason === 'InvalidAppCheckTokenMapError'
                      ? t(
                          'mapFallback.app_check_desc',
                          'Google Maps rejected or did not receive a valid Firebase App Check token for this domain. Verify your reCAPTCHA site key matches Firebase App Check, includes this production domain, and that your Maps API key belongs to the same Google Cloud project.'
                        )
                      : t(
                          'mapFallback.auth_failed_desc',
                          'Google Maps rejected authentication for this session. Check browser console details, HTTP referrer restrictions, App Check enforcement, or clear cached service worker assets.'
                        )}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => window.location.reload()}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
                    >
                      {t('mapFallback.retry_map', 'Retry Map')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetView('anchor')}
                      className="px-4 py-2 bg-stone-700 hover:bg-stone-600 text-stone-100 text-sm font-medium rounded-xl transition-colors cursor-pointer"
                    >
                      {t('mapFallback.open_anchor_view', 'Open Nearby Notes')}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
            <Map
              defaultCenter={
                visibleSelectedNote?.location ||
                linkedLocation ||
                (sharedGeoArea ? { lat: sharedGeoArea.lat, lng: sharedGeoArea.lng } : null) ||
                userLocation ||
                FALLBACK_MAP_CENTER
              }
              defaultZoom={
                visibleSelectedNote?.location || linkedLocation
                  ? 17
                  : sharedGeoArea?.zoom ?? DEFAULT_USER_ZOOM
              }
              mapId={MAP_ID}
              clickableIcons={false}
              style={{ width: '100%', height: '100%' }}
              gestureHandling="greedy"
              disableDefaultUI
              internalUsageAttributionIds={["gmp_mcp_codeassist_v1_aistudio"]}
            >
              <MapController 
                isCreating={isCreating}
                editingNote={editingNote}
                placementStep={placementStep}
                userLocation={userLocation}
                candidateLocation={candidateLocation}
                setCandidateLocation={setCandidateLocation}
                isTrackingLocation={isTrackingLocation}
                selectedNote={visibleSelectedNote}
                focusNonce={focusNonce}
                hasInitiallyPositioned={hasInitiallyPositioned}
                onInitialPositionComplete={handleInitialPositionComplete}
                sharedGeoArea={linkedLocation ? null : sharedGeoArea}
                onViewportChange={handleMapViewportChange}
              />
              
              <MapOverlayErrorBoundary resetKey={view}>
                <MapMarkers 
                  user={user}
                  notes={filteredMapNotes}
                  userLocation={userLocation}
                  isCreating={isCreating}
                  editingNote={editingNote}
                  placementStep={placementStep}
                  draftLocation={candidateLocation}
                  draftColor={draftColor}
                  draftEmoji={draftEmoji}
                  selectedNote={visibleSelectedNote}
                  copyStatus={copyStatus}
                  setDraftLocation={setCandidateLocation}
                  setSelectedNote={setSelectedNote}
                  setEditingNote={handleEditNote}
                  copyToClipboard={copyToClipboard}
                  onGenerateQRCode={(id) => setQrCodeNoteId(id)}
                  onShowComments={setCommentNote}
                  onReportNote={setReportingNote}
                  isMapUnavailable={isMapUnavailable}
                  spatialClusterCells={areas.cells}
                  isSpatialClustersMode={showAreas}
                  isSpatialFilteredWithClusters={showAreas && areas.unfiltered}
                  spatialOffline={Boolean(spatial?.mapScope.offline)}
                  spatialFailed={Boolean(spatial && spatial.mapScope.failedCells > 0)}
                  onRetrySpatial={spatial ? () => void spatial.retryScope('map') : undefined}
                  onEnsureNoteDetail={spatial?.enabled ? spatial.ensureNoteDetail : undefined}
                />
              </MapOverlayErrorBoundary>
            </Map>
            )
          ) : view === 'ar' ? (
            <ARView 
              notes={arNotesSource} 
              userLocation={userLocation} 
              heading={heading} 
              user={user}
              setView={handleSetView}
              setEditingNote={handleEditNote}
              copyToClipboard={copyToClipboard}
              copyStatus={copyStatus}
              onShowComments={setCommentNote}
              onReportNote={setReportingNote}
            />
          ) : view === 'anchor' ? (
            <AnchorView 
              notes={nearbyNotesSource}
              myNotes={myNotes}
              userLocation={userLocation}
              user={user}
              setEditingNote={handleEditNote}
              onFocusNote={handleFocusNote}
              copyToClipboard={copyToClipboard}
              copyStatus={copyStatus}
              onGenerateQRCode={(id) => setQrCodeNoteId(id)}
              onShowComments={setCommentNote}
              onReportNote={setReportingNote}
              hasMoreMyNotes={hasMoreMyNotes}
              onLoadMoreMyNotes={onLoadMoreMyNotes}
            />
          ) : (
            <QRNotesView 
              notes={mapNotesSource}
              myNotes={myNotes}
              user={user}
              copyToClipboard={copyToClipboard}
              copyStatus={copyStatus}
              onShowComments={setCommentNote}
              onReportNote={setReportingNote}
            />
          )}
        </div>

        {(isCreating || editingNote) && placementStep === 'placing_location' && (
          <LocationPlacement 
            isCreating={isCreating}
            editingNote={editingNote}
            draftColor={draftColor}
            draftEmoji={draftEmoji}
            draftContent={draftContent}
            candidateLocation={candidateLocation}
            onEditNote={handleReturnToEditor}
            onConfirmLocation={handleConfirmPlacement}
            onCancel={handleCancelNoteFlow}
            isSubmitting={isSubmitting}
          />
        )}

        {!(isMyMapsActive && selectedCustomMapId) && (
          <NavigationUI 
            user={user}
            view={view}
            isTrackingLocation={isTrackingLocation}
            isPermissionDenied={isPermissionDenied}
            isCreating={isCreating}
            editingNote={editingNote}
            placementStep={placementStep}
            draftLocation={candidateLocation}
            draftColor={draftColor}
            draftEmoji={draftEmoji}
            draftContent={draftContent}
            draftContentFormat={draftContentFormat}
            draftLanguage={draftLanguage}
            draftPrivacy={draftPrivacy}
            draftHasExpiration={draftHasExpiration}
            draftExpirationDate={draftExpirationDate}
            draftGroup={draftGroup}
            availableGroups={availableGroups}
            draftPublishToPublic={draftPublishToPublic}
            draftCustomMapIds={draftCustomMapIds}
            customMaps={customMaps}
            maxNotesPerMap={customMapLimits.maxNotesPerMap}
            setView={handleSetView}
            setIsTrackingLocation={handleToggleTracking}
            onStartCreate={handleStartCreate}
            onCancelNoteFlow={handleCancelNoteFlow}
            setDraftColor={setDraftColor}
            setDraftEmoji={setDraftEmoji}
            setDraftContent={setDraftContent}
            setDraftContentFormat={setDraftContentFormat}
            setDraftLanguage={setDraftLanguage}
            setDraftPrivacy={setDraftPrivacy}
            setDraftHasExpiration={setDraftHasExpiration}
            setDraftExpirationDate={setDraftExpirationDate}
            setDraftGroup={setDraftGroup}
            setDraftPublishToPublic={setDraftPublishToPublic}
            setDraftCustomMapIds={setDraftCustomMapIds}
            onProceedToPlacement={handleProceedToPlacement}
            handleLogin={handleLogin}
            handleLogout={handleLogout}
            heading={heading}
            isAdmin={canOpenAdminHub}
            showHelpMenu={isConfirmedNonAdmin && !isCreating && !editingNote}
            onOpenAdmin={() => {
              logAnalyticsEvent('admin_view');
              setShowAdminHubState({ ownerKey: identityKey, open: true });
            }}
            onOpenCookieConsent={() => setIsCookieConsentOpen(true)}
            onReplayTour={handleReplayTourFromHelp}
            onOpenReleaseNotes={handleOpenReleaseNotesFromHelp}
            onOpenContact={handleOpenContactFromHelp}
            onHelpMenuOpenChange={handleHelpMenuOpenChange}
            onOpenShareFilters={() => setIsMapShareDialogOpen(true)}
            shareFiltersButtonRef={mapShareButtonRef}
            isSharedSession={isSharedSession}
            isMyMapsActive={isMyMapsActive}
            showMyMapsNav={Boolean(user)}
            onOpenMyMaps={handleOpenMyMaps}
          />
        )}

        {/* Map View Shared Filters Indicator */}
        {!isMyMapsActive && view === 'map' && isSharedSession && !isSharedSessionBannerDismissed && !sharedUrlError && !isCreating && !editingNote && (
          <div className="absolute bottom-28 left-1/2 -translate-x-1/2 z-20 px-4 max-w-sm w-full pointer-events-none flex justify-center">
            <div
              data-testid="map-shared-session-banner"
              className="pointer-events-auto inline-flex items-center gap-2.5 px-3.5 py-2 rounded-2xl bg-white/95 backdrop-blur-sm border border-teal-200 shadow-lg text-xs"
            >
              <Globe className="w-4 h-4 text-[#0d9488] shrink-0" aria-hidden="true" />
              <span className="font-bold text-[#081e2b]">
                {t('shareFilters.shared_session_banner', 'Shared filters active')}
              </span>
              <button
                type="button"
                onClick={exitSharedSession}
                data-testid="map-exit-shared-button"
                className="px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-[#0d9488] font-bold transition-colors"
              >
                {t('shareFilters.shared_session_exit', 'Exit shared filters')}
              </button>
              <button
                type="button"
                onClick={() => {
                  dismissSharedSessionBanner();
                  mapShareButtonRef.current?.focus();
                }}
                aria-label={t('shareFilters.shared_session_dismiss', 'Close shared filters notice')}
                className="inline-flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-lg text-stone-600 hover:bg-teal-50 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {user && !authModalState.open && !isCreating && !editingNote && !selectedCustomMapId &&
          (adminResult.failure || isEmailUnverified) && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 z-40 px-4 max-w-md w-full pointer-events-none flex flex-col items-center gap-2">
            {adminResult.failure && (
              <div className="pointer-events-auto flex items-center gap-2.5 px-3.5 py-2 rounded-2xl bg-amber-50 border border-amber-200 shadow-lg text-xs text-amber-950">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
                <p id="account-access-error" role="status" className="font-semibold">
                  {adminResult.failure === 'quota'
                    ? t('nav.access_quota')
                    : adminResult.failure === 'auth'
                      ? t('nav.access_auth', 'Your session could not be verified. Sign in again to restore account permissions.')
                      : adminResult.failure === 'permission-denied'
                        ? t('nav.access_permission_denied', 'Permission check was denied. Restricted controls remain locked.')
                        : t('nav.access_unavailable')}
                </p>
                {adminResult.retry && (
                  <button
                    type="button"
                    aria-describedby="account-access-error"
                    onClick={adminResult.retry}
                    className="px-3 min-h-9 rounded-lg bg-[#081e2b] text-white hover:bg-[#0e2a38] font-bold shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
                  >
                    {t('common.retry')}
                  </button>
                )}
              </div>
            )}
            {isEmailUnverified && (
              <div
                role="status"
                data-testid="unverified-email-banner"
                className="pointer-events-auto inline-flex items-center gap-2.5 px-3.5 py-2 rounded-2xl bg-amber-50/95 backdrop-blur-sm border border-amber-200 shadow-lg text-xs text-amber-950"
              >
                <MailCheck className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                <span className="font-semibold">{t('auth.verify_banner_text')}</span>
                <button
                  type="button"
                  onClick={() => setAuthModalState({ open: true, mode: 'verify-email' })}
                  data-testid="unverified-email-banner-button"
                  className="px-2.5 py-1 rounded-lg bg-[#081e2b] text-white hover:bg-[#0e2a38] font-bold transition-colors shrink-0"
                >
                  {t('auth.verify_banner_action')}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Shared URL Budget Exceeded Warning */}
        {sharedUrlBudgetExceeded && !sharedUrlError && (
          <div className="absolute top-24 left-1/2 -translate-x-1/2 w-full max-w-sm px-4 z-[65] pointer-events-none">
            <div
              role="alert"
              data-testid="shared-url-budget-warning"
              className="pointer-events-auto bg-amber-50 border border-amber-200 text-amber-950 p-3.5 rounded-2xl shadow-xl flex items-start gap-2.5 text-xs"
            >
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="font-semibold">
                {t('shareFilters.budget_error', {
                  budget: 1800,
                  defaultValue:
                    'This filter combination produces a URL larger than 1800 characters. Simplify your filters and try again.',
                })}
              </p>
            </div>
          </div>
        )}

        {/* Shared URL Decode Error Toast */}
        {sharedUrlError && (
          <div className="absolute top-24 left-1/2 -translate-x-1/2 w-full max-w-sm px-4 z-[70] pointer-events-none">
            <div
              role="alert"
              data-testid="shared-url-error-banner"
              className="pointer-events-auto bg-red-600 text-white p-4 rounded-2xl shadow-2xl flex items-start gap-3 text-xs"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="flex-1 min-w-0">
                <p className="font-bold">
                  {t('shareFilters.url_error_title', 'Invalid filter link')}
                </p>
                <p className="opacity-95 mt-1">
                  {(() => {
                    const messages: Record<FilterUrlDecodeErrorReason, string> = {
                      unsupported_version: t(
                        'shareFilters.url_error_unsupported_version',
                        'This shared filter link uses an unsupported version.'
                      ),
                      malformed_compressed_payload: t(
                        'shareFilters.url_error_malformed_compressed_payload',
                        'This compressed filter link is corrupted or incomplete.'
                      ),
                      decompressed_too_large: t(
                        'shareFilters.url_error_decompressed_too_large',
                        'This compressed filter link exceeded the safe size limit.'
                      ),
                      compression_unsupported: t(
                        'shareFilters.url_error_compression_unsupported',
                        'This browser does not support decoding compressed filter links.'
                      ),
                      invalid_parameter: t(
                        'shareFilters.url_error_invalid_parameter',
                        'Some parameters in this shared filter link are invalid or unsupported.'
                      ),
                      selection_limit_exceeded: t(
                        'shareFilters.url_error_selection_limit_exceeded',
                        "This shared filter link exceeds Spotheon's selection limits."
                      ),
                    };
                    return messages[sharedUrlError];
                  })()}
                </p>
              </div>
              <button
                type="button"
                onClick={dismissSharedUrlError}
                data-testid="dismiss-shared-url-error-button"
                aria-label={t('shareFilters.url_error_dismiss', 'Use my saved filters')}
                className="p-1.5 hover:bg-white/15 rounded-lg transition-colors shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Login Error Toast */}
        {loginError && (
          <div className="absolute top-24 left-1/2 -translate-x-1/2 w-full max-w-xs px-4 z-[70]">
            <div className="bg-red-600 text-white p-4 rounded-xl shadow-2xl flex items-start gap-3 text-sm">
              <div className="flex-1">
                <p className="font-bold">
                  {t('auth.error_generic_title', 'Authentication error')}
                </p>
                <p className="opacity-90 text-xs mt-1">{loginError}</p>
              </div>
              <button
                type="button"
                onClick={() => setLoginError(null)}
                aria-label={t('common.close', 'Close')}
                className="p-1 hover:bg-white/10 rounded-lg"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>

      <ShareFiltersDialog
        isOpen={isMapShareDialogOpen}
        onClose={() => setIsMapShareDialogOpen(false)}
        view="map"
        candidateGeoArea={mapCandidateGeoArea}
      />

      <QRCodeDisplay 
        noteId={qrCodeNoteId || ''} 
        isOpen={!!qrCodeNoteId} 
        onClose={() => setQrCodeNoteId(null)} 
      />
      <CommentsView
        note={commentNote}
        isOpen={!!commentNote}
        user={user}
        onClose={() => setCommentNote(null)}
        onEditNote={handleEditNote}
        onReportComment={(c) => setReportingComment(c)}
        onReportNote={(n) => setReportingNote(n)}
        onRequestVerifyEmail={() => setAuthModalState({ open: true, mode: 'verify-email' })}
      />
      <AuthModal
        isOpen={authModalState.open}
        initialMode={authModalState.mode}
        user={user}
        onClose={() => setAuthModalState((prev) => ({ ...prev, open: false }))}
        onUserProfileRefresh={onUserProfileRefresh}
      />
      <ReportModal
        note={reportingNote || (reportingComment ? commentNote : null)}
        comment={reportingComment}
        user={user}
        onClose={() => {
          setReportingNote(null);
          setReportingComment(null);
        }}
      />
      {showAdminHub && (
        <AdminDashboard
          user={user}
          onClose={() => setShowAdminHubState({ ownerKey: identityKey, open: false })}
          onFocusNote={(note) => {
            handleFocusNote(note);
            setShowAdminHubState({ ownerKey: identityKey, open: false });
          }}
        />
      )}
      <div hidden={showWelcomeTour}>
        <InstallPrompt />
      </div>
      <ConsentBanner 
        isOpenManually={isCookieConsentOpen} 
        onCloseManual={() => setIsCookieConsentOpen(false)} 
        onDecision={() => setHasDecidedConsent(true)}
      />
      {isConfirmedNonAdmin && !isCreating && !editingNote && (
        <ContactArea
          key={identityKey}
          isOpen={isContactOpen}
          onClose={() =>
            setContactDialogState((prev) => ({ ...prev, ownerKey: identityKey, open: false }))
          }
          restoreFocusTo={contactDialogState.restoreFocusTo}
        />
      )}
      {isConfirmedNonAdmin && (
        <ReleaseNotesDialog
          key={`${identityKey}-release`}
          isOpen={isReleaseDialogOpen}
          resolvedAnnouncement={resolvedAnnouncement}
          onClose={() =>
            setReleaseDialogState((prev) => ({ ...prev, ownerKey: identityKey, open: false }))
          }
          restoreFocusTo={releaseDialogState.restoreFocusTo}
        />
      )}
      {showWelcomeTour && (
        <WelcomeTour
          key={`${identityKey}-${manualTourState.nonce}`}
          appContentRef={appContentRef}
          isSignedIn={Boolean(user)}
          onDismiss={handleDismissTour}
        />
      )}
    </>
  );
}

function AppInner() {
  const [user, setUser] = useState<User | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [authRefreshTick, setAuthRefreshTick] = useState(0);
  const [activeView, setActiveView] = useState<AppView>(() => {
    if (typeof window !== 'undefined') {
      return getViewFromPath(window.location.pathname);
    }
    return 'map';
  });

  const { flags, loading: flagsLoading } = useFeatureFlags();
  const adminResult = useAdmin(user);
  const spatialEnabled = Boolean(!flagsLoading && flags.enableSpatialLoading);

  const isAppCheckConfigured = Boolean(
    (firebaseModule as { isAppCheckConfigured?: boolean }).isAppCheckConfigured
  );
  const fetchAppCheckTokenResult = (
    firebaseModule as {
      fetchAppCheckTokenResult?: () => Promise<{ token: string }>;
    }
  ).fetchAppCheckTokenResult;
  const fetchMapsAppCheckToken =
    (
      firebaseModule as {
        fetchMapsAppCheckToken?: () => Promise<{ token: string }>;
      }
    ).fetchMapsAppCheckToken || fetchAppCheckTokenResult;
  const getLastAppCheckError = (
    firebaseModule as {
      getLastAppCheckError?: () => { code?: string; message: string } | null;
    }
  ).getLastAppCheckError;

  const [isMapsAppCheckReady, setIsMapsAppCheckReady] = useState(false);
  const [isMapUnavailable, setIsMapUnavailable] = useState(false);
  const [mapAuthFailureReason, setMapAuthFailureReason] = useState<string | null>(null);
  const [embedMapId, setEmbedMapId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return getEmbedMapIdFromLocation(window.location.pathname, window.location.search);
  });
  const [mapWindow, setMapWindow] = useState<TileBounds | null>(null);
  const updateMapWindow = useCallback((bounds: TileBounds, zoom: number) => {
    setMapWindow(previous => mapQueryWindow(previous, bounds, zoom));
  }, []);
  const [radiusWindow, setRadiusWindow] = useState<TileBounds | null>(null);
  const updateRadiusWindow = useCallback((origin: SpatialCenter | null, meters: number) => {
    setRadiusWindow(previous => radiusQueryWindow(previous, origin, meters));
  }, []);
  const useBoundedMap = !spatialEnabled && activeView === 'map' && !embedMapId &&
    !(user && isMyMapsPath(window.location.pathname));

  const {
    notes,
    myNotes,
    refresh: refreshNotes,
    hasMoreMyNotes,
    loadMoreMyNotes,
  } = useNotes(user, isAuthReady, {
    pauseAll: flagsLoading || !hasValidKey,
    skipPublic: spatialEnabled,
    mapBounds: embedMapId || (user && isMyMapsPath(window.location.pathname)) ? undefined
      : useBoundedMap ? (isMapUnavailable ? null : mapWindow)
      : activeView === 'anchor' || activeView === 'ar' ? radiusWindow : null,
  });

  const installGmAuthFailureTap = useCallback(() => {
    if (typeof window === 'undefined') return;
    const win = window as unknown as {
      gm_authFailure?: (() => void) & { __spotheonWrapped?: boolean };
    };
    const current = win.gm_authFailure;
    if (current?.__spotheonWrapped) return;
    const wrapped = (() => {
      setIsMapUnavailable(true);
      setMapAuthFailureReason((prev) => prev || 'AuthFailure');
      if (typeof current === 'function') {
        current();
      }
    }) as (() => void) & { __spotheonWrapped?: boolean };
    wrapped.__spotheonWrapped = true;
    win.gm_authFailure = wrapped;
  }, []);

  // Detect Google Maps SDK fatal auth/App Check errors so marker overlays detach cleanly
  // without triggering AdvancedMarkerElement getRootNode teardown crashes.
  useEffect(() => {
    if (typeof window === 'undefined') return;

    installGmAuthFailureTap();

    const originalConsoleError = console.error;
    console.error = (...args: unknown[]) => {
      originalConsoleError(...args);
      const joined = args
        .map((item) =>
          typeof item === 'string'
            ? item
            : item instanceof Error
              ? item.message
              : String(item ?? '')
        )
        .join(' ');
      const matchedError = [
        'InvalidAppCheckTokenMapError',
        'InvalidKeyMapError',
        'RefererNotAllowedMapError',
        'ApiNotActivatedMapError',
        'ApiTargetBlockedMapError',
        'ApiProjectMapError',
      ].find((code) => joined.includes(code));

      if (matchedError) {
        window.setTimeout(() => {
          setMapAuthFailureReason(matchedError);
          setIsMapUnavailable(true);
        }, 0);
      }
    };

    return () => {
      if (console.error) {
        console.error = originalConsoleError;
      }
    };
  }, [installGmAuthFailureTap]);

  useEffect(() => {
    let previousUid: string | null | undefined;
    const unsubscribe = onAuthStateChanged(auth, (userProfile) => {
      const nextUid = userProfile?.uid ?? null;
      if (previousUid !== undefined && nextUid !== previousUid) {
        clearNoteTranslationCache('all');
      }
      previousUid = nextUid;
      setUser(userProfile);
      setIsAuthReady(true);
      if (userProfile && typeof window !== 'undefined' && typeof window.gtag === 'function') {
        window.gtag('set', 'user_properties', {
          user_id: userProfile.uid,
        });
      }
    });
    return unsubscribe;
  }, []);

  // Safety fallback so UI never deadlocks if Maps JS API load callback is delayed/blocked
  useEffect(() => {
    if (isMapsAppCheckReady) return;
    const timer = window.setTimeout(() => {
      if (isAppCheckConfigured && typeof fetchMapsAppCheckToken === 'function') {
        void attachMapsAppCheck(fetchMapsAppCheckToken);
      }
      setIsMapsAppCheckReady(true);
    }, 6500);
    return () => window.clearTimeout(timer);
  }, [isMapsAppCheckReady, isAppCheckConfigured, fetchMapsAppCheckToken]);

  const handleMapsApiLoad = useCallback(async () => {
    try {
      installGmAuthFailureTap();
      if (isAppCheckConfigured && typeof fetchMapsAppCheckToken === 'function') {
        // Always attach the App Check token fetcher unconditionally before <Map> mounts
        await attachMapsAppCheck(fetchMapsAppCheckToken);

        // Pre-warm the initial token (bounded) so the first Maps request has a valid token ready
        if (typeof fetchAppCheckTokenResult === 'function') {
          const initial = await Promise.race([
            fetchAppCheckTokenResult(),
            new Promise<{ token: string }>((resolve) =>
              window.setTimeout(() => resolve({ token: '' }), 4000)
            ),
          ]);
          if (!initial.token) {
            const appCheckErr = typeof getLastAppCheckError === 'function' ? getLastAppCheckError() : null;
            console.warn(
              'Google Maps App Check warmup token unavailable; Settings.fetchAppCheckToken remains attached for live requests.',
              appCheckErr ?? ''
            );
          }
        }
      }
    } catch (error) {
      console.warn('Google Maps App Check attachment skipped due to load error:', error);
    } finally {
      setIsMapsAppCheckReady(true);
    }
  }, [installGmAuthFailureTap, isAppCheckConfigured, fetchMapsAppCheckToken, fetchAppCheckTokenResult, getLastAppCheckError]);

  const handleMapsApiError = useCallback(() => {
    setMapAuthFailureReason((prev) => prev || 'MapsApiLoadError');
    setIsMapUnavailable(true);
    setIsMapsAppCheckReady(true);
  }, []);

  const handleUserProfileRefresh = useCallback(() => {
    setAuthRefreshTick((tick) => tick + 1);
    refreshNotes();
  }, [refreshNotes]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncEmbed = () => {
      setEmbedMapId(getEmbedMapIdFromLocation(window.location.pathname, window.location.search));
    };
    window.addEventListener('popstate', syncEmbed);
    return () => window.removeEventListener('popstate', syncEmbed);
  }, []);

  if (!hasValidKey) return <SplashScreen />;

  if (!isAuthReady || flagsLoading) {
    return <StartupScreen />;
  }

  return (
    <ErrorBoundary>
      <SpatialNotesProvider
        enabled={spatialEnabled}
        onRadiusTarget={updateRadiusWindow}
        mapActive={activeView === 'map' && !embedMapId && !isMapUnavailable}
        userUid={user?.uid ?? null}
        isAdmin={adminResult.isAdmin}
      >
        <AppRoutedBody
          user={user}
          adminResult={adminResult}
          isAuthReady={isAuthReady}
          notes={notes}
          myNotes={myNotes}
          refreshNotes={refreshNotes}
          hasMoreMyNotes={hasMoreMyNotes}
          onLoadMoreMyNotes={loadMoreMyNotes}
          activeView={activeView}
          onViewChange={setActiveView}
          onMapWindow={updateMapWindow}
          authRefreshTick={authRefreshTick}
          onUserProfileRefresh={handleUserProfileRefresh}
          isMapsAppCheckReady={isMapsAppCheckReady}
          isMapUnavailable={isMapUnavailable}
          mapAuthFailureReason={mapAuthFailureReason}
          embedMapId={embedMapId}
          spatialEnabled={spatialEnabled}
          onMapsApiLoad={handleMapsApiLoad}
          onMapsApiError={handleMapsApiError}
        />
      </SpatialNotesProvider>
    </ErrorBoundary>
  );
}

function AppRoutedBody({
  user,
  adminResult,
  isAuthReady,
  notes,
  myNotes,
  refreshNotes,
  hasMoreMyNotes,
  onLoadMoreMyNotes,
  activeView,
  onViewChange,
  onMapWindow,
  authRefreshTick,
  onUserProfileRefresh,
  isMapsAppCheckReady,
  isMapUnavailable,
  mapAuthFailureReason,
  embedMapId,
  spatialEnabled,
  onMapsApiLoad,
  onMapsApiError,
}: {
  user: User | null;
  adminResult: ReturnType<typeof useAdmin>;
  isAuthReady: boolean;
  notes: Note[];
  myNotes: Note[];
  refreshNotes: () => void;
  hasMoreMyNotes: boolean;
  onLoadMoreMyNotes: () => void;
  activeView: AppView;
  onViewChange: (view: AppView) => void;
  onMapWindow: (bounds: TileBounds, zoom: number) => void;
  authRefreshTick: number;
  onUserProfileRefresh: () => void;
  isMapsAppCheckReady: boolean;
  isMapUnavailable: boolean;
  mapAuthFailureReason: string | null;
  embedMapId: string | null;
  spatialEnabled: boolean;
  onMapsApiLoad: () => Promise<void>;
  onMapsApiError: () => void;
}) {
  const spatial = useSpatialNotesOptional();
  const groupFilterNotes = useMemo(() => {
    if (!spatialEnabled || !spatial?.enabled) {
      return notes;
    }
    const rawPublic =
      activeView === 'anchor'
        ? spatial.nearbyScope.notes
        : activeView === 'ar'
          ? spatial.arScope.notes
          : spatial.mapScope.notes;
    return partitionNotesForViewer(rawPublic, myNotes, user?.uid).activeNotes;
  }, [
    spatialEnabled,
    spatial?.enabled,
    spatial?.nearbyScope.notes,
    spatial?.arScope.notes,
    spatial?.mapScope.notes,
    activeView,
    myNotes,
    user?.uid,
    notes,
  ]);

  return (
    <APIProvider
      apiKey={API_KEY}
      version="weekly"
      onLoad={onMapsApiLoad}
      onError={onMapsApiError}
    >
      {isMapsAppCheckReady ? (
        embedMapId ? (
          <EmbedMapView
            mapId={embedMapId}
            currentUser={user}
            publicNotes={spatialEnabled ? undefined : notes}
            isMapUnavailable={isMapUnavailable}
          />
        ) : (
          <GroupFilterProvider notes={groupFilterNotes} myNotes={myNotes}>
            <AppShellInner
              user={user}
              adminResult={adminResult}
              isAuthReady={isAuthReady}
              notes={notes}
              myNotes={myNotes}
              refreshNotes={refreshNotes}
              hasMoreMyNotes={hasMoreMyNotes}
              onLoadMoreMyNotes={onLoadMoreMyNotes}
              onViewChange={onViewChange}
              onMapWindow={onMapWindow}
              authRefreshTick={authRefreshTick}
              onUserProfileRefresh={onUserProfileRefresh}
              isMapUnavailable={isMapUnavailable}
              mapAuthFailureReason={mapAuthFailureReason}
            />
          </GroupFilterProvider>
        )
      ) : (
        <StartupScreen stage="map" />
      )}
    </APIProvider>
  );
}

export default function App() {
  return (
    <FeatureFlagsBoundary>
      <AppInner />
    </FeatureFlagsBoundary>
  );
}

