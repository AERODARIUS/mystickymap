import React, { Suspense, lazy, useState, useMemo, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { Camera, Map, Locate, LocateOff, LogIn, LogOut, Compass, Plus, X, Notebook, ChevronDown, QrCode, Cookie, CircleHelp, Sparkles, Mail, Share2, Layers } from 'lucide-react';
import { User } from 'firebase/auth';
import { useTranslation } from 'react-i18next';
import { useFeatureFlags } from '../hooks/useFeatureFlags';
import { useIsSmallScreen } from '../hooks/useIsSmallScreen';
import { ContentFormat, CustomMap, Note, NotePrivacy } from '../types';
import { AppView } from '../lib/viewRouting';
import { Logo } from './Logo';
import { NoteFiltersControl } from './NearbyFiltersSheet';

const NoteCreator = lazy(() => import('./NoteCreator').then((m) => ({ default: m.NoteCreator })));

function UserAvatar({ name, photoURL }: { name: string; photoURL: string | null }) {
  const [failed, setFailed] = useState(false);
  if (photoURL && !failed) {
    return (
      <img
        src={photoURL}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="size-8 shrink-0 rounded-full object-cover"
      />
    );
  }

  const initials = name.split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('');
  return (
    <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-teal-100 text-xs font-black uppercase text-teal-800">
      {initials}
    </span>
  );
}

interface NavigationUIProps {
  user: User | null;
  view: AppView;
  isTrackingLocation: boolean;
  isPermissionDenied: boolean;
  isCreating: boolean;
  editingNote: Note | null;
  placementStep: 'editing_content' | 'placing_location';
  draftLocation: { lat: number; lng: number } | null;
  draftColor: string;
  draftEmoji: string;
  draftContent: string;
  draftContentFormat: ContentFormat;
  draftLanguage: string;
  draftPrivacy: NotePrivacy;
  draftHasExpiration?: boolean;
  draftExpirationDate?: string;
  draftGroup?: string;
  availableGroups?: string[];
  draftPublishToPublic?: boolean;
  draftCustomMapIds?: string[];
  customMaps?: CustomMap[];
  maxNotesPerMap?: number;
  setView: (view: AppView) => void;
  setIsTrackingLocation: (tracking: boolean) => void;
  onStartCreate: () => void;
  onCancelNoteFlow: () => void;
  setDraftColor: (color: string) => void;
  setDraftEmoji: (emoji: string) => void;
  setDraftContent: (content: string) => void;
  setDraftContentFormat: (format: ContentFormat) => void;
  setDraftLanguage: (lang: string) => void;
  setDraftPrivacy: (privacy: NotePrivacy) => void;
  setDraftHasExpiration?: (hasExpiration: boolean) => void;
  setDraftExpirationDate?: (date: string) => void;
  setDraftGroup?: (group: string) => void;
  setDraftPublishToPublic?: (publish: boolean) => void;
  setDraftCustomMapIds?: (mapIds: string[]) => void;
  onProceedToPlacement: () => void;
  handleLogin: () => void;
  handleLogout: () => void;
  heading: number | null;
  isAdmin?: boolean;
  showHelpMenu?: boolean;
  onOpenAdmin?: () => void;
  onOpenCookieConsent?: () => void;
  onReplayTour?: () => void;
  onOpenReleaseNotes?: (triggerEl?: HTMLElement | null) => void;
  onOpenContact?: (triggerEl?: HTMLElement | null) => void;
  onHelpMenuOpenChange?: (isOpen: boolean) => void;
  onOpenShareFilters?: () => void;
  shareFiltersButtonRef?: React.Ref<HTMLButtonElement>;
  isSharedSession?: boolean;
  isMyMapsActive?: boolean;
  showMyMapsNav?: boolean;
  onOpenMyMaps?: () => void;
}

export const NavigationUI = ({
  user,
  view,
  isTrackingLocation,
  isPermissionDenied,
  isCreating,
  editingNote,
  placementStep,
  draftLocation,
  draftColor,
  draftEmoji,
  draftContent,
  draftContentFormat,
  draftLanguage,
  draftPrivacy,
  draftHasExpiration,
  draftExpirationDate,
  draftGroup,
  availableGroups,
  draftPublishToPublic,
  draftCustomMapIds,
  customMaps,
  maxNotesPerMap,
  setView,
  setIsTrackingLocation,
  onStartCreate,
  onCancelNoteFlow,
  setDraftColor,
  setDraftEmoji,
  setDraftContent,
  setDraftContentFormat,
  setDraftLanguage,
  setDraftPrivacy,
  setDraftHasExpiration,
  setDraftExpirationDate,
  setDraftGroup,
  setDraftPublishToPublic,
  setDraftCustomMapIds,
  onProceedToPlacement,
  handleLogin,
  handleLogout,
  heading,
  isAdmin,
  showHelpMenu,
  onOpenAdmin,
  onOpenCookieConsent,
  onReplayTour,
  onOpenReleaseNotes,
  onOpenContact,
  onHelpMenuOpenChange,
  onOpenShareFilters,
  shareFiltersButtonRef,
  isSharedSession = false,
  isMyMapsActive = false,
  showMyMapsNav = false,
  onOpenMyMaps,
}: NavigationUIProps) => {
  const { t } = useTranslation();
  const { flags } = useFeatureFlags();
  const isSmallScreen = useIsSmallScreen();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const identityKey = user?.uid ?? 'guest';
  const canShowHelpMenu = showHelpMenu ?? !isAdmin;
  const [helpMenuState, setHelpMenuState] = useState<{ ownerKey: string; open: boolean }>({
    ownerKey: identityKey,
    open: false,
  });
  const isHelpMenuOpen = canShowHelpMenu && helpMenuState.ownerKey === identityKey && helpMenuState.open;
  const helpMenuContainerRef = useRef<HTMLDivElement>(null);
  const helpButtonRef = useRef<HTMLButtonElement>(null);
  const focusFirstItemRafRef = useRef<number | null>(null);
  const helpMenuId = useId();
  const [showLocationDeniedPrompt, setShowLocationDeniedPrompt] = useState(false);
  const [isLoginPromptHidden, setIsLoginPromptHidden] = useState(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem('spotheon_login_banner_hidden') === 'true';
    } catch {
      return false;
    }
  });

  const cancelPendingMenuFocus = () => {
    if (focusFirstItemRafRef.current !== null) {
      window.cancelAnimationFrame(focusFirstItemRafRef.current);
      focusFirstItemRafRef.current = null;
    }
  };

  const setHelpMenuOpen = (open: boolean) => {
    if (!open) cancelPendingMenuFocus();
    setHelpMenuState({ ownerKey: identityKey, open });
  };

  useEffect(() => {
    onHelpMenuOpenChange?.(isHelpMenuOpen);
  }, [isHelpMenuOpen, onHelpMenuOpenChange]);

  useEffect(() => {
    return () => cancelPendingMenuFocus();
  }, []);

  useEffect(() => {
    if (!isHelpMenuOpen) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (target && helpMenuContainerRef.current && !helpMenuContainerRef.current.contains(target)) {
        cancelPendingMenuFocus();
        setHelpMenuState({ ownerKey: identityKey, open: false });
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancelPendingMenuFocus();
        setHelpMenuState({ ownerKey: identityKey, open: false });
        helpButtonRef.current?.focus({ preventScroll: true });
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isHelpMenuOpen, identityKey]);

  const handleHelpMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    );
    if (items.length === 0) return;

    const activeIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = items[(activeIndex + 1) % items.length];
      next?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const prev = items[(activeIndex - 1 + items.length) % items.length];
      prev?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  const handleHideLoginPrompt = () => {
    setIsLoginPromptHidden(true);
    try {
      window.localStorage.setItem('spotheon_login_banner_hidden', 'true');
    } catch {
      // Ignore storage errors in restricted environments
    }
  };

  const viewOptions = useMemo(() => {
    const options: Array<{ id: AppView; label: string; icon: React.ElementType }> = [
      { id: 'map', label: t('nav.map_view'), icon: Map },
    ];

    if (flags.enableARView) {
      options.push({ id: 'ar', label: t('nav.ar_view'), icon: Camera });
    }

    if (flags.enableQRScanner) {
      options.push({ id: 'qr', label: t('nav.qr_notes'), icon: QrCode });
    }

    options.push({ id: 'anchor', label: t('nav.nearby_notes'), icon: Notebook });

    return options;
  }, [t, flags.enableARView, flags.enableQRScanner]);

  const isEditingNoteContent = Boolean((isCreating || editingNote) && placementStep === 'editing_content');
  const canShowMapFilters = !isMyMapsActive && view === 'map' && !isCreating && !editingNote;
  const displayName = user?.displayName?.trim() || t('common.explorer', 'Explorer');
  const profileClass = `flex min-w-0 items-center gap-2 rounded-2xl border py-1.5 pl-1.5 pr-3 shadow-lg ${
    canShowMapFilters ? 'max-[520px]:absolute max-[520px]:right-0 max-[520px]:top-full max-[520px]:mt-2' : ''
  }`;
  const profile = user && (
    <>
      <UserAvatar key={user.photoURL} name={displayName} photoURL={user.photoURL} />
      <bdi className="max-w-40 truncate text-xs font-bold" title={isAdmin ? undefined : displayName}>{displayName}</bdi>
    </>
  );

  const noteCreatorContent = (
    <motion.div
      key="note-creator"
      data-testid="note-creator-overlay"
      initial={{ y: '100%', opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: '100%', opacity: 0 }}
      className="pointer-events-auto h-full sm:h-auto"
    >
      <div className="hidden sm:flex justify-end mb-4">
        <button
          type="button"
          onClick={onCancelNoteFlow}
          className="p-3 bg-white text-stone-900 rounded-full shadow-xl border border-stone-100 hover:bg-stone-50 transition-colors"
          title={t('common.cancel', 'Cancel')}
          aria-label={t('common.cancel', 'Cancel')}
        >
          <X className="w-6 h-6" />
        </button>
      </div>
      <Suspense
        fallback={
          <div className="bg-white h-full sm:h-auto p-6 sm:rounded-t-3xl sm:shadow-2xl sm:border-t sm:border-stone-100 flex items-center justify-center text-xs text-stone-400">
            {t('nav.loading_editor', 'Loading editor...')}
          </div>
        }
      >
        <NoteCreator
          key={editingNote ? editingNote.id : 'new-note'}
          draftLocation={draftLocation}
          color={draftColor}
          setColor={setDraftColor}
          emoji={draftEmoji}
          setEmoji={setDraftEmoji}
          editingNote={editingNote}
          content={draftContent}
          setContent={setDraftContent}
          contentFormat={draftContentFormat}
          setContentFormat={setDraftContentFormat}
          language={draftLanguage}
          setLanguage={setDraftLanguage}
          privacy={draftPrivacy}
          setPrivacy={setDraftPrivacy}
          hasExpiration={draftHasExpiration}
          setHasExpiration={setDraftHasExpiration}
          expirationDate={draftExpirationDate}
          setExpirationDate={setDraftExpirationDate}
          group={draftGroup}
          setGroup={setDraftGroup}
          availableGroups={availableGroups}
          publishToPublic={draftPublishToPublic}
          setPublishToPublic={setDraftPublishToPublic}
          selectedCustomMapIds={draftCustomMapIds}
          setSelectedCustomMapIds={setDraftCustomMapIds}
          customMaps={customMaps}
          maxNotesPerMap={maxNotesPerMap}
          onProceedToPlacement={onProceedToPlacement}
          onCancel={onCancelNoteFlow}
        />
      </Suspense>
    </motion.div>
  );

  return (
    <>
      {/* Top Buttons */}
      <div className="absolute top-6 left-6 right-6 max-sm:left-2 max-sm:right-2 z-30 flex gap-1 sm:gap-2 justify-between items-start pointer-events-none">
        <div className="flex shrink-0 gap-1 sm:gap-2 pointer-events-auto max-[360px]:[&>button]:px-2">
          {/* View Selector Menu */}
          <div className="relative">
            <button 
              onClick={() => setIsMenuOpen(!isMenuOpen)}
              className="px-2 sm:pr-4 py-2 bg-white text-stone-600 rounded-2xl shadow-lg border border-stone-100 hover:bg-stone-50 transition-all font-bold flex items-center gap-2"
              title={t('nav.change_view')}
              data-tour-target="views"
            >
              <Logo variant="icon" className="w-8 h-8" />
              <span className="text-xs font-black uppercase tracking-tight hidden sm:inline">
                {isMyMapsActive
                  ? t('nav.my_maps', 'My Maps')
                  : viewOptions.find(opt => opt.id === view)?.label}
              </span>
              <ChevronDown className={`w-4 h-4 max-[380px]:hidden transition-transform ${isMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            <AnimatePresence>
              {isMenuOpen && (
                <motion.div 
                  initial={{ opacity: 0, y: 10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.95 }}
                  className="absolute top-full left-0 mt-2 w-48 bg-white rounded-2xl shadow-2xl border border-stone-100 overflow-hidden z-50 py-1"
                >
                  {viewOptions.map((opt) => (
                    <button
                      key={opt.id}
                      onClick={() => {
                        setView(opt.id);
                        setIsMenuOpen(false);
                      }}
                      aria-current={!isMyMapsActive && view === opt.id ? 'page' : undefined}
                      className={`w-full px-4 py-3 flex items-center gap-3 hover:bg-[#f0fdfa] transition-colors ${
                        !isMyMapsActive && view === opt.id ? 'text-[#0d9488] bg-[#f0fdfa] font-black' : 'text-stone-600'
                      }`}
                    >
                      <opt.icon className="w-4 h-4 text-[#0d9488]" />
                      <span className="text-xs font-bold">{opt.label}</span>
                    </button>
                  ))}
                  {user && showMyMapsNav && onOpenMyMaps && (
                    <button
                      type="button"
                      data-testid="nav-my-maps-button"
                      onClick={() => {
                        onOpenMyMaps();
                        setIsMenuOpen(false);
                      }}
                      aria-current={isMyMapsActive ? 'page' : undefined}
                      className={`w-full px-4 py-3 flex items-center gap-3 hover:bg-[#f0fdfa] transition-colors ${
                        isMyMapsActive ? 'text-[#0d9488] bg-[#f0fdfa] font-black' : 'text-stone-600'
                      }`}
                    >
                      <Layers className="w-4 h-4 text-[#0d9488]" />
                      <span className="text-xs font-bold">{t('nav.my_maps', 'My Maps')}</span>
                    </button>
                  )}
                  <div className="border-t border-stone-100 my-1" />
                  <button
                    onClick={() => {
                      setIsMenuOpen(false);
                      onOpenCookieConsent?.();
                    }}
                    className="w-full px-4 py-2.5 flex items-center gap-3 hover:bg-[#f0fdfa] transition-colors text-stone-600"
                  >
                    <Cookie className="w-4 h-4 text-[#0d9488]" />
                    <span className="text-xs font-bold">{t('consent.manage_cookies', 'Cookie Preferences')}</span>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <button 
            type="button"
            data-tour-target="location"
            aria-label={t('tour.location.title')}
            aria-pressed={isTrackingLocation}
            onClick={() => {
              if (!isTrackingLocation && isPermissionDenied) {
                setShowLocationDeniedPrompt(true);
                setTimeout(() => setShowLocationDeniedPrompt(false), 5000);
              } else {
                setIsTrackingLocation(!isTrackingLocation);
              }
            }}
            className={`p-3 rounded-2xl shadow-lg border transition-all font-bold flex items-center gap-2 ${
              isTrackingLocation ? 'bg-white text-[#0d9488] border-teal-100/50 shadow-teal-900/5' : 'bg-stone-100 text-stone-400 border-stone-200'
            }`}
          >
            {isTrackingLocation ? <Locate className="w-5 h-5" /> : <LocateOff className="w-5 h-5" />}
          </button>

          {canShowMapFilters && <NoteFiltersControl variant="map" user={user} />}
          {canShowMapFilters && onOpenShareFilters && (
            <button
              ref={shareFiltersButtonRef}
              type="button"
              onClick={onOpenShareFilters}
              data-testid="map-share-filters-button"
              data-tour-target="shareFilters"
              aria-label={t('shareFilters.button', 'Share filters')}
              title={t('shareFilters.button', 'Share filters')}
              className={`relative p-3 rounded-2xl shadow-lg border transition-all flex items-center justify-center ${
                isSharedSession
                  ? 'bg-teal-50 text-[#0d9488] border-teal-200 hover:bg-teal-100'
                  : 'bg-white text-stone-600 border-stone-100 hover:bg-stone-50'
              }`}
            >
              <Share2 className="w-5 h-5" aria-hidden="true" />
              {isSharedSession && (
                <span
                  aria-hidden="true"
                  className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#0d9488]"
                />
              )}
            </button>
          )}
        </div>

        <div className="flex min-w-0 gap-1 sm:gap-2 pointer-events-auto">
          {user && (isAdmin ? (
            <button
              type="button"
              onClick={onOpenAdmin}
              className={`${profileClass} bg-stone-900 text-white border-stone-800 hover:bg-stone-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700`}
              aria-label={t('nav.admin_panel', 'Admin Panel')}
              title={`${displayName} · ${t('nav.admin_panel', 'Admin Panel')}`}
            >
              {profile}
            </button>
          ) : (
            <div className={`${profileClass} bg-white text-stone-700 border-stone-100`}>
              {profile}
            </div>
          ))}
          {canShowHelpMenu && (
            <div ref={helpMenuContainerRef} className="relative">
              <button
                ref={helpButtonRef}
                type="button"
                id={`${helpMenuId}-trigger`}
                data-testid="help-menu-trigger"
                data-tour-target="help"
                aria-label={t('help.button', 'Help')}
                title={t('help.button', 'Help')}
                aria-haspopup="menu"
                aria-expanded={isHelpMenuOpen}
                aria-controls={isHelpMenuOpen ? helpMenuId : undefined}
                onClick={(event) => {
                  const nextOpen = !isHelpMenuOpen;
                  setIsMenuOpen(false);
                  setHelpMenuOpen(nextOpen);
                  if (nextOpen && event.detail === 0) {
                    cancelPendingMenuFocus();
                    focusFirstItemRafRef.current = window.requestAnimationFrame(() => {
                      focusFirstItemRafRef.current = null;
                      helpMenuContainerRef.current
                        ?.querySelector<HTMLButtonElement>('[role="menuitem"]')
                        ?.focus();
                    });
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown' && !isHelpMenuOpen) {
                    event.preventDefault();
                    setIsMenuOpen(false);
                    setHelpMenuOpen(true);
                    cancelPendingMenuFocus();
                    focusFirstItemRafRef.current = window.requestAnimationFrame(() => {
                      focusFirstItemRafRef.current = null;
                      helpMenuContainerRef.current
                        ?.querySelector<HTMLButtonElement>('[role="menuitem"]')
                        ?.focus();
                    });
                  }
                }}
                className="p-3 bg-white text-stone-600 rounded-2xl shadow-lg border border-stone-100 hover:bg-stone-50 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
              >
                <CircleHelp className="w-5 h-5" aria-hidden="true" />
              </button>

              <AnimatePresence>
                {isHelpMenuOpen && (
                  <motion.div
                    id={helpMenuId}
                    role="menu"
                    aria-label={t('help.menu_label', 'Help menu')}
                    initial={{ opacity: 0, y: 10, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 10, scale: 0.95 }}
                    onKeyDown={handleHelpMenuKeyDown}
                    className="absolute top-full right-0 mt-2 w-56 max-w-[calc(100vw-3rem)] bg-white rounded-2xl shadow-2xl border border-stone-100 overflow-hidden z-50 py-1"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setHelpMenuOpen(false);
                        onReplayTour?.();
                      }}
                      className="w-full px-4 py-3 flex items-center gap-3 hover:bg-[#f0fdfa] focus-visible:bg-[#f0fdfa] focus-visible:outline-none transition-colors text-stone-700 text-left"
                    >
                      <Compass className="w-4 h-4 text-[#0d9488] shrink-0" aria-hidden="true" />
                      <span className="text-xs font-bold">{t('help.replay_tour', 'Replay walkthrough')}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setHelpMenuOpen(false);
                        onOpenReleaseNotes?.(helpButtonRef.current);
                      }}
                      className="w-full px-4 py-3 flex items-center gap-3 hover:bg-[#f0fdfa] focus-visible:bg-[#f0fdfa] focus-visible:outline-none transition-colors text-stone-700 text-left"
                    >
                      <Sparkles className="w-4 h-4 text-[#0d9488] shrink-0" aria-hidden="true" />
                      <span className="text-xs font-bold">{t('help.whats_new', 'What’s new')}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setHelpMenuOpen(false);
                        onOpenContact?.(helpButtonRef.current);
                      }}
                      className="w-full px-4 py-3 flex items-center gap-3 hover:bg-[#f0fdfa] focus-visible:bg-[#f0fdfa] focus-visible:outline-none transition-colors text-stone-700 text-left"
                    >
                      <Mail className="w-4 h-4 text-[#0d9488] shrink-0" aria-hidden="true" />
                      <span className="text-xs font-bold">{t('help.contact_us', 'Contact us')}</span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
          {user ? (
            <button 
              type="button"
              onClick={handleLogout}
              className="p-3 max-[360px]:px-2 bg-white text-stone-600 rounded-2xl shadow-lg border border-stone-100 hover:bg-stone-50 transition-all"
              title={t('nav.logout')}
              aria-label={t('nav.logout')}
            >
              <LogOut className="w-5 h-5" />
            </button>
          ) : isLoginPromptHidden ? (
            <button
              type="button"
              onClick={handleLogin}
              data-testid="top-right-login-button"
              data-tour-target="signIn"
              className="px-3.5 py-3 bg-white text-stone-700 rounded-2xl shadow-lg border border-stone-100 hover:bg-stone-50 transition-all font-bold flex items-center gap-2"
              title={t('nav.login')}
              aria-label={t('nav.login')}
            >
              <LogIn className="w-5 h-5 text-[#0d9488]" />
              <span className="text-xs font-black uppercase tracking-tight">{t('nav.login')}</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Location Denied Prompt */}
      <AnimatePresence>
        {showLocationDeniedPrompt && (
          <motion.div 
            initial={{ opacity: 0, y: -20, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={{ opacity: 0, y: -20, x: '-50%' }}
            className="absolute top-24 left-1/2 w-full max-w-sm px-6 z-[60] pointer-events-none"
          >
            <div className="bg-red-600 text-white p-4 rounded-2xl shadow-2xl pointer-events-auto flex items-center gap-3">
              <LocateOff className="w-6 h-6 shrink-0" />
              <div>
                <p className="text-xs font-bold leading-tight">
                  {t('nav.location_denied_title', 'Location access denied')}
                </p>
                <p className="text-[10px] opacity-90 mt-0.5">
                  {t(
                    'nav.location_denied_desc',
                    'Please enable location permissions in your browser settings to use auto-positioning.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowLocationDeniedPrompt(false)}
                aria-label={t('common.close', 'Close')}
                className="ml-auto p-1 hover:bg-white/10 rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Login Prompt */}
      <AnimatePresence>
        {!user && !isLoginPromptHidden && (
          <motion.div
            key="login-prompt-banner"
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="absolute top-24 left-6 right-6 z-20 flex justify-center pointer-events-none"
          >
            <div
              data-testid="login-prompt-banner"
              className="max-w-sm w-full bg-amber-50 border border-amber-200 p-4 rounded-2xl flex items-center justify-between gap-2 shadow-lg pointer-events-auto"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2 bg-amber-100 rounded-full text-amber-600 shrink-0">
                  <Compass className="w-4 h-4" />
                </div>
                <p className="text-xs font-semibold text-amber-900">{t('nav.login_prompt')}</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button 
                  type="button"
                  onClick={handleLogin}
                  data-tour-target="signIn"
                  className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-[10px] font-black uppercase hover:bg-amber-700 transition-colors"
                >
                  {t('nav.login')}
                </button>
                <button
                  type="button"
                  onClick={handleHideLoginPrompt}
                  data-testid="hide-login-prompt-button"
                  className="p-1.5 text-amber-700/70 hover:text-amber-900 hover:bg-amber-100 rounded-lg transition-colors"
                  title={t('nav.hide_login_prompt')}
                  aria-label={t('nav.hide_login_prompt')}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile Full-Screen Portaled Note Creator */}
      {isSmallScreen && isEditingNoteContent && (
        typeof document !== 'undefined'
          ? createPortal(
              <div data-testid="note-creator-mobile-portal" className="fixed inset-0 z-[90] pointer-events-none">
                <AnimatePresence mode="wait">{noteCreatorContent}</AnimatePresence>
              </div>,
              document.body
            )
          : (
            <div data-testid="note-creator-mobile-portal" className="fixed inset-0 z-[90] pointer-events-none">
              <AnimatePresence mode="wait">{noteCreatorContent}</AnimatePresence>
            </div>
          )
      )}

      {/* Bottom Controls / Note Creator */}
      <div
        className={
          isEditingNoteContent
            ? 'fixed inset-0 z-[90] sm:absolute sm:inset-auto sm:bottom-10 sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-md sm:px-6 sm:z-40 pointer-events-none'
            : 'absolute bottom-10 left-1/2 -translate-x-1/2 w-full max-w-md px-6 pointer-events-none z-40'
        }
      >
        <AnimatePresence mode="wait">
          {!isSmallScreen && isEditingNoteContent ? (
            noteCreatorContent
          ) : (!isCreating && !editingNote && user && view !== 'qr' && !isMyMapsActive) ? (
            <motion.div 
              key="drop-note-btn"
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.8, opacity: 0 }}
              className="flex justify-center pointer-events-auto"
            >
              <button 
                type="button"
                onClick={onStartCreate}
                data-tour-target="create"
                className="group flex items-center gap-3 px-8 py-4 bg-[#081e2b] hover:bg-[#0e2a38] text-white rounded-full shadow-2xl transition-all hover:scale-105 active:scale-95 border border-[#0d9488]/30"
              >
                <Plus className="w-6 h-6 text-[#00a88f] group-hover:rotate-90 transition-transform" />
                <span className="font-extrabold tracking-wide">{t('nav.drop_note')}</span>
              </button>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      {/* AR View Heading Indicator */}
      {view === 'ar' && (
        <div className="absolute top-24 left-1/2 -translate-x-1/2 pointer-events-none">
          <div className="w-48 h-1 bg-white/20 rounded-full overflow-hidden">
            <motion.div 
              className="h-full bg-[#00a88f]"
              animate={{ x: heading ? (heading / 360) * 100 - 50 : 0 }}
              transition={{ type: 'spring', stiffness: 50 }}
            />
          </div>
        </div>
      )}
    </>
  );
};
