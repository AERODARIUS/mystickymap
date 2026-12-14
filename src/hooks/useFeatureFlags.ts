import React, { createContext, useContext, useState, useEffect } from 'react';
import { remoteConfig, fetchAndActivate, ensureInitialized, getValue } from '../firebase';
import {
  APP_BUILD_NUMBER,
  BUNDLED_RELEASE_ANNOUNCEMENT,
  ResolvedReleaseAnnouncement,
  parseReleaseAnnouncement,
} from '../release';

export interface FeatureFlags {
  enableAudioNotes: boolean;
  enableARView: boolean;
  enableQRScanner: boolean;
  enableEmojiPins: boolean;
  maxNoteLength: number;
  highlightNoteColor: string;
  enableModeration: boolean;
  enableAdminHub: boolean;
  riskScoreThreshold: number;
  enableSpatialLoading: boolean;
}

const DEFAULT_FLAGS: FeatureFlags = {
  enableAudioNotes: true,
  enableARView: true,
  enableQRScanner: true,
  enableEmojiPins: true,
  maxNoteLength: 1000,
  highlightNoteColor: '#10b981', // Emerald 500
  enableModeration: true,
  enableAdminHub: true,
  riskScoreThreshold: 40,
  enableSpatialLoading: false,
};

const DEFAULT_RELEASE_ANNOUNCEMENT: ResolvedReleaseAnnouncement = {
  status: 'active',
  announcement: BUNDLED_RELEASE_ANNOUNCEMENT,
  source: 'bundled',
};

export interface FeatureFlagsState {
  flags: FeatureFlags;
  releaseAnnouncement: ResolvedReleaseAnnouncement;
  loading: boolean;
}

const FeatureFlagsContext = createContext<FeatureFlagsState | null>(null);

function readRemoteConfigValues(): {
  flags: FeatureFlags;
  releaseAnnouncement: ResolvedReleaseAnnouncement;
} {
  if (!remoteConfig) {
    return {
      flags: DEFAULT_FLAGS,
      releaseAnnouncement: DEFAULT_RELEASE_ANNOUNCEMENT,
    };
  }

  const rawAnnouncement = getValue(remoteConfig, 'release_announcement');
  const announcementSource = typeof rawAnnouncement.getSource === 'function'
    ? rawAnnouncement.getSource()
    : 'remote';

  return {
    flags: {
      enableAudioNotes: getValue(remoteConfig, 'enable_audio_notes').asBoolean(),
      enableARView: getValue(remoteConfig, 'enable_ar_view').asBoolean(),
      enableQRScanner: getValue(remoteConfig, 'enable_qr_scanner').asBoolean(),
      enableEmojiPins: getValue(remoteConfig, 'enable_emoji_pins').asBoolean(),
      maxNoteLength: getValue(remoteConfig, 'max_note_length').asNumber(),
      highlightNoteColor: getValue(remoteConfig, 'highlight_note_color').asString(),
      enableModeration: getValue(remoteConfig, 'enable_moderation').asBoolean(),
      enableAdminHub: getValue(remoteConfig, 'enable_admin_hub').asBoolean(),
      riskScoreThreshold: getValue(remoteConfig, 'risk_score_threshold').asNumber(),
      enableSpatialLoading: getValue(remoteConfig, 'enable_spatial_loading').asBoolean(),
    },
    releaseAnnouncement: parseReleaseAnnouncement(
      rawAnnouncement.asString(),
      announcementSource,
      APP_BUILD_NUMBER
    ),
  };
}

async function fetchRemoteConfigSnapshot(): Promise<Omit<FeatureFlagsState, 'loading'>> {
  if (!remoteConfig) {
    return {
      flags: DEFAULT_FLAGS,
      releaseAnnouncement: DEFAULT_RELEASE_ANNOUNCEMENT,
    };
  }

  try {
    // Preserve all existing feature flags and integrate release_announcement in one defaultConfig assignment
    remoteConfig.defaultConfig = {
      enable_audio_notes: DEFAULT_FLAGS.enableAudioNotes,
      enable_ar_view: DEFAULT_FLAGS.enableARView,
      enable_qr_scanner: DEFAULT_FLAGS.enableQRScanner,
      enable_emoji_pins: DEFAULT_FLAGS.enableEmojiPins,
      max_note_length: DEFAULT_FLAGS.maxNoteLength,
      highlight_note_color: DEFAULT_FLAGS.highlightNoteColor,
      enable_moderation: DEFAULT_FLAGS.enableModeration,
      enable_admin_hub: DEFAULT_FLAGS.enableAdminHub,
      risk_score_threshold: DEFAULT_FLAGS.riskScoreThreshold,
      enable_spatial_loading: DEFAULT_FLAGS.enableSpatialLoading,
      release_announcement: JSON.stringify(BUNDLED_RELEASE_ANNOUNCEMENT),
    };

    try {
      await fetchAndActivate(remoteConfig);
    } catch (error) {
      // Offline / fetch failure: hydrate previously activated Remote Config values from IndexedDB before reading
      if (typeof ensureInitialized === 'function') {
        try {
          await ensureInitialized(remoteConfig);
        } catch {
          // Fall back to defaults if IndexedDB / Remote Config is unavailable
        }
      }

      if (error instanceof Error) {
        const msg = error.message.toLowerCase();
        if (
          msg.includes('403') ||
          msg.includes('permission_denied') ||
          msg.includes('installations') ||
          msg.includes('fetch-client-network')
        ) {
          console.info('Remote config unavailable in preview environment, using cached or default feature flags.');
        } else {
          console.warn('Error fetching remote config:', error.message);
        }
      }
    }

    return readRemoteConfigValues();
  } catch (error) {
    if (error instanceof Error) {
      console.warn('Error reading remote config:', error.message);
    }
    return {
      flags: DEFAULT_FLAGS,
      releaseAnnouncement: DEFAULT_RELEASE_ANNOUNCEMENT,
    };
  }
}

export function FeatureFlagsProvider({ children }: { children: React.ReactNode }) {
  const existing = useContext(FeatureFlagsContext);
  if (existing) {
    return React.createElement(React.Fragment, null, children);
  }
  return React.createElement(FeatureFlagsProviderRoot, null, children);
}

function FeatureFlagsProviderRoot({ children }: { children: React.ReactNode }) {
  const value = useFeatureFlagsLoader(false);
  return React.createElement(FeatureFlagsContext.Provider, { value }, children);
}

function useFeatureFlagsLoader(skip: boolean): FeatureFlagsState {
  const [state, setState] = useState<FeatureFlagsState>({
    flags: DEFAULT_FLAGS,
    releaseAnnouncement: DEFAULT_RELEASE_ANNOUNCEMENT,
    loading: !skip,
  });

  useEffect(() => {
    if (skip) return;

    let cancelled = false;

    fetchRemoteConfigSnapshot().then((resolved) => {
      if (cancelled) return;
      setState({
        flags: resolved.flags,
        releaseAnnouncement: resolved.releaseAnnouncement,
        loading: false,
      });
    });

    return () => {
      cancelled = true;
    };
  }, [skip]);

  return state;
}

export function useFeatureFlags(): FeatureFlagsState {
  const contextValue = useContext(FeatureFlagsContext);
  const standaloneValue = useFeatureFlagsLoader(Boolean(contextValue));
  return contextValue ?? standaloneValue;
}
