import { useState, useEffect, useCallback } from 'react';
import { DeviceOrientationEventiOS } from '../types/dom';
import { isValidCoordinate } from '../lib/spatialGrid';

export const INITIAL_LOCATION_TIMEOUT_MS = 6000;

export const useLocation = (
  isTrackingLocation: boolean,
  onPermissionDenied?: () => void,
  requestInitialLocation = true
) => {
  const hasGeolocationSupport =
    typeof navigator !== 'undefined' && Boolean(navigator.geolocation);

  const [userLocation, setUserLocation] = useState<{ lat: number, lng: number } | null>(null);
  const [heading, setHeading] = useState<number | null>(null);
  const [isPermissionDenied, setIsPermissionDenied] = useState(false);
  const [isLocationUnavailable, setIsLocationUnavailable] = useState(!hasGeolocationSupport);
  const [hasResolvedInitialLocation, setHasResolvedInitialLocation] = useState(!hasGeolocationSupport);

  const isLocating = requestInitialLocation && !hasResolvedInitialLocation;
  const shouldWatchGeolocation = isTrackingLocation || isLocating;
  const skipInitialLocation = useCallback(() => setHasResolvedInitialLocation(true), []);

  useEffect(() => {
    let watchId: number | undefined;
    let active = true;
    // A browser permission prompt can stay open beyond the geolocation API timeout.
    const timer = isLocating && !isTrackingLocation ? window.setTimeout(() => {
      active = false;
      setIsLocationUnavailable(true);
      setHasResolvedInitialLocation(true);
    }, INITIAL_LOCATION_TIMEOUT_MS) : undefined;
    if (shouldWatchGeolocation && typeof navigator !== 'undefined' && navigator.geolocation) {
      try {
        watchId = navigator.geolocation.watchPosition(
          (pos) => {
            if (!active) return;
            const newLoc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
            if (!isValidCoordinate(newLoc)) {
              setIsLocationUnavailable(true);
              setHasResolvedInitialLocation(true);
              return;
            }
            setIsPermissionDenied(false);
            setIsLocationUnavailable(false);
            setHasResolvedInitialLocation(true);
            setUserLocation(prev => {
              if (!prev) return newLoc;
              if (Math.abs(prev.lat - newLoc.lat) > 0.00001 || Math.abs(prev.lng - newLoc.lng) > 0.00001) {
                return newLoc;
              }
              return prev;
            });
          },
          (err) => {
            if (!active) return;
            if (err.code === err.PERMISSION_DENIED) {
              setIsPermissionDenied(true);
              setIsLocationUnavailable(true);
              setHasResolvedInitialLocation(true);
              onPermissionDenied?.();
            } else {
              setIsLocationUnavailable(true);
              setHasResolvedInitialLocation(true);
              // Avoid console.error for common geolocation unavailable/timeout scenarios
              console.warn('Geolocation error:', err.message);
            }
          },
          { enableHighAccuracy: true }
        );
      } catch {
        queueMicrotask(() => {
          if (!active) return;
          setIsLocationUnavailable(true);
          setHasResolvedInitialLocation(true);
        });
      }
    }

    const handleOrientation = (e: Event) => {
      const orientationEvent = e as DeviceOrientationEventiOS;
      const headingVal = orientationEvent.webkitCompassHeading || (orientationEvent.alpha !== null ? 360 - orientationEvent.alpha : null);
      if (headingVal !== null) {
        setHeading(prev => {
          if (prev === null || Math.abs(prev - headingVal) > 1) {
            return headingVal;
          }
          return prev;
        });
      }
    };

    window.addEventListener('deviceorientation', handleOrientation);
    return () => {
      active = false;
      window.clearTimeout(timer);
      if (watchId !== undefined && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchId);
      }
      window.removeEventListener('deviceorientation', handleOrientation);
    };
  }, [shouldWatchGeolocation, isLocating, isTrackingLocation, onPermissionDenied]);

  return { userLocation, heading, isPermissionDenied, isLocationUnavailable, isLocating, skipInitialLocation };
};
