import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Last line of defence for the app body. If anything throws while rendering (for example a
 * strategy this version cannot draw), the page shows what happened and a way back, instead of
 * going blank on every reload because the bad state is still in the link.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Placebo hit an error while rendering', error, info.componentStack);
  }

  reset = () => {
    // Drop the link's hash and query so the app starts from the default strategy.
    window.location.replace(window.location.pathname);
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main id="main" className="mx-auto max-w-xl px-4 py-16">
        <h1 className="display text-2xl text-ink">The backtester could not show this strategy</h1>
        <p className="mt-3 text-base leading-7 text-ink-2">
          Something in the current rules or link made the page fail while drawing it. Your other tabs and saved files are not affected. Resetting opens the backtester with the default Golden Cross
          strategy on SPY, without the settings from the link.
        </p>
        <p className="mt-2 font-mono text-sm text-ink-3">{this.state.error.message}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" onClick={this.reset} className="inline-flex min-h-10 items-center rounded-md bg-accent px-4 text-sm font-semibold text-accent-ink hover:bg-accent-hover">
            Reset to the default strategy
          </button>
          <a href="/" className="inline-flex min-h-10 items-center rounded-md border border-edge px-4 text-sm font-medium text-ink hover:bg-surface-2">
            Go to the home page
          </a>
        </div>
      </main>
    );
  }
}
