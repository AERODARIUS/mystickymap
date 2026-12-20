import '@testing-library/jest-dom/vitest';
import React, { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { User } from 'firebase/auth';

const {
  getDocMock,
  signOutMock,
  fetchAndActivateMock,
  ensureInitializedMock,
  getValueMock,
  sendContactCallableMock,
  remoteConfigMock,
} = vi.hoisted(() => ({
  getDocMock: vi.fn(),
  signOutMock: vi.fn(),
  fetchAndActivateMock: vi.fn(),
  ensureInitializedMock: vi.fn(),
  getValueMock: vi.fn(),
  sendContactCallableMock: vi.fn(),
  remoteConfigMock: {
    defaultConfig: {} as Record<string, string | number | boolean>,
    settings: { minimumFetchIntervalMillis: 3600000 },
  },
}));

let rcValues: Record<string, string | number | boolean> = {};

function setRemoteConfigAnnouncement(payload: unknown, source: 'remote' | 'default' | 'static' = 'remote') {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
  rcValues.release_announcement = serialized;
  rcValues.__announcementSource = source;
}

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore');
  return {
    ...actual,
    doc: (_db: unknown, collection: string, id: string) => ({ path: `${collection}/${id}` }),
    getDoc: (...args: unknown[]) => getDocMock(...args),
    getDocFromServer: (...args: unknown[]) => getDocMock(...args),
  };
});

vi.mock('firebase/functions', () => ({
  getFunctions: () => ({ _mockFunctions: true }),
  httpsCallable: () => (...args: unknown[]) => sendContactCallableMock(...args),
}));

vi.mock('../../firebase', () => ({
  db: { _mock: true },
  auth: {
    currentUser: null,
    signOut: (...args: unknown[]) => signOutMock(...args),
  },
  googleProvider: {},
  signInWithPopup: vi.fn(),
  onAuthStateChanged: vi.fn(() => () => {}),
  remoteConfig: remoteConfigMock,
  fetchAndActivate: (...args: unknown[]) => fetchAndActivateMock(...args),
  ensureInitialized: (...args: unknown[]) => ensureInitializedMock(...args),
  getValue: (...args: unknown[]) => getValueMock(...args),
  handleFirestoreError: vi.fn(),
  OperationType: { CREATE: 'create', UPDATE: 'update', DELETE: 'delete', LIST: 'list', GET: 'get', WRITE: 'write' },
  serverTimestamp: () => ({ _type: 'serverTimestamp' }),
  logAnalyticsEvent: vi.fn(),
}));

vi.mock('@vis.gl/react-google-maps', () => ({
  APIProvider: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  Map: ({ children }: { children?: React.ReactNode }) => <div data-testid="map-view-canvas">{children}</div>,
  useMap: () => null,
}));

vi.mock('../MapController', () => ({ MapController: () => null }));
vi.mock('../MapMarkers', () => ({ MapMarkers: () => null }));
vi.mock('../ARView', () => ({ ARView: () => <div data-testid="ar-view-screen">AR</div> }));
vi.mock('../AnchorView', () => ({ AnchorView: () => <div data-testid="list-view-screen">Nearby Notes</div> }));
vi.mock('../QRNotesView', () => ({ QRNotesView: () => <div data-testid="qr-view-screen">QR</div> }));
vi.mock('../QRCodeDisplay', () => ({ QRCodeDisplay: () => null }));
vi.mock('../InstallPrompt', () => ({ InstallPrompt: () => null }));
vi.mock('../CommentsView', () => ({
  CommentsView: ({ note, isOpen, onClose }: { note: { id: string } | null; isOpen: boolean; onClose: () => void }) =>
    isOpen && note ? (
      <div role="dialog" aria-label="Comments">
        <span>Shared note {note.id}</span>
        <button type="button" onClick={onClose}>Close note</button>
      </div>
    ) : null,
}));
vi.mock('../ReportModal', () => ({ ReportModal: () => null }));
vi.mock('../AdminDashboard', () => ({
  AdminDashboard: ({ onClose }: { onClose: () => void }) => (
    <div role="dialog" aria-label="Admin Hub">
      <button type="button" onClick={onClose}>Close admin</button>
    </div>
  ),
}));
vi.mock('../../hooks/useLocation', () => ({
  useLocation: () => ({
    userLocation: null,
    heading: null,
    isPermissionDenied: false,
    isLocationUnavailable: false,
  }),
}));

