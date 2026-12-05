import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BaselineSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type DeepPartial,
  type ChartOptions,
  type IChartApi,
  type LogicalRange,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { INDICATOR_MAP } from '../core/indicators';
import { SeriesCache, operandLabel, type Operand } from '../core/strategy';
import type { BacktestResult } from '../core/engine';
import type { SymbolBars } from '../lib/data';
import { drawdownSeries } from '../core/metrics';
import { token, type Theme } from '../lib/theme';
import { useMedia } from '../lib/useMedia';
import { barTime, isIntraday, unitOf } from '../core/timeframe';
import { compactUsd, minus, money, pct, signedPct } from '../lib/format';
import { Legend, ViewToggle } from './ui';

/** Chart colors, read from the design tokens so both themes stay in one place (src/index.css). */
export function chartColors() {
  return {
    surface: token('paper'),
    ink: token('ink'),
    ink2: token('ink-2'),
    ink3: token('ink-3'),
    accent: token('brand'),
    grid: token('grid'),
    axis: token('axis'),
    candle: token('ink-2'),
    strat: token('strat'),
    hold: token('hold'),
    /** Indicator lines take the three slots after the rule's own petrol, in a fixed order. */
    series: [2, 3, 4].map((i) => token(`series-${i}`)),
    divNeg: token('series-2'),
    divPos: token('series-1'),
  };
}
export type ChartColors = ReturnType<typeof chartColors>;

/**
 * How the line in a given slot of one pane is drawn. Lines in a pane cross each other, so only
 * three hues pass the palette check on every pair. Slots 4 to 6 reuse those hues with a long dash
 * (hue and dash together tell them apart), and anything past six folds into a dotted ink-3 line,
 * which the legend still names. Hues are never cycled on their own.
 */
export function lineSlot(slot: number, c: Pick<ChartColors, 'series' | 'ink3'>): { color: string; style: LineStyle; kind: 'line' | 'dashed' | 'dotted' } {
  const n = c.series.length;
  if (slot < n) return { color: c.series[slot], style: LineStyle.Solid, kind: 'line' };
  if (slot < 2 * n) return { color: c.series[slot - n], style: LineStyle.LargeDashed, kind: 'dashed' };
  return { color: c.ink3, style: LineStyle.Dotted, kind: 'dotted' };
}

const MONO = "'Source Code Pro Variable', ui-monospace, Menlo, monospace";

function baseOptions(c: ChartColors): DeepPartial<ChartOptions> {
  return {
    layout: {
      background: { type: ColorType.Solid, color: c.surface },
      textColor: c.ink2,
      fontSize: 12,
      fontFamily: MONO,
      panes: { separatorColor: c.axis, separatorHoverColor: c.ink3, enableResize: true },
      attributionLogo: false,
    },
    grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
    // Edge ticks that would be cut by the pane's top or bottom are left out rather than clipped.
    rightPriceScale: { borderColor: c.axis, entireTextOnly: true },
    timeScale: { borderColor: c.axis },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: c.ink3, labelBackgroundColor: c.ink },
      horzLine: { color: c.ink3, labelBackgroundColor: c.ink },
    },
    // Vertical swipes scroll the page on phones instead of being captured by the chart.
    handleScroll: { vertTouchDrag: false },
    autoSize: true,
  };
}

/** Canvas text is drawn once; redraw after the web font arrives. */
function refontWhenReady(chart: IChartApi) {
  let alive = true;
  document.fonts?.ready.then(() => alive && chart.applyOptions({ layout: { fontFamily: MONO } }));
  return () => {
    alive = false;
  };
}

const t = (day: number) => Math.round(day * 86400) as UTCTimestamp;
const toLine = (days: number[], vals: number[], s: number, e: number) => {
  const out: ({ time: Time; value: number } | { time: Time })[] = [];
  for (let i = s; i < e; i++) out.push(Number.isFinite(vals[i]) ? { time: t(days[i]), value: vals[i] } : { time: t(days[i]) });
  return out;
};

type IndOperand = Extract<Operand, { type: 'indicator' }>;
const HIDDEN_OUTPUTS = ['percentB', 'width', 'direction'];

