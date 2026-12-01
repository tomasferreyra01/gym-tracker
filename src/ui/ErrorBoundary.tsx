import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Last line of defence: a render error would otherwise leave a blank screen with no way out in an
 * installed app (there is no browser reload button). Logged sets are already stored, so reloading
 * is safe.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash" role="alert">
        <h1>Something went wrong</h1>
        <p className="muted">The sets you logged are saved on this device. Reload the app to continue.</p>
        <p className="crash-detail">{this.state.error.message || this.state.error.name}</p>
        <button type="button" className="primary" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
