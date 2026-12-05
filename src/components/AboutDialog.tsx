import { useEffect, useRef } from 'react';
import { BuiltBy } from './Credits';

/**
 * Native modal dialog: the browser makes the rest of the page inert and traps focus,
 * Escape closes it, and focus goes back to the button that opened it.
 */
export function AboutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      returnTo.current = document.activeElement as HTMLElement | null;
      d.showModal();
    } else if (!open && d.open) {
      d.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="about-title"
      onClose={() => {
        onClose();
        returnTo.current?.focus();
      }}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      className="m-auto max-h-[calc(100dvh-24px)] w-[min(40rem,calc(100vw-24px))] rounded border border-rule bg-paper-3 p-0 text-ink shadow-pop"
    >
      <div className="flex items-center justify-between gap-4 px-8 pb-2 pt-7">
        <h2 id="about-title" className="text-xl font-medium tracking-[-0.01em]">
          About Placebo
        </h2>
        <button type="button" onClick={() => ref.current?.close()} aria-label="Close" className="-mr-2 inline-flex h-10 w-10 items-center justify-center rounded text-ink-3 hover:text-ink">
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <div className="space-y-4 px-8 pb-8 text-ink-2">
        <p>
          Placebo is a backtester that runs entirely in your browser. You write when to enter and leave a position, it replays the rule bar by bar on hourly, daily, weekly or monthly prices, and then it
          compares the result with 500 runs that make the same trades at random dates. If the rule cannot beat random timing with the same time in the market, its edge is probably not real.
        </p>
        <p>
          Signals are read on each bar's close and filled at the next bar's open, after commission and slippage. Prices come from Yahoo Finance; daily, weekly and monthly bars are adjusted for splits and
          dividends, hourly bars for splits only. The same rule can be run across a basket of markets, and the Live signal tab shows where it stands today. This is an educational tool, not investment
          advice, and past results do not predict future ones.
        </p>
        <BuiltBy className="border-t border-rule pt-4 text-ink-2" />
        <p>
          <a className="link" href="/">
            Read the overview on the home page
          </a>
          , or see{' '}
          <a className="link" href="/validation/">
            how every statistic was checked
          </a>
          .
        </p>
      </div>
    </dialog>
  );
}
