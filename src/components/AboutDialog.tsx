import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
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
      className="m-auto w-[min(36rem,calc(100vw-24px))] max-h-[calc(100dvh-24px)] rounded-lg border border-line bg-surface p-0 text-ink shadow-pop"
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <h2 id="about-title" className="display text-lg">
          About Placebo
        </h2>
        <button type="button" onClick={() => ref.current?.close()} aria-label="Close" className="inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface-2 hover:text-ink">
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="space-y-3 px-5 py-4 text-sm leading-6 text-ink-2">
        <p>
          Placebo is a backtester that runs entirely in your browser. You describe when to enter and leave a position, it replays those rules bar by bar on hourly, daily, weekly or monthly data, and then it compares the
          result with 500 control strategies that make the same trades at random times. If the rules cannot beat random timing with the same market exposure, the edge is probably not real.
        </p>
        <p>
          Signals are read on each bar's close and filled at the next bar's open, after commission and slippage. Prices come from Yahoo Finance; daily, weekly and monthly bars are adjusted for
          splits and dividends, hourly bars for splits only. The same rules can also be run across a whole basket of markets, to see whether an edge holds up beyond one ticker. The Live signal tab shows where the rules stand today: whether they hold a position, what the latest close asks for, and how far the price would have to move to change it, with delayed prices that refresh while the market trades and optional browser alerts. This is an
          educational tool, not investment advice, and past results do not predict future ones.
        </p>
        <BuiltBy className="border-t border-line pt-3 text-ink" />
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
