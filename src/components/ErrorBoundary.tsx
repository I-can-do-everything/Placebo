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
      <main id="main" className="mx-auto max-w-[40rem] px-6 py-24">
        <h1 className="text-2xl font-medium tracking-[-0.01em] text-ink">The backtester could not show this rule</h1>
        <p className="mt-4 text-ink-2">
          Something in the current rule or link made the page fail while drawing it. Your other tabs and saved files are not affected. Resetting opens the backtester with the default Golden Cross
          strategy on SPY, without the settings from the link.
        </p>
        <p className="mt-3 font-mono text-sm text-ink-3">{this.state.error.message}</p>
        <div className="mt-8 flex flex-wrap items-center gap-6">
          <button type="button" onClick={this.reset} className="inline-flex h-10 items-center rounded bg-brand px-4 font-semibold text-on-brand hover:bg-brand-hover">
            Reset to the default rule
          </button>
          <a href="/" className="link">
            Go to the home page
          </a>
        </div>
      </main>
    );
  }
}