export function PriceChart({
  bars,
  start,
  end,
  indicators,
  result,
  logScale,
  theme,
}: {
  bars: SymbolBars;
  start: number;
  end: number;
  indicators: IndOperand[];
  result: BacktestResult | null;
  logScale: boolean;
  theme: Theme;
}) {
  const el = useRef<HTMLDivElement>(null);
  const rangeRef = useRef<LogicalRange | null>(null);
  const [readout, setReadout] = useState<{ o: number; h: number; l: number; c: number; date: string } | null>(null);
  const [colors, setColors] = useState<ChartColors | null>(null);
  const narrow = useMedia('(max-width: 639px)');
  const mainHeight = narrow ? 300 : 420;
  // Exit labels need about this many bars of room at the default zoom (500 bars, 180 on phones),
  // so labels are thinned greedily instead of piling up where trades cluster.
  const labelGap = narrow ? 16 : 20;
  const paneHeight = narrow ? 90 : 110;

  // group indicators: one entry per (id, params), with all plottable outputs
  const groups = useMemo(() => {
    const m = new Map<string, { id: string; params: number[]; label: string }>();
    for (const o of indicators) {
      const key = `${o.id}|${o.params.join(',')}`;
      if (!m.has(key)) m.set(key, { id: o.id, params: o.params, label: operandLabel({ ...o, output: INDICATOR_MAP[o.id].outputs[0] }).replace(/ \w+$/, '') });
    }
    return [...m.values()];
  }, [indicators]);

  const overlays = useMemo(() => groups.filter((g) => INDICATOR_MAP[g.id].pane === 'overlay'), [groups]);
  const panes = useMemo(() => groups.filter((g) => INDICATOR_MAP[g.id].pane === 'separate'), [groups]);
  // Every plotted line gets the next slot in one fixed order, overlays first, then the lower
  // panes' lines, so the legend never shows two lines in the same colour and dash until there
  // are more than six. Histograms use the diverging pair.
  const paneLines = useMemo(() => {
    let slot = overlays.length;
    return panes.flatMap((g) =>
      INDICATOR_MAP[g.id].outputs
        .filter((o) => !HIDDEN_OUTPUTS.includes(o) && o !== 'hist')
        .map((out, _i, all) => ({ key: `${g.id}|${g.params.join(',')}|${out}`, out, label: all.length > 1 && out.toLowerCase() !== g.id.toLowerCase() ? `${g.label} ${out}` : g.label, slot: slot++ })),
    );
  }, [overlays, panes]);

  useEffect(() => {
    if (!el.current) return;
    const c = chartColors();
    setColors(c);
    const base = baseOptions(c);
    const chart: IChartApi = createChart(el.current, {
      ...base,
      rightPriceScale: { ...base.rightPriceScale, mode: logScale ? 1 : 0 },
      timeScale: { ...base.timeScale, minBarSpacing: 0.05, timeVisible: isIntraday(bars.interval) },
    });
    const cache = new SeriesCache(bars);
    // Monochrome candles: rising bars are hollow, falling bars are filled, so direction never depends on color.
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: c.surface,
      downColor: c.candle,
      borderVisible: true,
      borderUpColor: c.candle,
      borderDownColor: c.candle,
      wickUpColor: c.candle,
      wickDownColor: c.candle,
      priceLineVisible: false,
      // No last-value tag: it covered the axis ticks, and the readout above the chart gives the close.
      lastValueVisible: false,
    });
    const data = [];
    for (let i = start; i < end; i++) data.push({ time: t(bars.d[i]), open: bars.o[i], high: bars.h[i], low: bars.l[i], close: bars.c[i] });
    candles.setData(data);
    candles.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.08 } });

    overlays.forEach((g, gi) => {
      const def = INDICATOR_MAP[g.id];
      const { color, style } = lineSlot(gi, c);
      const plottable = def.outputs.filter((o) => !HIDDEN_OUTPUTS.includes(o));
      plottable.forEach((out) => {
        const series = cache.get({ type: 'indicator', id: g.id, params: g.params, output: out }) as number[];
        const s = chart.addSeries(LineSeries, {
          color,
          lineWidth: out === 'middle' || plottable.length === 1 ? 2 : 1,
          lineStyle: out === 'middle' ? LineStyle.Dashed : style,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          ...(g.id === 'PSAR' ? { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 1.5 } : {}),
        });
        s.setData(toLine(bars.d, series, start, end));
      });
    });

    panes.forEach((g, pi) => {
      const def = INDICATOR_MAP[g.id];
      const paneIndex = pi + 1;
      const outs = def.outputs.filter((o) => !HIDDEN_OUTPUTS.includes(o));
      outs.forEach((out, oi) => {
        const series = cache.get({ type: 'indicator', id: g.id, params: g.params, output: out }) as number[];
        if (out === 'hist') {
          // polarity: the two diverging poles at a light wash
          const h = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, paneIndex);
          const d = [];
          for (let i = start; i < end; i++)
            d.push(Number.isFinite(series[i]) ? { time: t(bars.d[i]), value: series[i], color: series[i] >= 0 ? `${c.divPos}80` : `${c.divNeg}80` } : { time: t(bars.d[i]) });
          h.setData(d);
        } else {
          const slot = paneLines.find((l) => l.key === `${g.id}|${g.params.join(',')}|${out}`)?.slot ?? oi;
          const s = chart.addSeries(
            LineSeries,
            { color: lineSlot(slot, c).color, lineStyle: lineSlot(slot, c).style, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false },
            paneIndex,
          );
          s.setData(toLine(bars.d, series, start, end));
          // keep the top and bottom ticks of each lower pane clear of the pane dividers
          if (oi === 0) s.priceScale().applyOptions({ scaleMargins: { top: 0.14, bottom: 0.14 } });
          if (oi === 0) def.levels?.forEach((lv) => s.createPriceLine({ price: lv, color: c.ink3, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false }));
        }
      });
    });
    chart.panes().forEach((p, i) => i > 0 && p.setHeight(paneHeight));

    if (result) {
      const markers: SeriesMarker<Time>[] = [];
      const long = result.trades[0]?.side !== 'short';
      let lastLabel = -Infinity;
      for (const tr of result.trades) {
        markers.push({ time: t(bars.d[tr.entryIndex]), position: long ? 'belowBar' : 'aboveBar', color: c.ink, shape: long ? 'arrowUp' : 'arrowDown' });
        const label = tr.exitIndex - lastLabel >= labelGap;
        if (label) lastLabel = tr.exitIndex;
        markers.push({
          time: t(bars.d[tr.exitIndex]),
          position: long ? 'aboveBar' : 'belowBar',
          color: c.ink2,
          shape: long ? 'arrowDown' : 'arrowUp',
          text: label ? signedPct(tr.returnPct, 1) : undefined,
        });
      }
      markers.sort((a, b) => (a.time as number) - (b.time as number));
      createSeriesMarkers(candles, markers);
    }

    if (rangeRef.current) chart.timeScale().setVisibleLogicalRange(rangeRef.current);
    else chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, end - start - (narrow ? 180 : 500)), to: end - start + (narrow ? 8 : 12) }); // room on the right for the last exit label
    chart.timeScale().subscribeVisibleLogicalRangeChange((r) => (rangeRef.current = r));
    chart.subscribeCrosshairMove((p) => {
      const d = p.seriesData.get(candles) as { open: number; high: number; low: number; close: number } | undefined;
      if (d && p.time) setReadout({ o: d.open, h: d.high, l: d.low, c: d.close, date: barTime((p.time as number) / 86400, bars.interval) });
      else setReadout(null);
    });
    const unfont = refontWhenReady(chart);
    return () => {
      unfont();
      chart.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, start, end, overlays, panes, paneLines, result, logScale, theme, paneHeight, labelGap]);

  // reset zoom when symbol or window changes
  useEffect(() => {
    rangeRef.current = null;
  }, [bars, start, end]);

  const last = end - 1;
  const r = readout ?? { o: bars.o[last], h: bars.h[last], l: bars.l[last], c: bars.c[last], date: barTime(bars.d[last], bars.interval) };
  const change = bars.c[last] / bars.c[start] - 1;
  const up = r.c >= r.o;

  return (
    <figure>
      <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <span className="font-mono text-ink-2" aria-live="off">
          {r.date} <span className="text-ink-3">O</span> {r.o.toFixed(2)} <span className="text-ink-3">H</span> {r.h.toFixed(2)} <span className="text-ink-3">L</span> {r.l.toFixed(2)}{' '}
          <span className="text-ink-3">C</span>{' '}
          <span className="text-ink">
            <span aria-hidden="true">{up ? '▲' : '▼'}</span> {r.c.toFixed(2)}
          </span>
        </span>
        {colors && (
          <Legend
            items={[
              ...overlays.map((g, i) => ({ ...lineSlot(i, colors), label: g.label })),
              ...paneLines.map((l) => ({ ...lineSlot(l.slot, colors), label: `${l.label} (lower pane)` })),
            ]}
          />
        )}
        {result && (
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-2">
            <span className="whitespace-nowrap">
              <span aria-hidden="true">{result.trades[0]?.side === 'short' ? '▼' : '▲'}</span> Entry
            </span>
            <span>
              <span aria-hidden="true">{result.trades[0]?.side === 'short' ? '▲' : '▼'}</span> Exit, labelled with the trade return where there is room
            </span>
          </span>
        )}
      </div>
      <div ref={el} style={{ height: mainHeight + panes.length * paneHeight }} className="w-full" role="img" aria-label={`Price chart for ${bars.symbol}`} />
      <figcaption className="mt-3 max-w-[48rem] text-sm text-ink-3">
        <b className="font-semibold text-ink">Figure 2. </b>
        {unitOf(bars.interval).label} candles for {bars.symbol} from {barTime(bars.d[start], bars.interval)} to {barTime(bars.d[last], bars.interval)}: the close went from {bars.c[start].toFixed(2)} to {bars.c[last].toFixed(2)} ({signedPct(change, 1)}). Hollow
        candles closed higher than they opened and filled candles closed lower.
        {panes.length > 0 && ` Lower panes show ${panes.map((p) => p.label).join(', ')}.`}
        {result && ` ${result.trades.length} trades are marked on the chart and listed in full on the Trades tab.`} Drag to pan and scroll or pinch to zoom.
      </figcaption>
    </figure>
  );
}


