import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { User } from 'firebase/auth';

const { getDocMock, fetchAndActivateMock, ensureInitializedMock, getValueMock, remoteConfigMock } =
  vi.hoisted(() => ({
    getDocMock: vi.fn(),
    fetchAndActivateMock: vi.fn(),
    ensureInitializedMock: vi.fn(),
    getValueMock: vi.fn(),
    remoteConfigMock: {
      defaultConfig: {} as Record<string, string | number | boolean>,
      settings: { minimumFetchIntervalMillis: 3600000 },
    },
  }));

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, collection: string, id: string) => ({ path: `${collection}/${id}` }),
  getDocFromServer: (...args: unknown[]) => getDocMock(...args),
}));

vi.mock('../../firebase', () => ({
  db: { _mock: true },
  remoteConfig: remoteConfigMock,
  fetchAndActivate: (...args: unknown[]) => fetchAndActivateMock(...args),
  ensureInitialized: (...args: unknown[]) => ensureInitializedMock(...args),
  getValue: (...args: unknown[]) => getValueMock(...args),
}));

import { useAdmin } from '../useAdmin';
import { FeatureFlagsProvider, useFeatureFlags } from '../useFeatureFlags';

function AdminProbe({ user }: { user: User | null }) {
  const { isAdmin, loading, roleStatus, resolvedUid } = useAdmin(user);
  return (
    <div
      data-testid="admin-probe"
      data-admin={String(isAdmin)}
      data-loading={String(loading)}
      data-status={roleStatus}
      data-uid={resolvedUid ?? 'none'}
    />
  );
}

function FlagsProbe({ label }: { label: string }) {
  const { flags, releaseAnnouncement, loading } = useFeatureFlags();
  return (
    <div
      data-testid={`flags-probe-${label}`}
      data-loading={String(loading)}
      data-admin-hub={String(flags.enableAdminHub)}
      data-status={releaseAnnouncement.status}
      data-version={
        releaseAnnouncement.status === 'active' ? String(releaseAnnouncement.announcement.version) : 'none'
      }
    />
  );
}

describe('useAdmin race conditions and failure handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('synchronously enters loading state on UID change and discards late response from previous UID', async () => {
    let resolveUserA!: (snap: { exists: () => boolean; data?: () => Record<string, unknown> }) => void;
    let resolveAdminB!: (snap: { exists: () => boolean; data?: () => Record<string, unknown> }) => void;

    getDocMock.mockImplementation((ref: { path: string }) => {
      if (ref.path === 'admins/user-a') {
        return new Promise((resolve) => {
          resolveUserA = resolve;
        });
      }
      if (ref.path === 'admins/admin-b') {
        return new Promise((resolve) => {
          resolveAdminB = resolve;
        });
      }
      return Promise.resolve({ exists: () => false });
    });

    const { rerender } = render(<AdminProbe user={{ uid: 'user-a' } as User} />);
    expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-loading', 'true');
    expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-status', 'loading');

    // Rapidly switch to admin-b before user-a resolves
    rerender(<AdminProbe user={{ uid: 'admin-b' } as User} />);
    expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-loading', 'true');
    expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-status', 'loading');
    expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-admin', 'false');

    // Late response for user-a resolves as non-admin; must be ignored
    await act(async () => {
      resolveUserA({ exists: () => false });
    });
    expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-loading', 'true');
    expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-status', 'loading');

    // Now admin-b resolves as admin
    await act(async () => {
      resolveAdminB({ exists: () => true });
    });
    expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-loading', 'false');
    expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-status', 'resolved');
    expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-admin', 'true');
    expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-uid', 'admin-b');
  });

  it('rechecks a returning UID before showing any previous admin privileges', async () => {
    const user = { uid: 'returning' } as User;
    getDocMock.mockResolvedValueOnce({ exists: () => true }).mockResolvedValue({ exists: () => false });
    const { rerender } = render(<AdminProbe user={user} />);
    const probe = screen.getByTestId('admin-probe');
    await waitFor(() => expect(probe).toHaveAttribute('data-admin', 'true'));
    rerender(<AdminProbe user={null} />);
    expect(probe).toHaveAttribute('data-status', 'guest');
    rerender(<AdminProbe user={user} />);
    expect(probe).toHaveAttribute('data-admin', 'false');
    expect(probe).toHaveAttribute('data-status', 'loading');
    await waitFor(() => expect(probe).toHaveAttribute('data-status', 'resolved'));
    expect(probe).toHaveAttribute('data-admin', 'false');
    expect(getDocMock).toHaveBeenLastCalledWith({ path: 'admins/returning' });
  });

  it('never grants access from cached snapshots or a user-created role', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    getDocMock.mockResolvedValueOnce({ exists: () => true, metadata: { fromCache: true } });
    render(<AdminProbe user={{ uid: 'cached' } as User} />);
    await waitFor(() => expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-status', 'error'));
    expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-admin', 'false');
    expect(getDocMock).toHaveBeenCalledTimes(1);
  });

  it('marks roleStatus as error when lookup fails instead of falling through as a confirmed non-admin', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    getDocMock.mockRejectedValue(new Error('network error'));

    render(<AdminProbe user={{ uid: 'admin-offline' } as User} />);
    await waitFor(() => {
      expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-loading', 'false');
    });

    expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-status', 'error');
    expect(screen.getByTestId('admin-probe')).toHaveAttribute('data-admin', 'false');
  });
});

