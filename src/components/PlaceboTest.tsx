import { useMemo, useState } from 'react';
import { CircleAlert, CircleCheck, CircleX, Pill } from 'lucide-react';
import type { BacktestResult, Bars } from '../core/engine';
import { histogram, placeboTest } from '../core/placebo';
import type { Strategy } from '../core/strategy';
import { num, pct, signedPct } from '../lib/format';
import { Card, TooltipBox } from './ui';

const RUNS = 500;
const PLACEBO = '#5b6b80';
const REAL = '#338ced';

export function PlaceboTest({ bars, result, strategy }: { bars: Bars; result: BacktestResult; strategy: Strategy }) {
  const p = useMemo(() => placeboTest(bars, result, strategy, { runs: RUNS, seed: 42 }), [bars, result, strategy]);
  const [hover, setHover] = useState<number | null>(null);
  const bins = useMemo(() => (p ? histogram(p.samples, 32, p.actual) : []), [p]);
  if (!p) return null;

  const max = Math.max(...bins.map((b) => b.count), 1);
  const lo = bins[0].lo;
  const hi = bins[bins.length - 1].hi;
  const markerX = ((p.actual - lo) / (hi - lo)) * 100;
  const verdict =
    p.trades < 10
      ? { tone: 'warn', icon: CircleAlert, text: `Only ${p.trades} trades, so random timing can easily match them. Test a longer period.` }
      : p.pValue < 0.05
        ? { tone: 'good', icon: CircleCheck, text: `Beat ${pct(p.beat, 0)} of placebos (p = ${num(p.pValue, 3)}). The timing of your rules looks like it adds real value.` }
        : p.pValue < 0.2
          ? { tone: 'warn', icon: CircleAlert, text: `Beat ${pct(p.beat, 0)} of placebos (p = ${num(p.pValue, 2)}). Some evidence, but random entries often do as well.` }
          : { tone: 'bad', icon: CircleX, text: `Beat only ${pct(p.beat, 0)} of placebos (p = ${num(p.pValue, 2)}). Random entries with the same exposure do about as well, so the rules may be a placebo.` };
  const toneCls = verdict.tone === 'good' ? 'border-good/40 bg-good/5 text-good' : verdict.tone === 'warn' ? 'border-s4/40 bg-s4/5 text-s4' : 'border-[#dc3c3d]/40 bg-[#dc3c3d]/5 text-[#eb6263]';

  return (
    <Card
      title={
        <span className="inline-flex items-center gap-1.5">
          <Pill size={14} className="text-s1" /> Placebo test
        </span>
      }
      subtitle={`${RUNS} placebo strategies with the same ${p.trades} trades, holding periods, side, size and costs, but random entry dates`}
      right={
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: PLACEBO }} /> Placebo runs
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-3 w-0.5 rounded" style={{ background: REAL }} /> Your strategy
          </span>
        </div>
      }
    >
      <div className={`mb-3 flex items-start gap-2 rounded-lg border p-2.5 text-xs ${toneCls}`}>
        <verdict.icon size={14} className="mt-0.5 shrink-0" />
        <span className="text-ink-2">{verdict.text}</span>
      </div>
      <div className="relative h-40" onMouseLeave={() => setHover(null)}>
        <div className="absolute inset-0 flex items-end gap-[2px]">
          {bins.map((b, i) => (
            <div key={i} className="flex h-full flex-1 items-end" onMouseEnter={() => setHover(i)}>
              <div
                className="w-full rounded-t-[3px] transition-opacity"
                style={{ height: `${(b.count / max) * 100}%`, minHeight: b.count ? 2 : 0, background: PLACEBO, opacity: hover === null || hover === i ? 1 : 0.55 }}
              />
            </div>
          ))}
        </div>
        <div className="pointer-events-none absolute bottom-0 top-0 w-0.5 rounded" style={{ left: `calc(${Math.min(99.5, Math.max(0, markerX))}% - 1px)`, background: REAL }}>
          <span className="absolute -top-0.5 left-1.5 whitespace-nowrap rounded bg-panel/90 px-1 font-mono text-[11px] text-ink">You: {signedPct(p.actual, 1)}</span>
        </div>
        {hover !== null && (
          <div className="pointer-events-none absolute z-10" style={{ left: `${Math.min(70, (hover / bins.length) * 100)}%`, top: 8 }}>
            <TooltipBox
              title={`${signedPct(bins[hover].lo, 1)} to ${signedPct(bins[hover].hi, 1)}`}
              rows={[
                { color: PLACEBO, label: 'Placebo runs', value: `${bins[hover].count} of ${RUNS}` },
                { color: REAL, label: 'Your strategy', value: signedPct(p.actual, 1) },
              ]}
            />
          </div>
        )}
      </div>
      <div className="mt-1 flex justify-between font-mono text-[11px] text-ink-3">
        <span>{signedPct(lo, 0)}</span>
        <span className="font-sans">Total return from trades</span>
        <span>{signedPct(hi, 0)}</span>
      </div>
    </Card>
  );
}