/** Calendar-year returns and drawdowns for the table view of the equity chart. */
function yearly(bars: SymbolBars, result: BacktestResult) {
  const days = bars.d.slice(result.start, result.end);
  const rows: { year: number; strat: number; bh: number; dd: number; bhdd: number }[] = [];
  let i = 0;
  let prevS = result.equity[0];
  let prevB = result.benchmark[0];
  while (i < days.length) {
    const year = new Date(days[i] * 86400000).getUTCFullYear();
    let j = i;
    let peakS = prevS;
    let peakB = prevB;
    let dd = 0;
    let bhdd = 0;
    while (j < days.length && new Date(days[j] * 86400000).getUTCFullYear() === year) {
      peakS = Math.max(peakS, result.equity[j]);
      peakB = Math.max(peakB, result.benchmark[j]);
      dd = Math.min(dd, result.equity[j] / peakS - 1);
      bhdd = Math.min(bhdd, result.benchmark[j] / peakB - 1);
      j++;
    }
    rows.push({ year, strat: result.equity[j - 1] / prevS - 1, bh: result.benchmark[j - 1] / prevB - 1, dd, bhdd });
    prevS = result.equity[j - 1];
    prevB = result.benchmark[j - 1];
    i = j;
  }
  return rows;
}

export function EquityChart({ bars, result, initial, theme }: { bars: SymbolBars; result: BacktestResult; initial: number; theme: Theme }) {
  const el = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [colors, setColors] = useState<ChartColors | null>(null);
  const narrow = useMedia('(max-width: 639px)');

  useEffect(() => {
    if (!el.current || view !== 'chart') return;
    const c = chartColors();
    setColors(c);
    const base = baseOptions(c);
    const chart = createChart(el.current, {
      ...base,
      timeScale: { ...base.timeScale, minBarSpacing: 0.01, timeVisible: isIntraday(bars.interval) },
      // This chart always shows the whole period, so the wheel scrolls the page instead of zooming.
      handleScroll: false,
      handleScale: false,
    });
    const fmt = { type: 'custom' as const, formatter: compactUsd, minMove: 0.01 };
    const pctFmt = { type: 'custom' as const, formatter: (v: number) => `${minus(v.toFixed(0))}%`, minMove: 0.01 };
    // No series titles on the axis labels: the legend names the lines, and titled labels cover the data on phones.
    // No last-value tags: they sat on top of the ticks, and the caption gives both final values.
    const bh = chart.addSeries(LineSeries, { color: c.hold, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, priceFormat: fmt });
    const strat = chart.addSeries(LineSeries, { color: c.strat, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, priceFormat: fmt });
    const days = bars.d.slice(result.start, result.end);
    strat.setData(result.equity.map((v, i) => ({ time: t(days[i]), value: v })));
    bh.setData(result.benchmark.map((v, i) => ({ time: t(days[i]), value: v })));
    // log scale for equity only; the drawdown pane stays linear. Margins keep edge ticks clear of the pane divider.
    strat.priceScale().applyOptions({ mode: 1, scaleMargins: { top: 0.08, bottom: 0.08 } });
    // drawdown pane: strategy as a light wash hanging from 0, buy & hold as a thin line
    const dd = chart.addSeries(
      BaselineSeries,
      {
        baseValue: { type: 'price', price: 0 },
        bottomLineColor: c.strat,
        bottomFillColor1: `${c.strat}33`,
        bottomFillColor2: `${c.strat}33`,
        topLineColor: c.strat,
        topFillColor1: `${c.strat}00`,
        topFillColor2: `${c.strat}00`,
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        priceFormat: pctFmt,
      },
      1,
    );
    dd.setData(drawdownSeries(result.equity).map((v, i) => ({ time: t(days[i]), value: v * 100 })));
    const ddb = chart.addSeries(LineSeries, { color: c.hold, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, priceFormat: pctFmt }, 1);
    ddb.setData(drawdownSeries(result.benchmark).map((v, i) => ({ time: t(days[i]), value: v * 100 })));
    dd.priceScale().applyOptions({ mode: 0, scaleMargins: { top: 0.14, bottom: 0.06 } });
    chart.panes()[1]?.setHeight(narrow ? 90 : 110);

    const fit = () => chart.timeScale().fitContent();
    fit();
    // autoSize lays out asynchronously; fit again once the container has its real size
    const raf = requestAnimationFrame(() => requestAnimationFrame(fit));
    const unfont = refontWhenReady(chart);
    return () => {
      cancelAnimationFrame(raf);
      unfont();
      chart.remove();
    };
  }, [bars, result, initial, theme, view, narrow]);

  const rows = useMemo(() => (view === 'table' ? yearly(bars, result) : []), [view, bars, result]);
  const finalS = result.equity[result.equity.length - 1];
  const finalB = result.benchmark[result.benchmark.length - 1];
  const worst = Math.min(...drawdownSeries(result.equity));
  const worstB = Math.min(...drawdownSeries(result.benchmark));

  return (
    <figure>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        {colors ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <Legend
              items={[
                { color: colors.strat, label: 'The rule' },
                { color: colors.hold, label: 'Buy and hold' },
              ]}
            />
            {view === 'chart' && <span className="text-sm text-ink-3">Top: equity, log scale. Bottom: drawdown from peak.</span>}
          </div>
        ) : (
          <span />
        )}
        <ViewToggle value={view} onChange={setView} label="Show equity as" />
      </div>
      {view === 'chart' ? (
        <div ref={el} className="h-[340px] w-full sm:h-[400px]" role="img" aria-label="Equity curve and drawdown, the rule against buy and hold" />
      ) : (
        <div className="scroll-thin max-h-[400px] overflow-auto">
          <table className="table-rule dense text-sm">
            <caption className="sr-only">Calendar-year return and deepest drawdown, the rule against buy and hold</caption>
            <thead className="sticky top-0 bg-paper">
              <tr>
                <th scope="col">
                  Year
                </th>
                <th scope="col" className="text-right">
                  The rule
                </th>
                <th scope="col" className="text-right">
                  Buy and hold
                </th>
                <th scope="col" className="text-right">
                  Rule drawdown
                </th>
                <th scope="col" className="text-right">
                  Buy and hold drawdown
                </th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {rows.map((r) => (
                <tr key={r.year}>
                  <th scope="row" className="text-left font-normal text-ink-2">
                    {r.year}
                  </th>
                  <td className="text-right">{signedPct(r.strat)}</td>
                  <td className="text-right text-ink-2">{signedPct(r.bh)}</td>
                  <td className="text-right">{pct(r.dd)}</td>
                  <td className="text-right text-ink-2">{pct(r.bhdd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <figcaption className="mt-3 max-w-[48rem] text-sm text-ink-3">
        <b className="font-semibold text-ink">Figure 3. </b>Starting from {money(initial)}, the rule ended at {money(finalS)} and buying and holding ended at {money(finalB)}. The upper pane uses a log scale so equal percentage moves look equal; the lower
        pane shows how far each was below its previous high, with a worst drawdown of {pct(worst)} for the rule and {pct(worstB)} for buy and hold.
      </figcaption>
    </figure>
  );
}
