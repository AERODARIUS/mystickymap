export type AppCheckTokenFetcher = () => Promise<{ token: string }>;

interface MapsSettingsInstance {
  fetchAppCheckToken?: AppCheckTokenFetcher;
}

interface CoreLibraryWithSettings {
  Settings?: {
    getInstance: () => MapsSettingsInstance;
  };
}

/**
 * Attaches the Firebase App Check token fetcher to the Google Maps JavaScript API
 * `Settings` singleton so verified app tokens are sent on every Maps JS API request.
 */
export async function attachMapsAppCheck(fetchToken: AppCheckTokenFetcher): Promise<boolean> {
  if (typeof window === 'undefined') {
    return false;
  }

  const importLibrary = (
    window as unknown as {
      google?: { maps?: { importLibrary?: (lib: string) => Promise<unknown> } };
    }
  ).google?.maps?.importLibrary;

  if (typeof importLibrary !== 'function') {
    return false;
  }

  try {
    const coreLib = (await importLibrary('core')) as CoreLibraryWithSettings | null | undefined;
    const settingsInstance = coreLib?.Settings?.getInstance?.();
    if (!settingsInstance) {
      return false;
    }
    settingsInstance.fetchAppCheckToken = fetchToken;
    return true;
  } catch (error) {
    console.warn('Unable to attach App Check token fetcher to Google Maps Settings:', error);
    return false;
  }
}
