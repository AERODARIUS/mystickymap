import React from 'react';

interface MapOverlayErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: unknown;
}

interface MapOverlayErrorBoundaryState {
  hasError: boolean;
  failedKey: unknown;
}

/**
 * Isolates Google Maps JS SDK marker/overlay mount and unmount failures (such as
 * `Cannot read properties of undefined (reading 'getRootNode')` when Maps aborts)
 * so the rest of the application UI remains responsive.
 */
export class MapOverlayErrorBoundary extends React.Component<
  MapOverlayErrorBoundaryProps,
  MapOverlayErrorBoundaryState
> {
  constructor(props: MapOverlayErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, failedKey: undefined };
  }

  static getDerivedStateFromError(): Partial<MapOverlayErrorBoundaryState> {
    return { hasError: true };
  }

  static getDerivedStateFromProps(
    props: MapOverlayErrorBoundaryProps,
    state: MapOverlayErrorBoundaryState
  ): Partial<MapOverlayErrorBoundaryState> | null {
    if (state.hasError && props.resetKey !== state.failedKey) {
      return { hasError: false, failedKey: props.resetKey };
    }
    if (!state.hasError && props.resetKey !== state.failedKey) {
      return { failedKey: props.resetKey };
    }
    return null;
  }

  componentDidCatch(error: Error) {
    console.warn('Google Maps marker overlay error isolated:', error);
  }

  render() {
    if (this.state.hasError) {
      return null;
    }
    return <>{this.props.children}</>;
  }
}