import '../../i18n';
import i18n from '../../i18n';
import { AppShell } from '../../App';
import { GroupFilterProvider } from '../../context/GroupFilterContext';
import { CONSENT_STORAGE_KEY } from '../../lib/consent';
import {
  resetIdentityUiMemoryStorageForTest,
  setSeenReleaseVersionForIdentity,
  setTourDismissedForIdentity,
} from '../../lib/identityUiState';

function setVisibilityState(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
}

function renderShell(
  user: User | null,
  options: { path?: string; strictMode?: boolean; notes?: unknown[] } = {}
) {
  const path = options.path ?? '/map';
  window.history.replaceState(null, '', path);
  const notes = (options.notes ?? []) as never[];

  const tree = (
    <GroupFilterProvider notes={notes} myNotes={[]}>
      <AppShell
        user={user}
        isAuthReady={true}
        notes={notes}
        myNotes={[]}
        refreshNotes={vi.fn()}
      />
    </GroupFilterProvider>
  );

  return render(options.strictMode ? <StrictMode>{tree}</StrictMode> : tree);
}

function rerenderShell(
  rerender: (ui: React.ReactElement) => void,
  user: User | null,
  options: { strictMode?: boolean } = {}
) {
  const tree = (
    <GroupFilterProvider notes={[]} myNotes={[]}>
      <AppShell
        user={user}
        isAuthReady={true}
        notes={[]}
        myNotes={[]}
        refreshNotes={vi.fn()}
      />
    </GroupFilterProvider>
  );
  rerender(options.strictMode ? <StrictMode>{tree}</StrictMode> : tree);
}

