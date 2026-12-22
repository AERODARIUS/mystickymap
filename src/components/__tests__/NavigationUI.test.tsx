import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { User } from 'firebase/auth';
import { Timestamp } from 'firebase/firestore';
import { NavigationUI } from '../NavigationUI';
import { Note } from '../../types';

vi.mock('../../firebase', () => ({
  db: { _mock: true },
  auth: {
    currentUser: {
      uid: 'user-123',
      displayName: 'Tester',
      emailVerified: true,
    },
  },
  handleFirestoreError: vi.fn(),
  OperationType: { CREATE: 'create', UPDATE: 'update', DELETE: 'delete', LIST: 'list', GET: 'get', WRITE: 'write' },
  serverTimestamp: () => ({ _type: 'serverTimestamp' }),
  logAnalyticsEvent: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => {
      const dict: Record<string, string> = {
        'nav.map_view': 'Vista de Mapa',
        'nav.ar_view': 'Vista AR',
        'nav.qr_notes': 'Notas QR',
        'nav.nearby_notes': 'Notas Cercanas',
        'nav.change_view': 'Cambiar Vista',
        'nav.login_prompt': 'Para crear notas, debes iniciar sesión.',
        'nav.login': 'Iniciar Sesión',
        'nav.logout': 'Cerrar Sesión',
        'nav.hide_login_prompt': 'Ocultar aviso de inicio de sesión',
        'nav.drop_note': 'Dejar una Nota',
      };
      return dict[key] || fallback || key;
    },
    i18n: { language: 'es' },
  }),
}));

vi.mock('../../hooks/useFeatureFlags', () => ({
  useFeatureFlags: () => ({
    flags: {
      enableARView: true,
      enableQRScanner: true,
    },
    loading: false,
  }),
}));

function renderNavigationUI(overrides: Partial<React.ComponentProps<typeof NavigationUI>> = {}) {
  const defaultProps: React.ComponentProps<typeof NavigationUI> = {
    user: null,
    view: 'map',
    isTrackingLocation: false,
    isPermissionDenied: false,
    isCreating: false,
    editingNote: null,
    placementStep: 'editing_content',
    draftLocation: null,
    draftColor: '#0d9488',
    draftEmoji: '📝',
    draftContent: '',
    draftContentFormat: 'markdown',
    draftLanguage: 'es',
    draftPrivacy: 'public',
    setView: vi.fn(),
    setIsTrackingLocation: vi.fn(),
    onStartCreate: vi.fn(),
    onCancelNoteFlow: vi.fn(),
    setDraftColor: vi.fn(),
    setDraftEmoji: vi.fn(),
    setDraftContent: vi.fn(),
    setDraftContentFormat: vi.fn(),
    setDraftLanguage: vi.fn(),
    setDraftPrivacy: vi.fn(),
    onProceedToPlacement: vi.fn(),
    handleLogin: vi.fn(),
    handleLogout: vi.fn(),
    heading: null,
    ...overrides,
  };

  return {
    ...render(<NavigationUI {...defaultProps} />),
    props: defaultProps,
  };
}

describe('NavigationUI user profile', () => {
  afterEach(cleanup);

  it('shows the signed-in profile alongside Help and removes it on logout', () => {
    const user = { uid: 'reader', displayName: 'Ada Chen', photoURL: 'https://example.com/ada.jpg' } as User;
    const { props, rerender } = renderNavigationUI({ user });
    expect(screen.getByText('Ada Chen')).toBeVisible();
    expect(screen.getByRole('presentation')).toHaveAttribute('src', user.photoURL);
    expect(screen.getByTestId('help-menu-trigger')).toBeVisible();
    expect(screen.queryByLabelText('Admin Panel')).not.toBeInTheDocument();

    rerender(<NavigationUI {...props} user={null} />);
    expect(screen.queryByText('Ada Chen')).not.toBeInTheDocument();
    expect(screen.queryByRole('presentation')).not.toBeInTheDocument();
  });

  it('keeps the admin panel accessible from the profile even if the photo fails', () => {
    const user = { uid: 'admin', displayName: 'Ada Chen', photoURL: 'https://example.com/missing.jpg' } as User;
    const onOpenAdmin = vi.fn();
    renderNavigationUI({ user, isAdmin: true, onOpenAdmin });
    const button = screen.getByRole('button', { name: 'Admin Panel' });
    expect(button).toHaveTextContent('Ada Chen');
    fireEvent.error(within(button).getByRole('presentation'));
    expect(within(button).getByText('AC')).toBeVisible();
    fireEvent.click(button);
    expect(onOpenAdmin).toHaveBeenCalledOnce();
  });

  it('uses a localized fallback without exposing the email when profile details are missing', () => {
    const user = { uid: 'reader', displayName: ' ', email: 'private@example.com' } as User;
    renderNavigationUI({ user });
    expect(screen.getByText('Explorer')).toBeVisible();
    expect(screen.getByText('E')).toBeVisible();
    expect(screen.queryByText(user.email!)).not.toBeInTheDocument();
  });
});

