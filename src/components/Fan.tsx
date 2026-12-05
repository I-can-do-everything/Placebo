import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { token, useTheme } from '../lib/theme';
import { signedPct } from '../lib/format';

/**
 * Figure 1 of every view: the rule's growth of $1 as a petrol line through a grey cloud of the
 * placebo runs, with a marginal dot histogram of where every run finished. The cloud is drawn on
 * a canvas (500 translucent paths, so density builds the cloud); the line, grid and labels are
 * SVG and HTML on top, so they stay crisp and take the theme's colours.
 */
export interface FanData {
  /** Offsets from the window start of each sampled point (same for every path). */
  index: number[];
  /** Each placebo run's growth of $1 at the sampled points. */
  paths: Float32Array[];
  /** The rule's growth of $1 at every bar of the window. */
  rule: number[];
  /** Day numbers of every bar of the window, for the time axis. */
  days: number[];
  /** Final total return of every run, and of the rule. */
  samples: number[];
  actual: number;
}

type MarginalMode = 'full' | 'mini' | 'none';

const yearOf = (d: number) => new Date(Math.floor(d) * 86400000).getUTCFullYear();

function quantile(sorted: number[] | Float64Array, q: number) {
  if (!sorted.length) return NaN;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[i];
}

function niceStep(span: number, target: number) {
  const raw = span / target;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2.5 : m < 7.5 ? 5 : 10) * p;
}

