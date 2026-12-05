import { useEffect, useRef, useState, type ReactNode } from 'react';
import { num, signedPct } from '../lib/format';
import type { Sample } from './sample';

/** Width of an element, kept up to date, so SVG figures draw at their real size and text stays 12px. */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const r1 = (x: number) => Math.round(x * 10) / 10;

/** A small hover readout placed inside a relative figure. */
function Tip({ x, y, w, children }: { x: number; y: number; w: number; children: ReactNode }) {
  const left = Math.min(Math.max(0, x + 12), Math.max(0, w - 200));
  return (
    <div className="pointer-events-none absolute z-10 w-max max-w-[200px] rounded border border-rule bg-paper-3 px-3 py-2 text-sm shadow-pop" style={{ left, top: Math.max(0, y) }}>
      {children}
    </div>
  );
}

/** Figure 2: the rule's trades and three placebo runs' trades as marks along the years. */
export function Timelines({ s }: { s: Sample }) {
  const N = s.bars;
  const rows: { label: string; sub: string; trades: [number, number][]; cls: string }[] = [
    { label: 'The rule', sub: `${s.stats.trades} trades, ${Math.round(s.stats.exposure * 100)}% of days`, trades: s.trades, cls: 'fill-strat' },
    ...s.placebo.runTrades.map((t, i) => ({ label: `Placebo run ${i + 1}`, sub: 'the same trades, random dates', trades: t, cls: 'fill-dot' })),
  ];
  const years = [2005, 2010, 2015, 2020, 2025]
    .map((y) => ({ y, at: s.dates.findIndex((d) => d >= `${y}-01-01`) * 5 }))
    .filter((t) => t.at >= 0);
  return (
    <div className="flex flex-col gap-4">
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-1 items-center gap-x-6 gap-y-2 md:grid-cols-[200px_minmax(0,1fr)]">
          <div className="flex flex-col">
            <b className="font-medium text-ink">{r.label}</b>
            <span className="text-sm text-ink-3">{r.sub}</span>
          </div>
          <svg className="block h-6 w-full" viewBox={`0 0 ${N} 24`} preserveAspectRatio="none" role="img" aria-label={`${r.label}: ${r.trades.length} trades along the years`}>
            <rect className="fill-rule-2" x={0} y={11.5} width={N} height={1} />
            {r.trades.map(([e, d], i) => (
              <rect key={i} className={r.cls} x={e} y={0} width={Math.max(d + 1, 9)} height={24} />
            ))}
          </svg>
        </div>
      ))}
      <div className="grid grid-cols-1 gap-x-6 md:grid-cols-[200px_minmax(0,1fr)]">
        <div className="hidden md:block" />
        <div className="relative h-5 font-mono text-tick text-ink-3" aria-hidden="true">
          {years.map((t) => (
            <span key={t.y} className="absolute top-0" style={{ left: `${(t.at / N) * 100}%` }}>
              {t.y}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Figure 3: every placebo run's total return as one dot, on the petrol band. */
export function DotPlot({ s }: { s: Sample }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ x: number; k: number } | null>(null);
  const wide = W >= 720;
  const r = wide ? 4.5 : 3;
  const pitch = wide ? 10.5 : 7;
  const samples = s.placebo.samples;
  const actual = s.placebo.actual;
  const lo = Math.floor(Math.min(...samples) * 10) / 10 - 0.05;
  const hi = Math.ceil(Math.max(...samples, actual) * 10) / 10 + 0.05;
  const span = hi - lo;
  // Bins about one dot wide, so neighbouring columns never touch.
  const binW = W ? Math.max(0.01, Math.ceil(((pitch + 1) / W) * span * 100) / 100) : 0.02;
  const fx = (v: number) => ((v - lo) / span) * W;
  const bins = new Map<number, number[]>();
  for (const v of samples) {
    const k = Math.floor(v / binW);
    bins.set(k, [...(bins.get(k) ?? []), v]);
  }
  const maxC = Math.max(...[...bins.values()].map((a) => a.length));
  const top = wide ? 56 : 64;
  const H = top + maxC * pitch + 8;
  const base = H - 4;
  const xa = fx(actual);
  const xm = fx(s.placebo.median);
  const ticks = [-0.5, 0, 0.5, 1, 1.5, 2, 2.5].filter((v) => v >= lo && v <= hi);
  const hb = hover ? bins.get(hover.k) : null;
  return (
    <div ref={ref} className="relative">
      {W > 0 && (
        <svg
          width={W}
          height={H + 32}
          className="block overflow-visible font-mono"
          role="img"
          aria-label={`Dot plot of the ${samples.length} placebo runs' total returns. The rule made ${signedPct(actual, 1)}; ${s.placebo.atLeast} runs did at least as well; the median run made ${signedPct(s.placebo.median, 1)}.`}
          onPointerMove={(e) => {
            if (e.pointerType !== 'mouse') return;
            const b = e.currentTarget.getBoundingClientRect();
            const v = lo + ((e.clientX - b.left) / W) * span;
            const k = Math.floor(v / binW);
            setHover(bins.has(k) ? { x: e.clientX - b.left, k } : null);
          }}
          onPointerLeave={() => setHover(null)}
        >
          <line x1={0} x2={W} y1={base + 2} y2={base + 2} className="stroke-band-rule" />
          {ticks.map((v) => (
            <g key={v}>
              <line x1={fx(v)} x2={fx(v)} y1={base + 2} y2={base + 8} className="stroke-band-rule" />
              <text x={fx(v)} y={base + 26} textAnchor="middle" className="fill-on-band-2 text-tick">
                {v === 0 ? '0%' : signedPct(v, 0)}
              </text>
            </g>
          ))}
          {[...bins].map(([k, xs]) => {
            const cx = fx((k + 0.5) * binW);
            return xs
              .sort((a, b) => a - b)
              .map((v, j) => {
                const cy = base - r - j * pitch;
                return v >= actual ? (
                  <circle key={`${k}-${j}`} cx={r1(cx)} cy={r1(cy)} r={r - 0.75} className="fill-none stroke-on-band" strokeWidth={1.5} />
                ) : (
                  <circle key={`${k}-${j}`} cx={r1(cx)} cy={r1(cy)} r={r} className="fill-[var(--band-dot)]" opacity={hover && hover.k !== k ? 0.55 : 1} />
                );
              });
          })}
          <line x1={xm} x2={xm} y1={top - 20} y2={base} className="stroke-on-band-2" strokeWidth={1} />
          <line x1={xa} x2={xa} y1={top - 20} y2={base} className="stroke-on-band" strokeWidth={2} />
          {wide ? (
            <>
              <text x={xm + 8} y={top - 8} className="fill-on-band-2 font-sans text-sm font-medium">
                Median run {signedPct(s.placebo.median, 1)}
              </text>
              <text x={xa + 8} y={top - 8} className="fill-on-band font-sans text-sm font-semibold">
                The rule {signedPct(actual, 1)}
              </text>
              <text x={xa + 8} y={top + 12} className="fill-on-band-2 font-sans text-sm font-medium">
                {s.placebo.atLeast} runs at or above
              </text>
            </>
          ) : (
            <>
              <text x={xm - 6} y={top - 8} textAnchor="end" className="fill-on-band-2 font-sans text-sm font-medium">
                Median
              </text>
              <text x={xm - 6} y={top + 8} textAnchor="end" className="fill-on-band-2 font-sans text-sm font-medium">
                {signedPct(s.placebo.median, 1)}
              </text>
              <text x={xa - 6} y={top - 8} textAnchor="end" className="fill-on-band font-sans text-sm font-semibold">
                The rule
              </text>
              <text x={xa - 6} y={top + 8} textAnchor="end" className="fill-on-band font-sans text-sm font-semibold">
                {signedPct(actual, 1)}
              </text>
            </>
          )}
        </svg>
      )}
      {hover && hb && (
        <Tip x={hover.x} y={0} w={W}>
          <span className="font-mono text-ink">
            {signedPct(hover.k * binW, 0)} to {signedPct((hover.k + 1) * binW, 0)}
          </span>
          <br />
          <span className="text-ink-2">
            {hb.length} {hb.length === 1 ? 'run' : 'runs'}
            {hb.some((v) => v >= actual) ? `, ${hb.filter((v) => v >= actual).length} at or above the rule` : ''}
          </span>
        </Tip>
      )}
    </div>
  );
}

const PH = 248;

/** Figure 4: the close and its 200-day average in 2019 and 2020, with the rule's trades shaded. */
export function PricePlate({ s }: { s: Sample }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const w = s.win;
  const L = 40,
    R = 8,
    T = 12,
    B = 28;
  const pw = W - L - R,
    ph = PH - T - B;
  const vals = w.flatMap((r) => [r[1], r[2]]);
  const step = 50;
  const lo = Math.floor(Math.min(...vals) / step) * step;
  const hi = Math.ceil(Math.max(...vals) / step) * step;
  const fx = (i: number) => L + (i / (w.length - 1)) * pw;
  const fy = (v: number) => T + ((hi - v) / (hi - lo)) * ph;
  const byOff = new Map(w.map((r, i) => [r[3], i]));
  const shades: [number, number][] = [];
  for (const [e, d] of s.trades) {
    const a = byOff.get(e);
    if (a == null) continue;
    shades.push([a, byOff.get(e + d) ?? a + d]);
  }
  const path = (k: 1 | 2) => 'M' + w.map((r, i) => `${r1(fx(i))} ${r1(fy(r[k]))}`).join(' ');
  const grid: number[] = [];
  for (let v = lo + step; v < hi; v += step) grid.push(v);
  const months = ['2019-01', '2019-07', '2020-01', '2020-07'].map((m, j) => ({ i: w.findIndex((r) => r[0] >= m), lab: j % 2 ? 'Jul' : m.slice(0, 4) }));
  const crash = w.findIndex((r) => r[0] >= '2020-02-01' && r[1] < r[2]);
  return (
    <div ref={ref} className="relative">
      {W > 0 && (
        <svg
          width={W}
          height={PH}
          className="block font-mono"
          role="img"
          aria-label={`${s.symbol} daily close in 2019 and 2020 with its 200-day average and the rule's trades shaded`}
          onPointerMove={(e) => {
            if (e.pointerType !== 'mouse') return;
            const b = e.currentTarget.getBoundingClientRect();
            const i = Math.round(((e.clientX - b.left - L) / pw) * (w.length - 1));
            setHover(i >= 0 && i < w.length ? i : null);
          }}
          onPointerLeave={() => setHover(null)}
        >
          {grid.map((v) => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={fy(v)} y2={fy(v)} className="stroke-grid" />
              <text x={L - 8} y={fy(v) + 4} textAnchor="end" className="fill-ink-3 text-tick">
                {v}
              </text>
            </g>
          ))}
          {shades.map(([a, b], i) => (
            <rect key={i} x={r1(fx(a))} y={T} width={r1(Math.max(fx(b) - fx(a), 2))} height={ph} className="fill-strat" opacity={0.28} />
          ))}
          {/* The tint alone is too faint to carry the trades (1.5:1), so each one also gets a solid petrol bar on the baseline (above 3:1 in both themes). */}
          {shades.map(([a, b], i) => (
            <rect key={`bar${i}`} x={r1(fx(a))} y={T + ph - 4} width={r1(Math.max(fx(b) - fx(a), 2))} height={4} className="fill-strat" />
          ))}
          <path d={path(2)} fill="none" className="stroke-dot" strokeWidth={1.5} />
          <path d={path(1)} fill="none" className="stroke-ink" strokeWidth={1.5} strokeLinejoin="round" />
          <line x1={L} x2={W - R} y1={T + ph} y2={T + ph} className="stroke-axis" />
          {months.map((m) => (
            <text key={m.i} x={fx(m.i)} y={PH - 8} className="fill-ink-3 text-tick">
              {m.lab}
            </text>
          ))}
          {crash > 0 && (
            <>
              <line x1={fx(crash)} x2={fx(crash)} y1={T} y2={T + ph} className="stroke-axis" />
              <text x={fx(crash) - 6} y={T + 14} textAnchor="end" className="fill-ink-2 stroke-paper font-sans text-sm" strokeWidth={4} paintOrder="stroke" strokeLinejoin="round">
                No trades below
              </text>
              <text x={fx(crash) - 6} y={T + 30} textAnchor="end" className="fill-ink-2 stroke-paper font-sans text-sm" strokeWidth={4} paintOrder="stroke" strokeLinejoin="round">
                the average
              </text>
            </>
          )}
          {hover != null && <line x1={fx(hover)} x2={fx(hover)} y1={T} y2={T + ph} className="stroke-ink-3" />}
        </svg>
      )}
      {hover != null && (
        <Tip x={fx(hover)} y={T} w={W}>
          <span className="font-mono text-ink-3">{w[hover][0]}</span>
          <br />
          <span className="font-mono text-ink">{num(w[hover][1])}</span> <span className="text-ink-2">close</span>
          <br />
          <span className="font-mono text-ink">{num(w[hover][2])}</span> <span className="text-ink-2">200-day average</span>
        </Tip>
      )}
    </div>
  );
}

/** Figure 5: growth of $1, the rule against buy and hold, on a log scale. */
export function EquityPlate({ s }: { s: Sample }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const L = 40,
    R = 92,
    T = 12,
    B = 28;
  const pw = W - L - R,
    ph = PH - T - B;
  const all = [...s.equity, ...s.bench];
  const lo = Math.log(Math.min(...all) * 0.95);
  const hi = Math.log(Math.max(...all) * 1.08);
  const n = s.equity.length;
  const fx = (i: number) => L + (i / (n - 1)) * pw;
  const fy = (v: number) => T + ((hi - Math.log(v)) / (hi - lo)) * ph;
  const p = (a: number[]) => 'M' + a.map((v, i) => `${r1(fx(i))} ${r1(fy(v))}`).join(' ');
  const gridV = [0.5, 1, 2, 4, 8, 16, 32].filter((v) => Math.log(v) >= lo && Math.log(v) <= hi);
  const firstY = +s.first.slice(0, 4);
  const lastY = +s.last.slice(0, 4);
  const yrs = [firstY, Math.round(firstY + (lastY - firstY) / 3), Math.round(firstY + (2 * (lastY - firstY)) / 3), lastY];
  const eS = s.equity[n - 1],
    eH = s.bench[n - 1];
  const close = Math.abs(fy(eS) - fy(eH)) < 40;
  const yS = close && fy(eS) > fy(eH) ? fy(eH) + 40 : fy(eS);
  return (
    <div ref={ref} className="relative">
      {W > 0 && (
        <svg
          width={W}
          height={PH}
          className="block font-mono"
          role="img"
          aria-label={`Growth of $1 on a log scale: the rule ended at $${num(eS)}, buy and hold at $${num(eH)}`}
          onPointerMove={(e) => {
            if (e.pointerType !== 'mouse') return;
            const b = e.currentTarget.getBoundingClientRect();
            const i = Math.round(((e.clientX - b.left - L) / pw) * (n - 1));
            setHover(i >= 0 && i < n ? i : null);
          }}
          onPointerLeave={() => setHover(null)}
        >
          {gridV.map((v) => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={fy(v)} y2={fy(v)} className={v === 1 ? 'stroke-axis' : 'stroke-grid'} />
              <text x={L - 8} y={fy(v) + 4} textAnchor="end" className="fill-ink-3 text-tick">
                ${v}
              </text>
            </g>
          ))}
          {yrs.map((y, j) => (
            <text key={y} x={fx(j === 3 ? n - 1 : Math.max(0, s.dates.findIndex((d) => d >= `${y}-01-01`)))} y={PH - 8} textAnchor={j === 3 ? 'end' : 'start'} className="fill-ink-3 text-tick">
              {y}
            </text>
          ))}
          <path d={p(s.bench)} fill="none" className="stroke-hold" strokeWidth={1.25} strokeLinejoin="round" />
          <path d={p(s.equity)} fill="none" className="stroke-paper" strokeWidth={5} strokeLinejoin="round" />
          <path d={p(s.equity)} fill="none" className="stroke-strat" strokeWidth={2} strokeLinejoin="round" />
          <circle cx={fx(n - 1)} cy={fy(eH)} r={4} className="fill-hold" />
          <circle cx={fx(n - 1)} cy={fy(eS)} r={4} className="fill-strat" />
          <text x={W - R + 10} y={fy(eH) - 2} className="fill-ink font-sans text-sm font-medium">
            Buy and hold
          </text>
          <text x={W - R + 10} y={fy(eH) + 14} className="fill-ink-2 text-tick">
            {signedPct(s.stats.buyHoldReturn, 0)}
          </text>
          <text x={W - R + 10} y={yS - 2} className="fill-ink font-sans text-sm font-medium">
            The rule
          </text>
          <text x={W - R + 10} y={yS + 14} className="fill-ink-2 text-tick">
            {signedPct(s.stats.totalReturn, 0)}
          </text>
          {hover != null && (
            <>
              <line x1={fx(hover)} x2={fx(hover)} y1={T} y2={T + ph} className="stroke-ink-3" />
              <circle cx={fx(hover)} cy={fy(s.equity[hover])} r={3.5} className="fill-strat stroke-paper" strokeWidth={2} />
              <circle cx={fx(hover)} cy={fy(s.bench[hover])} r={3.5} className="fill-hold stroke-paper" strokeWidth={2} />
            </>
          )}
        </svg>
      )}
      {hover != null && (
        <Tip x={fx(hover)} y={T} w={W - R}>
          <span className="font-mono text-ink-3">{s.dates[hover]}</span>
          <br />
          <span className="font-mono text-ink">${num(s.equity[hover])}</span> <span className="text-ink-2">the rule</span>
          <br />
          <span className="font-mono text-ink">${num(s.bench[hover])}</span> <span className="text-ink-2">buy and hold</span>
        </Tip>
      )}
    </div>
  );
}