describe('NavigationUI login banner dismissal', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('shows login banner by default when logged out and hides top-right login button', () => {
    renderNavigationUI({ user: null });

    expect(screen.getByTestId('login-prompt-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('top-right-login-button')).not.toBeInTheDocument();
  });

  it('hides login banner on dismiss and shows top-right login button that triggers handleLogin', async () => {
    const handleLogin = vi.fn();
    renderNavigationUI({ user: null, handleLogin });

    fireEvent.click(screen.getByTestId('hide-login-prompt-button'));

    await waitFor(() => {
      expect(screen.queryByTestId('login-prompt-banner')).not.toBeInTheDocument();
    });
    const topRightLoginBtn = screen.getByTestId('top-right-login-button');
    expect(topRightLoginBtn).toBeInTheDocument();
    expect(window.localStorage.getItem('spotheon_login_banner_hidden')).toBe('true');

    fireEvent.click(topRightLoginBtn);
    expect(handleLogin).toHaveBeenCalledTimes(1);
  });

  it('remembers hidden preference on mount and keeps top-right login button visible', () => {
    window.localStorage.setItem('spotheon_login_banner_hidden', 'true');
    renderNavigationUI({ user: null });

    expect(screen.queryByTestId('login-prompt-banner')).not.toBeInTheDocument();
    expect(screen.getByTestId('top-right-login-button')).toBeInTheDocument();
  });

  it('shows logout button and hides login controls when user is authenticated', () => {
    window.localStorage.setItem('spotheon_login_banner_hidden', 'true');
    renderNavigationUI({ user: { uid: 'user-123' } as User });

    expect(screen.queryByTestId('login-prompt-banner')).not.toBeInTheDocument();
    expect(screen.queryByTestId('top-right-login-button')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Cerrar Sesión')).toBeInTheDocument();
  });

  it('renders NoteCreator in a full-screen mobile overlay with header close button when adding or editing a note', async () => {
    const onCancelNoteFlow = vi.fn();
    const { container, rerender, props } = renderNavigationUI({
      user: { uid: 'user-123' } as User,
      isCreating: true,
      placementStep: 'editing_content',
      draftContent: 'New mobile note',
      onCancelNoteFlow,
    });

    const topControls = container.querySelector('.top-6.left-6.right-6');
    expect(topControls).toHaveClass('z-30');

    const creator = await screen.findByTestId('note-creator-container', undefined, { timeout: 5_000 });
    expect(creator).toHaveClass('h-[100dvh]', 'w-full', 'flex', 'flex-col', 'sm:block', 'sm:h-auto');

    const overlayWrapper = screen.getByTestId('note-creator-overlay').parentElement as HTMLElement;
    expect(overlayWrapper).toHaveClass('fixed', 'inset-0', 'z-[90]', 'sm:z-40');

    const mobileCloseBtn = within(creator).getByRole('button', { name: 'Close' });
    expect(mobileCloseBtn).toHaveClass('sm:hidden', 'min-w-[44px]', 'min-h-[44px]');
    fireEvent.click(mobileCloseBtn);
    expect(onCancelNoteFlow).toHaveBeenCalledTimes(1);

    expect(within(creator).getByRole('button', { name: /Place Note/i })).toBeInTheDocument();

    // Switching to editing an existing note preserves the full-screen editor layout
    const existingNote: Note = {
      id: 'edit-mobile-1',
      type: 'text',
      content: 'Existing mobile note',
      contentFormat: 'plain',
      location: { lat: -34.9, lng: -56.16 },
      authorId: 'user-123',
      authorName: 'Tester',
      privacy: 'public',
      createdAt: Timestamp.fromMillis(1_700_000_000_000),
    };

    rerender(
      <NavigationUI
        {...props}
        isCreating={false}
        editingNote={existingNote}
        placementStep="editing_content"
        draftContent={existingNote.content || ''}
        draftContentFormat="plain"
      />
    );

    const editCreator = await screen.findByTestId('note-creator-container', undefined, { timeout: 5_000 });
    expect(editCreator).toHaveClass('h-[100dvh]', 'w-full', 'flex', 'flex-col');
    expect(within(editCreator).getByRole('heading', { name: 'creator.edit_note' })).toBeInTheDocument();
  });

  it('portals NoteCreator to document.body above top control buttons only on mobile (< 640px)', async () => {
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        matches: query === '(max-width: 639px)',
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: () => true,
      })),
    });

    try {
      const { container } = renderNavigationUI({
        user: { uid: 'user-123' } as User,
        isCreating: true,
        placementStep: 'editing_content',
        draftContent: 'Portaled mobile note',
      });

      const portalWrapper = await screen.findByTestId('note-creator-mobile-portal');
      expect(portalWrapper.parentElement).toBe(document.body);
      expect(portalWrapper).toHaveClass('fixed', 'inset-0', 'z-[90]');
      expect(container.contains(portalWrapper)).toBe(false);

      const topControls = container.querySelector('.top-6.left-6.right-6');
      expect(topControls).toHaveClass('z-30');
      expect(within(portalWrapper).getByTestId('note-creator-container')).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    }
  });
});
