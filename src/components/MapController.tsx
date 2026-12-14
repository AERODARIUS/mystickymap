import { useEffect, useRef } from 'react';
import { useMap } from '@vis.gl/react-google-maps';
import { Note } from '../types';
import {
  DEFAULT_USER_ZOOM,
  WORLD_CONTINENTS_BOUNDS,
  WORLD_VIEW_CENTER,
  WORLD_VIEW_PADDING,
  WORLD_VIEW_ZOOM,
} from '../lib/mapConfig';
import type { SharedGeographicArea } from '../lib/filterUrlCodec';

import type { TileBounds } from '../lib/spatialTypes';

function zoomFromRadiusMeters(radius?: number): number {
  if (!radius || !Number.isFinite(radius)) return DEFAULT_USER_ZOOM;
  if (radius <= 250) return 17;
  if (radius <= 600) return 16;
  if (radius <= 1200) return 15;
  if (radius <= 2500) return 14;
  if (radius <= 5000) return 13;
  return 12;
}

export const MapController = ({
  isCreating,
  editingNote,
  placementStep,
  userLocation,
  candidateLocation,
  setCandidateLocation,
  isTrackingLocation,
  selectedNote,
  focusNonce = 0,
  hasInitiallyPositioned,
  onInitialPositionComplete,
  isLocationDenied = false,
  sharedGeoArea = null,
  onViewportChange,
}: {
  isCreating: boolean;
  editingNote: Note | null;
  placementStep: 'editing_content' | 'placing_location';
  userLocation: { lat: number; lng: number } | null;
  candidateLocation: { lat: number; lng: number } | null;
  setCandidateLocation: (loc: { lat: number; lng: number } | null) => void;
  isTrackingLocation: boolean;
  selectedNote: Note | null;
  focusNonce?: number;
  hasInitiallyPositioned: boolean;
  onInitialPositionComplete: () => void;
  isLocationDenied?: boolean;
  sharedGeoArea?: SharedGeographicArea | null;
  onViewportChange?: (viewport: { lat: number; lng: number; zoom: number; bounds?: TileBounds | null }) => void;
}) => {
  const map = useMap();
  const hasJumpedToInitial = useRef(false);
  const hasAppliedDeniedWorldView = useRef(false);
  const prevStepRef = useRef<string | null>(null);
  const lastHandledFocusNonceRef = useRef(0);
  const lastAppliedSharedGeoKeyRef = useRef<string | null>(null);

  // Report current viewport center, zoom & bounds on map idle so Share Filters and spatial loading stay bounded
  useEffect(() => {
    if (!map || !onViewportChange) return;

    const emitViewport = () => {
      const center = typeof map.getCenter === 'function' ? map.getCenter() : null;
      const zoom = typeof map.getZoom === 'function' ? map.getZoom() : undefined;
      if (!center) return;
      let bounds: TileBounds | null = null;
      const rawBounds = typeof map.getBounds === 'function' ? map.getBounds() : null;
      if (rawBounds) {
        const ne = rawBounds.getNorthEast?.();
        const sw = rawBounds.getSouthWest?.();
        if (ne && sw) {
          bounds = {
            north: ne.lat(),
            south: sw.lat(),
            east: ne.lng(),
            west: sw.lng(),
          };
        }
      }
      onViewportChange({
        lat: center.lat(),
        lng: center.lng(),
        zoom: zoom ?? DEFAULT_USER_ZOOM,
        bounds,
      });
    };

    emitViewport();
    const listener =
      typeof map.addListener === 'function' ? map.addListener('idle', emitViewport) : null;

    return () => {
      if (listener && typeof listener.remove === 'function') {
        listener.remove();
      }
    };
  }, [map, onViewportChange]);

  // Center on URL-defined shared geographic area when present (overrides device GPS & world fallback)
  useEffect(() => {
    if (!map || !sharedGeoArea || isCreating || editingNote || selectedNote) return;

    const geoKey = `${sharedGeoArea.lat},${sharedGeoArea.lng},${sharedGeoArea.zoom ?? ''},${sharedGeoArea.radius ?? ''}`;
    if (lastAppliedSharedGeoKeyRef.current === geoKey) return;
    lastAppliedSharedGeoKeyRef.current = geoKey;

    map.setCenter({ lat: sharedGeoArea.lat, lng: sharedGeoArea.lng });
    const targetZoom = sharedGeoArea.zoom ?? zoomFromRadiusMeters(sharedGeoArea.radius);
    if (typeof map.setZoom === 'function') {
      map.setZoom(targetZoom);
    }
    if (!hasInitiallyPositioned) {
      const timer = setTimeout(() => {
        onInitialPositionComplete();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [
    map,
    sharedGeoArea,
    isCreating,
    editingNote,
    selectedNote,
    hasInitiallyPositioned,
    onInitialPositionComplete,
  ]);

  // Pan map when entering placement step
  useEffect(() => {
    if (!map) return;

    if (placementStep === 'placing_location' && prevStepRef.current !== 'placing_location') {
      if (candidateLocation) {
        map.panTo(candidateLocation);
        if ((map.getZoom() || 0) < 17) {
          map.setZoom(17);
        }
      }
    }
    prevStepRef.current = placementStep;
  }, [map, placementStep, candidateLocation]);

  // Continuously derive candidateLocation from map center when in placement mode
  useEffect(() => {
    if (!map || placementStep !== 'placing_location') return;

    const listener = map.addListener('center_changed', () => {
      const center = map.getCenter();
      if (center) {
        setCandidateLocation({ lat: center.lat(), lng: center.lng() });
      }
    });

    return () => {
      if (listener && typeof listener.remove === 'function') {
        listener.remove();
      }
    };
  }, [map, placementStep, setCandidateLocation]);

  useEffect(() => {
    if (selectedNote && map && !hasJumpedToInitial.current && !isTrackingLocation) {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('noteId') === selectedNote.id) {
        map.panTo(selectedNote.location);
        map.setZoom(17);
        hasJumpedToInitial.current = true;
      }
    }
  }, [selectedNote, map, isTrackingLocation]);

  // Pan and zoom when a note is focused externally (e.g., AnchorView or AdminDashboard)
  useEffect(() => {
    if (!map || !selectedNote || focusNonce <= 0 || focusNonce === lastHandledFocusNonceRef.current) {
      return;
    }
    lastHandledFocusNonceRef.current = focusNonce;
    map.panTo(selectedNote.location);
    if ((map.getZoom() ?? 0) < 16) {
      map.setZoom(17);
    }
  }, [map, selectedNote, focusNonce]);

  // Zoom out to fit all continents when location services are not granted
  useEffect(() => {
    if (
      sharedGeoArea ||
      hasInitiallyPositioned ||
      hasAppliedDeniedWorldView.current ||
      !isLocationDenied ||
      userLocation ||
      !map ||
      isCreating ||
      editingNote ||
      selectedNote
    ) {
      return;
    }

    hasAppliedDeniedWorldView.current = true;
    if (typeof map.fitBounds === 'function') {
      map.fitBounds(WORLD_CONTINENTS_BOUNDS, WORLD_VIEW_PADDING);
    } else {
      map.setCenter(WORLD_VIEW_CENTER);
      map.setZoom(WORLD_VIEW_ZOOM);
    }
  }, [
    sharedGeoArea,
    hasInitiallyPositioned,
    isLocationDenied,
    userLocation,
    map,
    isCreating,
    editingNote,
    selectedNote,
  ]);

  // One-time initial positioning on user's first entry, independent of auto-tracking toggle
  useEffect(() => {
    if (
      sharedGeoArea ||
      hasInitiallyPositioned ||
      !userLocation ||
      !map ||
      isCreating ||
      editingNote ||
      selectedNote
    ) {
      return;
    }

    map.setCenter(userLocation);
    if ((map.getZoom() ?? 0) < DEFAULT_USER_ZOOM) {
      map.setZoom(DEFAULT_USER_ZOOM);
    }
    const timer = setTimeout(() => {
      onInitialPositionComplete();
    }, 0);

    return () => clearTimeout(timer);
  }, [
    sharedGeoArea,
    hasInitiallyPositioned,
    userLocation,
    map,
    isCreating,
    editingNote,
    selectedNote,
    onInitialPositionComplete,
  ]);

  useEffect(() => {
    if (isTrackingLocation && userLocation && map && !isCreating && !editingNote) {
      map.panTo(userLocation);
      if ((map.getZoom() ?? 0) < DEFAULT_USER_ZOOM) {
        map.setZoom(DEFAULT_USER_ZOOM);
      }
    }
  }, [userLocation, map, isTrackingLocation, isCreating, editingNote]);

  return null;
};