describe('Help menu, Remote Config announcements, and account-switching regressions', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetIdentityUiMemoryStorageForTest();
    vi.clearAllMocks();
    setVisibilityState('visible');
    await i18n.changeLanguage('en');

    rcValues = {
      enable_audio_notes: true,
      enable_ar_view: true,
      enable_qr_scanner: true,
      enable_emoji_pins: true,
      max_note_length: 1000,
      highlight_note_color: '#10b981',
      enable_moderation: true,
      enable_admin_hub: true,
      risk_score_threshold: 40,
    };

    setRemoteConfigAnnouncement({
      enabled: true,
      version: 2,
      minBuild: 1,
      changes: {
        en: ['You can now replay the walkthrough from Help.'],
        es: ['Ahora podés volver a ver el recorrido desde Ayuda.'],
        pt: ['Agora você pode rever o tutorial em Ajuda.'],
        fr: ['Vous pouvez maintenant relancer la visite guidée depuis l’aide.'],
      },
    });

    fetchAndActivateMock.mockResolvedValue(true);
    ensureInitializedMock.mockResolvedValue(undefined);
    getValueMock.mockImplementation((_rc: unknown, key: string) => ({
      asBoolean: () => Boolean(rcValues[key]),
      asNumber: () => Number(rcValues[key]),
      asString: () => String(rcValues[key] ?? ''),
      getSource: () => 'remote',
    }));
    signOutMock.mockResolvedValue(undefined);
    sendContactCallableMock.mockResolvedValue({ data: { ok: true } });

    getDocMock.mockImplementation((ref: { path: string }) => {
      if (ref.path.startsWith('admins/admin')) {
        return Promise.resolve({ exists: () => true });
      }
      return Promise.resolve({ exists: () => false });
    });
  });

  afterEach(() => {
    cleanup();
    setVisibilityState('visible');
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('supports A -> sign out -> B -> A without reloading, keeps per-UID history, isolates contact drafts, and keeps admin experience exclusive', async () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ analytics: false, marketing: false }));
    setTourDismissedForIdentity('user-a');

    const userA = { uid: 'user-a', displayName: 'User A' } as User;
    const userB = { uid: 'user-b', displayName: 'User B' } as User;
    const adminUser = { uid: 'admin-1', displayName: 'Admin' } as User;

    const { rerender } = renderShell(userA);

    // User A sees v2 announcement automatically once; outside clicks must not dismiss it
    const dialogA = await screen.findByRole('dialog', { name: 'What’s new in Spotheon' });
    expect(within(dialogA).getByText('You can now replay the walkthrough from Help.')).toBeInTheDocument();
    fireEvent.click(dialogA);
    expect(screen.getByRole('dialog', { name: 'What’s new in Spotheon' })).toBeInTheDocument();
    fireEvent.click(within(dialogA).getByRole('button', { name: 'Got it' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Standalone floating contact button is removed; Contact opens from Help
    expect(screen.queryByTitle('Contact')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('help-menu-trigger'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Contact us' }));
    const contactDialogA = screen.getByRole('dialog', { name: 'Contact' });
    fireEvent.change(within(contactDialogA).getByLabelText('Message'), {
      target: { value: 'Secret draft from user A' },
    });

    // User A signs out while Contact dialog has an unsent draft
    fireEvent.click(screen.getByLabelText('Logout'));
    expect(signOutMock).toHaveBeenCalledTimes(1);
    rerenderShell(rerender, null);

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Contact' })).not.toBeInTheDocument();
    });

    // User B signs in without reloading; B is due for walkthrough AND v2 announcement
    rerenderShell(rerender, userB);

    // Walkthrough opens first; announcement must wait
    const tourDialog = await screen.findByRole('dialog', { name: 'Welcome to Spotheon' });
    expect(screen.queryByRole('dialog', { name: 'What’s new in Spotheon' })).not.toBeInTheDocument();

    // Advance and complete walkthrough
    for (let i = 0; i < 6; i++) {
      fireEvent.click(within(tourDialog).getByRole('button', { name: 'Next' }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    // After walkthrough closes and releases focus, B sees v2 announcement once with focus on Done button
    const dialogB = await screen.findByRole('dialog', { name: 'What’s new in Spotheon' });
    expect(within(dialogB).getByRole('button', { name: 'Got it' })).toHaveFocus();
    fireEvent.click(within(dialogB).getByRole('button', { name: 'Got it' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // B opens Contact from Help: no leaked draft from A
    fireEvent.click(screen.getByTestId('help-menu-trigger'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Contact us' }));
    const contactDialogB = screen.getByRole('dialog', { name: 'Contact' });
    expect(within(contactDialogB).getByLabelText('Message')).toHaveValue('');
    fireEvent.click(within(contactDialogB).getByRole('button', { name: 'Close contact form' }));

    // A signs back in: A's announcement and tour remain dismissed
    rerenderShell(rerender, userA);
    await waitFor(() => {
      expect(screen.getByTestId('help-menu-trigger')).toBeInTheDocument();
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Admin signs in on the same browser: only Admin Panel button, no Help/tour/announcement/contact
    rerenderShell(rerender, adminUser);
    await waitFor(() => {
      expect(screen.getByLabelText('Admin Panel')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('help-menu-trigger')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('releases queued announcement exactly once on early walkthrough Skip/Escape and when announcement arrives while tour is open', async () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ analytics: false, marketing: false }));

    let resolveFetch!: (v: boolean) => void;
    fetchAndActivateMock.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolveFetch = resolve;
        })
    );

    const userC = { uid: 'user-c' } as User;
    renderShell(userC);

    // Tour opens immediately while Remote Config is still pending
    const tourDialog = await screen.findByRole('dialog', { name: 'Welcome to Spotheon' });
    expect(screen.queryByRole('dialog', { name: 'What’s new in Spotheon' })).not.toBeInTheDocument();

    // Remote Config resolves while walkthrough is open
    await act(async () => {
      resolveFetch(true);
    });
    expect(screen.queryByRole('dialog', { name: 'What’s new in Spotheon' })).not.toBeInTheDocument();

    // Skip walkthrough early with Escape
    fireEvent.keyDown(tourDialog, { key: 'Escape' });

    const releaseDialog = await screen.findByRole('dialog', { name: 'What’s new in Spotheon' });
    expect(within(releaseDialog).getByRole('button', { name: 'Got it' })).toHaveFocus();

    fireEvent.click(within(releaseDialog).getByRole('button', { name: 'Got it' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('does not open or consume announcement while tab is hidden, handles StrictMode without double-opening, and restores focus', async () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ analytics: false, marketing: false }));
    setTourDismissedForIdentity('user-strict');
    setVisibilityState('hidden');

    renderShell({ uid: 'user-strict' } as User, { strictMode: true });

    await waitFor(() => {
      expect(fetchAndActivateMock).toHaveBeenCalled();
    });
    // Still hidden -> must not open or consume
    expect(screen.queryByRole('dialog', { name: 'What’s new in Spotheon' })).not.toBeInTheDocument();
    expect(window.localStorage.getItem('spotheon_seen_release_uid_user-strict')).toBeNull();

    // Tab becomes visible -> opens once
    setVisibilityState('visible');
    fireEvent(document, new Event('visibilitychange'));

    const dialog = await screen.findByRole('dialog', { name: 'What’s new in Spotheon' });
    expect(screen.getAllByRole('dialog', { name: 'What’s new in Spotheon' })).toHaveLength(1);
    expect(window.localStorage.getItem('spotheon_seen_release_uid_user-strict')).toBe('2');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Got it' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('keeps controls hidden during a quota outage and restores the admin panel on a successful retry', async () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ analytics: false, marketing: false }));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let finishRetry!: (snap: { exists: () => boolean }) => void;
    getDocMock
      .mockRejectedValueOnce({ code: 'resource-exhausted' })
      .mockImplementationOnce(() => new Promise((resolve) => { finishRetry = resolve; }));

    renderShell({ uid: 'admin-quota' } as User);
    expect(await screen.findByText(/reached a database resource limit/)).toBeInTheDocument();
    expect(getDocMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Admin Panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('help-menu-trigger')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(getDocMock).toHaveBeenLastCalledWith({ path: 'admins/admin-quota' });
    await waitFor(() => expect(getDocMock).toHaveBeenCalledTimes(2));
    expect(screen.queryByLabelText('Admin Panel')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    await act(async () => finishRetry({ exists: () => true }));

    expect(screen.queryByText(/reached a database resource limit/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('help-menu-trigger')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Admin Panel' }));
    expect(screen.getByRole('dialog', { name: 'Admin Hub' })).toBeInTheDocument();
    errorSpy.mockRestore();
  });

  it('protects against unresolved/slow/failed role checks and admin with enableAdminHub disabled', async () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ analytics: false, marketing: false }));

    let resolveSlowUser!: (snap: { exists: () => boolean }) => void;
    let resolveAdmin!: (snap: { exists: () => boolean }) => void;

    getDocMock.mockImplementation((ref: { path: string }) => {
      if (ref.path === 'admins/slow-user') {
        return new Promise((resolve) => {
          resolveSlowUser = resolve;
        });
      }
      if (ref.path === 'admins/admin-pending') {
        return new Promise((resolve) => {
          resolveAdmin = resolve;
        });
      }
      if (ref.path === 'admins/fail-admin') {
        return Promise.reject(new Error('firestore down'));
      }
      return Promise.resolve({ exists: () => false });
    });

    const { rerender } = renderShell({ uid: 'slow-user' } as User);

    // Map stays usable while role is loading; Help/tour/announcement/admin must NOT appear
    expect(screen.getByTestId('map-view-canvas')).toBeInTheDocument();
    expect(screen.queryByTestId('help-menu-trigger')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Admin Panel')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Switch to admin-pending while slow-user is still pending
    rerenderShell(rerender, { uid: 'admin-pending' } as User);
    await act(async () => {
      resolveSlowUser({ exists: () => false });
    });
    // Late slow-user resolution must NOT expose Help or tour to admin-pending
    expect(screen.queryByTestId('help-menu-trigger')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Now admin-pending resolves as admin
    await act(async () => {
      resolveAdmin({ exists: () => true });
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Admin Panel')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('help-menu-trigger')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Failed role check must NOT expose user-only UI
    vi.spyOn(console, 'error').mockImplementation(() => {});
    rerenderShell(rerender, { uid: 'fail-admin' } as User);
    await waitFor(() => {
      expect(getDocMock).toHaveBeenCalledWith({ path: 'admins/fail-admin' });
    });
    expect(await screen.findByText(/couldn't verify your permissions/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Admin Panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('help-menu-trigger')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Admin with enableAdminHub disabled stays admin and does NOT fall through to Help menu
    cleanup();
    rcValues.enable_admin_hub = false;
    getDocMock.mockImplementation((ref: { path: string }) =>
      Promise.resolve({ exists: () => ref.path === 'admins/admin-no-hub' })
    );
    renderShell({ uid: 'admin-no-hub' } as User);
    await waitFor(() => {
      expect(fetchAndActivateMock).toHaveBeenCalled();
    });
    expect(screen.queryByLabelText('Admin Panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('help-menu-trigger')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('replays walkthrough from a non-map view, replays announcements, marks queued announcement seen when read manually, and submits ContactArea callable', async () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ analytics: false, marketing: false }));
    const user = { uid: 'replay-user' } as User;
    setTourDismissedForIdentity('replay-user');
    setSeenReleaseVersionForIdentity('replay-user', 2);

    renderShell(user, { path: '/list' });
    await waitFor(() => {
      expect(screen.getByTestId('list-view-screen')).toBeInTheDocument();
      expect(screen.getByTestId('help-menu-trigger')).toBeInTheDocument();
    });

    // Keyboard open Help menu and Escape closes with focus restoration
    const helpBtn = screen.getByTestId('help-menu-trigger');
    helpBtn.focus();
    fireEvent.click(helpBtn, { detail: 0 });
    expect(screen.getByRole('menu', { name: 'Help menu' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });
    expect(helpBtn).toHaveFocus();

    // Replay walkthrough from /list: switches to /map, waits for targets, starts at step 1
    fireEvent.click(helpBtn);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Replay walkthrough' }));

    const tour = await screen.findByRole('dialog', { name: 'Welcome to Spotheon' });
    expect(screen.getByTestId('map-view-canvas')).toBeInTheDocument();
    expect(within(tour).getByText('1 of 7')).toBeInTheDocument();
    fireEvent.click(within(tour).getByRole('button', { name: 'Skip tour' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Replay "What's new" after dismissal
    fireEvent.click(screen.getByTestId('help-menu-trigger'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'What’s new' }));
    const releaseDialog = screen.getByRole('dialog', { name: 'What’s new in Spotheon' });
    expect(within(releaseDialog).getByText('You can now replay the walkthrough from Help.')).toBeInTheDocument();
    fireEvent.click(within(releaseDialog).getByRole('button', { name: 'Got it' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByTestId('help-menu-trigger')).toHaveFocus();
    });

    // Open Contact from Help and submit via sendContactMessage callable
    fireEvent.click(screen.getByTestId('help-menu-trigger'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Contact us' }));
    const contactDialog = screen.getByRole('dialog', { name: 'Contact' });
    fireEvent.change(within(contactDialog).getByLabelText('Your email'), {
      target: { value: 'explorer@example.com' },
    });
    fireEvent.change(within(contactDialog).getByLabelText('Message'), {
      target: { value: 'Hello from Help menu' },
    });
    fireEvent.click(within(contactDialog).getByRole('button', { name: 'Send message' }));

    await waitFor(() => {
      expect(sendContactCallableMock).toHaveBeenCalledWith({
        name: '',
        email: 'explorer@example.com',
        message: 'Hello from Help menu',
        website: '',
      });
    });
    expect(within(contactDialog).getByText('Your message was sent.')).toBeInTheDocument();
  });

  it('marks a queued announcement as seen if the user opens What’s new manually first', async () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ analytics: false, marketing: false }));
    setTourDismissedForIdentity('manual-read-user');

    renderShell({ uid: 'manual-read-user' } as User, { path: '/list' });
    // Before rAF auto-opens, user clicks Help -> What's new manually
    const helpBtn = await screen.findByTestId('help-menu-trigger');
    fireEvent.click(helpBtn);
    fireEvent.click(screen.getByRole('menuitem', { name: 'What’s new' }));

    const dialog = screen.getByRole('dialog', { name: 'What’s new in Spotheon' });
    expect(window.localStorage.getItem('spotheon_seen_release_uid_manual-read-user')).toBe('2');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Got it' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('handles same-version edits, version bumps, disabled/incompatible payloads, plain text rendering, and offline cached Remote Config', async () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ analytics: false, marketing: false }));
    const user = { uid: 'rc-user' } as User;
    setTourDismissedForIdentity('rc-user');
    setSeenReleaseVersionForIdentity('rc-user', 2);

    // 1. Same-version edit: v2 wording changed, must NOT auto-open, but manual replay shows updated plain text
    setRemoteConfigAnnouncement({
      enabled: true,
      version: 2,
      minBuild: 1,
      changes: {
        en: ['Updated wording **not bold** <script>alert(1)</script>'],
      },
    });
    const { unmount } = renderShell(user);
    await waitFor(() => expect(fetchAndActivateMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 40));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('help-menu-trigger'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'What’s new' }));
    expect(
      screen.getByText('Updated wording **not bold** <script>alert(1)</script>')
    ).toBeInTheDocument();
    unmount();

    // 2. Version bump to 3: auto-opens and advances seen version to 3
    setRemoteConfigAnnouncement({
      enabled: true,
      version: 3,
      minBuild: 1,
      changes: { en: ['Version 3 is live'] },
    });
    const run2 = renderShell(user);
    const v3Dialog = await screen.findByRole('dialog', { name: 'What’s new in Spotheon' });
    expect(within(v3Dialog).getByText('Version 3 is live')).toBeInTheDocument();
    expect(window.localStorage.getItem('spotheon_seen_release_uid_rc-user')).toBe('3');
    run2.unmount();

    // 3. Disabled announcement: withdraws from auto and manual (empty state) and does not advance seen version
    setRemoteConfigAnnouncement({
      enabled: false,
      version: 4,
      minBuild: 1,
      changes: { en: ['Withdrawn'] },
    });
    const run3 = renderShell(user);
    await waitFor(() => expect(fetchAndActivateMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 40));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('help-menu-trigger'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'What’s new' }));
    expect(screen.getByText('There are no new announcements right now.')).toBeInTheDocument();
    expect(window.localStorage.getItem('spotheon_seen_release_uid_rc-user')).toBe('3');
    run3.unmount();

    // 4. Incompatible announcement (minBuild: 2): does not auto-open, shows empty state, does not advance seen version
    setRemoteConfigAnnouncement({
      enabled: true,
      version: 5,
      minBuild: 2,
      changes: { en: ['Future build only'] },
    });
    const run4 = renderShell(user);
    await waitFor(() => expect(fetchAndActivateMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 40));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('help-menu-trigger'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'What’s new' }));
    expect(screen.getByText('There are no new announcements right now.')).toBeInTheDocument();
    expect(window.localStorage.getItem('spotheon_seen_release_uid_rc-user')).toBe('3');
    run4.unmount();

    // 5. Offline startup with previously activated cached content (version 6)
    vi.spyOn(console, 'info').mockImplementation(() => {});
    fetchAndActivateMock.mockRejectedValue(new Error('remoteconfig/fetch-client-network'));
    setRemoteConfigAnnouncement({
      enabled: true,
      version: 6,
      minBuild: 1,
      changes: { en: ['Cached offline version 6'] },
    });
    renderShell(user);
    const offlineDialog = await screen.findByRole('dialog', { name: 'What’s new in Spotheon' });
    expect(within(offlineDialog).getByText('Cached offline version 6')).toBeInTheDocument();
    expect(window.localStorage.getItem('spotheon_seen_release_uid_rc-user')).toBe('6');
  });

  it('preserves first-visit onboarding priority for genuinely new guests and respects shared note deep links', async () => {
    // Genuinely new guest: consent -> walkthrough -> no automatic announcement
    const firstVisit = renderShell(null);
    fireEvent.click(screen.getByRole('button', { name: 'Decline Non-Essential' }));
    const tour = await screen.findByRole('dialog', { name: 'Welcome to Spotheon' });
    fireEvent.click(within(tour).getByRole('button', { name: 'Skip tour' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await new Promise((r) => setTimeout(r, 40));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Manual "What's new" still works for new guest
    fireEvent.click(screen.getByTestId('help-menu-trigger'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'What’s new' }));
    expect(screen.getByRole('dialog', { name: 'What’s new in Spotheon' })).toBeInTheDocument();
    firstVisit.unmount();

    // Deep-link shared note takes user straight to the note without announcement interrupting
    renderShell(
      { uid: 'deeplink-user' } as User,
      {
        path: '/map?noteId=shared-1',
        notes: [
          {
            id: 'shared-1',
            type: 'text',
            content: 'Shared spot',
            location: { lat: 0, lng: 0 },
            authorId: 'other',
            authorName: 'Other',
            privacy: 'public',
          },
        ],
      }
    );
    const commentsDialog = await screen.findByRole('dialog', { name: 'Comments' });
    expect(within(commentsDialog).getByText('Shared note shared-1')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'What’s new in Spotheon' })).not.toBeInTheDocument();
  });

  it('renders the top-right Help menu cleanly on both mobile and desktop viewports', async () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ analytics: false, marketing: false }));
    setTourDismissedForIdentity('layout-user');
    setSeenReleaseVersionForIdentity('layout-user', 2);

    const originalMatchMedia = window.matchMedia;
    const mockViewport = (isMobile: boolean) => {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: vi.fn((query: string) => ({
          matches: isMobile && query === '(max-width: 639px)',
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: () => true,
        })),
      });
    };

    try {
      mockViewport(true);
      const mobile = renderShell({ uid: 'layout-user' } as User);
      const mobileHelpBtn = await screen.findByTestId('help-menu-trigger');
      expect(mobileHelpBtn).toHaveClass('p-3', 'rounded-2xl');
      fireEvent.click(mobileHelpBtn);
      const mobileMenu = screen.getByRole('menu', { name: 'Help menu' });
      expect(mobileMenu).toHaveClass('right-0', 'max-w-[calc(100vw-3rem)]');
      mobile.unmount();

      mockViewport(false);
      renderShell({ uid: 'layout-user' } as User);
      const desktopHelpBtn = await screen.findByTestId('help-menu-trigger');
      fireEvent.click(desktopHelpBtn);
      expect(screen.getByRole('menu', { name: 'Help menu' })).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    }
  });
});