/** Figure 6: the optimizer's grid, in-sample Sharpe ratio on the six-step petrol ramp. */
export function HeatPlate({ s }: { s: Sample }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<string | null>(null);
  const xs = [...new Set(s.opt.cells.map((c) => c.x))].sort((a, b) => a - b);
  const ys = [...new Set(s.opt.cells.map((c) => c.y))].sort((a, b) => b - a);
  const L = 40,
    T = 4,
    B = 40;
  const cw = (W - L) / xs.length,
    ch = (PH - T - B) / ys.length;
  const vals = s.opt.cells.map((c) => c.s).filter((v): v is number => v != null);
  const lo = Math.min(...vals),
    hi = Math.max(...vals);
  const hc = hover ? s.opt.cells.find((c) => `${c.x}|${c.y}` === hover) : null;
  return (
    <div ref={ref} className="relative">
      {W > 0 && (
        <svg width={W} height={PH} className="block font-mono" role="img" aria-label={`In-sample Sharpe ratio for ${s.opt.cells.length} settings; the best is buy below ${s.opt.best.x}, sell above ${s.opt.best.y}`} onPointerLeave={() => setHover(null)}>
          {s.opt.cells.map((c) => {
            const i = xs.indexOf(c.x),
              j = ys.indexOf(c.y);
            const step = c.s == null ? -1 : Math.min(5, Math.floor(((c.s - lo) / (hi - lo || 1)) * 6));
            const x = L + i * cw,
              y = T + j * ch;
            const best = c.x === s.opt.best.x && c.y === s.opt.best.y;
            const cur = c.x === s.opt.current.x && c.y === s.opt.current.y;
            return (
              <g key={`${c.x}|${c.y}`} onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(`${c.x}|${c.y}`)}>
                <rect x={r1(x + 1)} y={r1(y + 1)} width={r1(cw - 2)} height={r1(ch - 2)} rx={2} style={{ fill: step < 0 ? 'transparent' : `var(--hm-${step})` }} className={best ? 'stroke-ink' : hover === `${c.x}|${c.y}` ? 'stroke-ink-3' : ''} strokeWidth={best ? 2 : 1} />
                {cw > 38 && (
                  <text x={r1(x + cw / 2)} y={r1(y + ch / 2 + 4)} textAnchor="middle" className="text-tick" style={{ fill: step >= 4 ? 'var(--hm-ink-strong)' : 'var(--hm-ink)' }}>
                    {c.s == null ? '·' : num(c.s)}
                  </text>
                )}
                {cur && <circle cx={r1(x + 7)} cy={r1(y + 7)} r={2.5} style={{ fill: step >= 4 ? 'var(--hm-ink-strong)' : 'var(--hm-ink)' }} />}
              </g>
            );
          })}
          {xs.map((v, i) => (
            <text key={v} x={r1(L + i * cw + cw / 2)} y={PH - 24} textAnchor="middle" className="fill-ink-3 text-tick">
              {v}
            </text>
          ))}
          {ys.map((v, j) => (
            <text key={v} x={L - 8} y={r1(T + j * ch + ch / 2 + 4)} textAnchor="end" className="fill-ink-3 text-tick">
              {v}
            </text>
          ))}
          <text x={L + (W - L) / 2} y={PH - 4} textAnchor="middle" className="fill-ink-3 text-tick">
            Buy when RSI(2) falls below
          </text>
        </svg>
      )}
      {hc && (
        <Tip x={L + xs.indexOf(hc.x) * cw + cw / 2} y={T + (ys.indexOf(hc.y) + 1) * ch} w={W}>
          <span className="text-ink-2">
            Buy below {hc.x}, sell above {hc.y}
          </span>
          <br />
          <span className="font-mono text-ink">Sharpe {hc.s == null ? 'not judged' : num(hc.s)}</span>
        </Tip>
      )}
    </div>
  );
}

/** The footer motif: the rule's trades as a strip along the top edge. */
export function TradeStrip({ s }: { s: Sample }) {
  return (
    <svg className="block h-4 w-full" viewBox={`0 0 ${s.bars} 16`} preserveAspectRatio="none" aria-hidden="true">
      {s.trades.map(([e, d], i) => (
        <rect key={i} x={e} y={0} width={Math.max(d + 1, 10)} height={16} className="fill-foot-strip" />
      ))}
    </svg>
  );
}
