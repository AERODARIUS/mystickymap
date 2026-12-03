import { useEffect, useState } from 'react';

const SMALL_SCREEN_MEDIA_QUERY = '(max-width: 639px)';

function matchesSmallScreen(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(SMALL_SCREEN_MEDIA_QUERY).matches;
}

export function useIsSmallScreen(): boolean {
  const [isSmallScreen, setIsSmallScreen] = useState<boolean>(matchesSmallScreen);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const mediaQueryList = window.matchMedia(SMALL_SCREEN_MEDIA_QUERY);
    const updateMatch = (matches: boolean) => {
      setIsSmallScreen(matches);
    };

    updateMatch(mediaQueryList.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      updateMatch(event.matches);
    };

    if (typeof mediaQueryList.addEventListener === 'function') {
      mediaQueryList.addEventListener('change', handleChange);
      return () => {
        mediaQueryList.removeEventListener('change', handleChange);
      };
    }

    if (typeof mediaQueryList.addListener === 'function') {
      mediaQueryList.addListener(handleChange);
      return () => {
        mediaQueryList.removeListener(handleChange);
      };
    }

    return;
  }, []);

  return isSmallScreen;
}