describe('useFeatureFlags Remote Config coordination and offline cache', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    remoteConfigMock.defaultConfig = {};
  });

  afterEach(() => {
    cleanup();
  });

  it('performs only one Remote Config fetch across multiple consumers and preserves existing defaults', async () => {
    fetchAndActivateMock.mockResolvedValue(true);
    const values: Record<string, string | number | boolean> = {
      enable_audio_notes: true,
      enable_ar_view: true,
      enable_qr_scanner: true,
      enable_emoji_pins: true,
      max_note_length: 1000,
      highlight_note_color: '#10b981',
      enable_moderation: true,
      enable_admin_hub: false,
      risk_score_threshold: 40,
      release_announcement: JSON.stringify({
        enabled: true,
        version: 2,
        minBuild: 1,
        changes: { en: ['Update v2'] },
      }),
    };

    getValueMock.mockImplementation((_rc: unknown, key: string) => ({
      asBoolean: () => Boolean(values[key]),
      asNumber: () => Number(values[key]),
      asString: () => String(values[key] ?? ''),
      getSource: () => 'remote',
    }));

    render(
      <FeatureFlagsProvider>
        <FlagsProbe label="one" />
        <FlagsProbe label="two" />
      </FeatureFlagsProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('flags-probe-one')).toHaveAttribute('data-loading', 'false');
      expect(screen.getByTestId('flags-probe-two')).toHaveAttribute('data-loading', 'false');
    });

    expect(fetchAndActivateMock).toHaveBeenCalledTimes(1);
    expect(remoteConfigMock.defaultConfig).toHaveProperty('enable_admin_hub', true);
    expect(remoteConfigMock.defaultConfig).toHaveProperty('release_announcement');
    expect(screen.getByTestId('flags-probe-one')).toHaveAttribute('data-admin-hub', 'false');
    expect(screen.getByTestId('flags-probe-one')).toHaveAttribute('data-version', '2');
  });

  it('reads previously activated cached content when offline fetch fails', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    fetchAndActivateMock.mockRejectedValue(new Error('remoteconfig/fetch-client-network'));
    ensureInitializedMock.mockResolvedValue(undefined);

    const cachedAnnouncement = JSON.stringify({
      enabled: true,
      version: 4,
      minBuild: 1,
      changes: { en: ['Cached offline announcement'] },
    });

    getValueMock.mockImplementation((_rc: unknown, key: string) => {
      if (key === 'release_announcement') {
        return {
          asBoolean: () => false,
          asNumber: () => 0,
          asString: () => cachedAnnouncement,
          getSource: () => 'remote',
        };
      }
      return {
        asBoolean: () => true,
        asNumber: () => 40,
        asString: () => '#10b981',
        getSource: () => 'default',
      };
    });

    render(<FlagsProbe label="offline" />);
    await waitFor(() => {
      expect(screen.getByTestId('flags-probe-offline')).toHaveAttribute('data-loading', 'false');
    });

    expect(ensureInitializedMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('flags-probe-offline')).toHaveAttribute('data-status', 'active');
    expect(screen.getByTestId('flags-probe-offline')).toHaveAttribute('data-version', '4');
  });
});