export function PlaceboFan({
  data,
  height,
  marginal = 'full',
  note,
  ariaLabel,
  tickYears,
}: {
  data: FanData;
  height: number;
  marginal?: MarginalMode;
  /** An annotation with a leader line to the rule at a given bar offset. */
  note?: { at: number; text: ReactNode; width?: number };
  ariaLabel: string;
  /** Years to label on the time axis; chosen automatically when left out. */
  tickYears?: number[];
}) {
  const { theme } = useTheme();
  const plotRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const H = height;
  const n = data.days.length;

  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The vertical scale: every run's range trimmed of its most extreme 0.2%, the rule and the finals.
  const scale = useMemo(() => {
    const all: number[] = [];
    const step = Math.max(1, Math.floor((data.paths.length * data.index.length) / 60000));
    let c = 0;
    for (const p of data.paths) for (let i = 0; i < p.length; i++) if (c++ % step === 0) all.push(p[i]);
    all.sort((a, b) => a - b);
    let lo = Math.min(quantile(all, 0.002), ...data.rule.filter((_, i) => i % 5 === 0), 1 + Math.min(...data.samples), 1 + data.actual);
    let hi = Math.max(quantile(all, 0.998), ...data.rule.filter((_, i) => i % 5 === 0), 1 + data.actual, 1 + quantile([...data.samples].sort((a, b) => a - b), 0.998));
    const log = hi / Math.max(lo, 1e-6) > 8;
    if (log) {
      lo = Math.max(lo, 0.02);
      const L0 = Math.log(lo),
        L1 = Math.log(hi);
      const pad = (L1 - L0) * 0.04;
      const a = L0 - pad,
        b = L1 + pad;
      const y = (g: number) => ((b - Math.log(Math.max(g, 1e-6))) / (b - a)) * H;
      const ticks: number[] = [];
      for (const base of [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]) if (Math.log(base) >= a && Math.log(base) <= b) ticks.push(base);
      return { y, ticks, log };
    }
    const pad = (hi - lo) * 0.05;
    lo -= pad;
    hi += pad;
    const s = niceStep(hi - lo, H > 320 ? 5 : 4);
    const ticks: number[] = [];
    for (let t = Math.ceil((lo - 1) / s) * s; t <= hi - 1 + 1e-9; t += s) ticks.push(+(1 + t).toFixed(6));
    const y = (g: number) => ((hi - g) / (hi - lo)) * H;
    return { y, ticks, log };
  }, [data, H]);

  const x = (offset: number) => (n <= 1 ? 0 : (offset / (n - 1)) * w);

  // Cloud on a canvas, redrawn on resize and theme change.
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !w) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(H * dpr);
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, H);
    ctx.strokeStyle = token('cloud') || '#857e73';
    ctx.globalAlpha = Number(token('cloud-op')) || 0.09;
    ctx.lineWidth = 1;
    ctx.lineJoin = 'round';
    const xs = data.index.map((k) => x(k));
    for (const p of data.paths) {
      ctx.beginPath();
      ctx.moveTo(xs[0], scale.y(p[0]));
      for (let i = 1; i < p.length; i++) ctx.lineTo(xs[i], scale.y(p[i]));
      ctx.stroke();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, w, H, scale, theme]);

  const rulePath = useMemo(() => {
    if (!w) return '';
    const stride = Math.max(1, Math.floor(n / 1600));
    let d = '';
    for (let i = 0; i < n; i += stride) d += `${d ? 'L' : 'M'}${x(i).toFixed(1)} ${scale.y(data.rule[i]).toFixed(1)}`;
    d += `L${x(n - 1).toFixed(1)} ${scale.y(data.rule[n - 1]).toFixed(1)}`;
    return d;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, w, scale]);

  const years = useMemo(() => {
    const first = yearOf(data.days[0]);
    const last = yearOf(data.days[n - 1]);
    const span = last - first;
    const every = tickYears ? 0 : span > 30 ? 10 : span > 14 ? 5 : span > 6 ? 2 : 1;
    const want = tickYears ?? Array.from({ length: span + 1 }, (_, i) => first + i).filter((y) => y % every === 0);
    const out: { year: number; at: number }[] = [];
    for (const y of want) {
      const at = data.days.findIndex((d) => yearOf(d) >= y);
      if (at > 0 || (at === 0 && yearOf(data.days[0]) === y)) out.push({ year: y, at });
    }
    if (!out.length) out.push({ year: first, at: 0 });
    return out;
  }, [data, n, tickYears]);

  const sortedFinals = useMemo(() => [...data.samples].sort((a, b) => a - b), [data]);
  const median = quantile(sortedFinals, 0.5);
  const atLeast = data.samples.filter((s) => s >= data.actual).length;

  // Marginal dot histogram: bins one dot-pitch tall in screen space, dots stacked to the right.
  const MW = marginal === 'full' ? 208 : marginal === 'mini' ? 148 : 0;
  const LW = marginal === 'full' ? 176 : 0;
  const dots = useMemo(() => {
    if (marginal === 'none') return null;
    const r = marginal === 'full' ? 2.5 : 2;
    const pitch = marginal === 'full' ? 6 : 4.4;
    const bins = new Map<number, number[]>();
    for (const s of data.samples) {
      const k = Math.floor(scale.y(1 + s) / pitch);
      const arr = bins.get(k) ?? [];
      arr.push(s);
      bins.set(k, arr);
    }
    const maxC = Math.max(...[...bins.values()].map((a) => a.length));
    const dx = Math.min(pitch, (MW - 2 * r - 2) / Math.max(1, maxC - 1));
    const out: { cx: number; cy: number; ring: boolean }[] = [];
    for (const [k, xs] of bins) {
      xs.sort((a, b) => a - b).forEach((s, j) => out.push({ cx: r + 1 + j * dx, cy: (k + 0.5) * pitch, ring: s >= data.actual }));
    }
    return { r, out };
  }, [data, scale, marginal, MW]);

  const ya = scale.y(1 + data.actual);
  const ym = scale.y(1 + median);
  const endY = scale.y(data.rule[n - 1]);

  const hoverInfo = useMemo(() => {
    if (hover == null) return null;
    // nearest sampled point
    let j = 0;
    while (j < data.index.length - 1 && data.index[j + 1] <= hover) j++;
    const k = data.index[j];
    const vals = Float64Array.from(data.paths, (p) => p[j]).sort();
    return { k, j, lo: quantile(vals, 0.05), mid: quantile(vals, 0.5), hi: quantile(vals, 0.95) };
  }, [hover, data]);

  const fmtDay = (d: number) => new Date(Math.floor(d) * 86400000).toISOString().slice(0, 10);
  const tickLabel = (g: number) => (Math.abs(g - 1) < 1e-9 ? '0%' : signedPct(g - 1, 0));

  return (
    <div className="relative select-none">
      <div className="flex items-stretch">
        <div className="relative w-11 shrink-0 font-mono text-tick text-ink-3 sm:w-14" style={{ height: H }} aria-hidden="true">
          {scale.ticks.map((t) => (
            <span key={t} className="absolute right-3 -translate-y-1/2" style={{ top: scale.y(t) }}>
              {tickLabel(t)}
            </span>
          ))}
        </div>
        <div
          ref={plotRef}
          className="relative min-w-0 flex-1"
          style={{ height: H }}
          onPointerMove={(e) => {
            if (e.pointerType !== 'mouse' || !w) return;
            const r = e.currentTarget.getBoundingClientRect();
            setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / w) * (n - 1)))));
          }}
          onPointerLeave={() => setHover(null)}
        >
          <svg className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
            {scale.ticks.map((t) => (
              <line key={t} x1={0} x2={w} y1={scale.y(t)} y2={scale.y(t)} stroke={Math.abs(t - 1) < 1e-9 ? 'var(--axis)' : 'var(--grid)'} strokeWidth={1} />
            ))}
          </svg>
          <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
          <svg className="absolute inset-0 h-full w-full overflow-visible" role="img" aria-label={ariaLabel}>
            <path d={rulePath} fill="none" stroke="var(--paper)" strokeWidth={5} strokeLinejoin="round" strokeLinecap="round" />
            <path d={rulePath} fill="none" stroke="var(--strat)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {w > 0 && <circle cx={x(n - 1)} cy={endY} r={5} fill="var(--strat)" stroke="var(--paper)" strokeWidth={2} />}
            {hoverInfo && (
              <g>
                <line x1={x(hoverInfo.k)} x2={x(hoverInfo.k)} y1={0} y2={H} stroke="var(--ink-3)" strokeWidth={1} />
                <circle cx={x(hoverInfo.k)} cy={scale.y(data.rule[hoverInfo.k])} r={4} fill="var(--strat)" stroke="var(--paper)" strokeWidth={2} />
              </g>
            )}
          </svg>
          {note && w > 0 && (
            <>
              <span className="absolute w-px bg-ink-3" aria-hidden="true" style={{ left: x(note.at), top: 0.12 * H + 112, height: Math.max(8, scale.y(data.rule[note.at]) - 0.12 * H - 116) }} />
              <span className="absolute h-[7px] w-[7px] -translate-x-[3px] rounded-full bg-ink-3" aria-hidden="true" style={{ left: x(note.at), top: scale.y(data.rule[note.at]) - 4 }} />
              <p className="absolute border-l border-ink-3 pl-3 text-sm text-ink-2" style={{ left: x(note.at), top: 0.12 * H, width: note.width ?? 264, height: 112 }}>
                {note.text}
              </p>
            </>
          )}
          {hoverInfo && (
            <div className="pointer-events-none absolute top-2 z-10" style={{ left: Math.min(x(hoverInfo.k) + 12, Math.max(0, w - 248)) }}>
              <div className="min-w-56 rounded border border-rule bg-paper-3 px-4 py-3 text-sm shadow-pop">
                <div className="mb-1 font-mono text-ink-3">{fmtDay(data.days[hoverInfo.k])}</div>
                <div className="flex justify-between gap-4">
                  <span className="flex items-center gap-2 text-ink-2">
                    <span className="inline-block h-0.5 w-4 bg-strat" aria-hidden="true" />
                    The rule
                  </span>
                  <span className="font-mono text-ink">{signedPct(data.rule[hoverInfo.k] - 1, 1)}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="flex items-center gap-2 text-ink-2">
                    <span className="inline-block h-0.5 w-4 bg-dot" aria-hidden="true" />
                    Median run
                  </span>
                  <span className="font-mono text-ink">{signedPct(hoverInfo.mid - 1, 1)}</span>
                </div>
                <div className="flex justify-between gap-4 text-ink-3">
                  <span>Middle 90% of runs</span>
                  <span className="font-mono">
                    {signedPct(hoverInfo.lo - 1, 0)} to {signedPct(hoverInfo.hi - 1, 0)}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
        {dots && (
          <div className="relative ml-6 shrink-0" style={{ width: MW + LW, height: H }}>
            <svg width={MW} height={H} className="block overflow-visible" role="img" aria-label={`Where each of the ${data.samples.length} placebo runs finished, with the rule at ${signedPct(data.actual, 1)}`}>
              <line x1={0} x2={MW} y1={ym} y2={ym} stroke="var(--ink-3)" strokeWidth={1} />
              {dots.out.map((d, i) =>
                d.ring ? (
                  <circle key={i} cx={d.cx} cy={d.cy} r={dots.r - 0.6} fill="none" stroke="var(--ink-2)" strokeWidth={1.2} />
                ) : (
                  <circle key={i} cx={d.cx} cy={d.cy} r={dots.r} fill="var(--dot)" />
                ),
              )}
              <line x1={0} x2={MW} y1={ya} y2={ya} stroke="var(--strat)" strokeWidth={2} />
            </svg>
            {marginal === 'mini' && (
              <div className="absolute right-0 -translate-y-full pb-1 text-right font-mono text-tick text-ink" style={{ top: ya }}>
                rule {signedPct(data.actual, 1)}
              </div>
            )}
            {marginal === 'full' && (
              <>
                <div className="absolute flex -translate-y-1/2 flex-col whitespace-nowrap text-sm" style={{ top: ya, left: MW + 12 }}>
                  <b className="font-semibold text-ink">The rule</b>
                  <span className="font-mono text-ink">{signedPct(data.actual, 1)}</span>
                </div>
                <div className="absolute flex -translate-y-1/2 flex-col whitespace-nowrap text-sm" style={{ top: Math.abs(ym - ya) < 48 ? ya + 52 : ym, left: MW + 12 }}>
                  <b className="font-semibold text-ink">Median run</b>
                  <span className="font-mono text-ink">{signedPct(median, 1)}</span>
                </div>
                <div className="absolute -translate-y-1/2 whitespace-nowrap text-sm text-ink-3" style={{ top: Math.max(10, ya - 44), left: MW + 12 }}>
                  {atLeast} {atLeast === 1 ? 'run' : 'runs'} did at least as well
                </div>
              </>
            )}
          </div>
        )}
      </div>
      <div className="relative ml-11 h-8 font-mono text-tick text-ink-3 sm:ml-14" style={{ marginRight: dots ? MW + LW + 24 : 0 }} aria-hidden="true">
        {years.map((y, i) => (
          <span key={y.year} className="absolute top-2.5" style={{ left: x(y.at), transform: i === 0 && y.at === 0 ? 'none' : w - x(y.at) < 24 ? 'translateX(-100%)' : 'translateX(-50%)' }}>
            {y.year}
          </span>
        ))}
      </div>
    </div>
  );
}
