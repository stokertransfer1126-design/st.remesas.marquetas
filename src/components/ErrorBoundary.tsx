import React from 'react';

interface ErrorBoundaryProps {
  fallbackTitle?: string;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // Prevent uncaught subtree error from freezing the app
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-2xl border border-amber-500/40 bg-[#070b14] p-4 text-center text-xs text-slate-200">
          <p className="font-semibold text-amber-300">
            {this.props.fallbackTitle || 'El panel se recuperó de un error temporal.'}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false })}
            className="mt-2.5 inline-flex h-8 items-center rounded-lg border border-teal-500/40 bg-teal-500/15 px-3 text-xs font-semibold text-teal-200 hover:bg-teal-500/25"
          >
            Reintentar
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
