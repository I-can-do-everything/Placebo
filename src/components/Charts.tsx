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

const OVERLAY_COLORS = ['#338ced', '#e76624', '#9887ef', '#d28e05', '#e24d8b'];
const UP = '#00a888';
const DOWN = '#eb6263';

const baseOptions = {
  layout: {
    background: { type: ColorType.Solid, color: '#191919' },
    textColor: '#9c9c9c',
    fontSize: 11,
    panes: { separatorColor: '#2c2c2c', separatorHoverColor: '#3a3a3a', enableResize: true },
    attributionLogo: false,
  },
  grid: { vertLines: { color: '#232323' }, horzLines: { color: '#232323' } },
  rightPriceScale: { borderColor: '#2c2c2c' },
  timeScale: { borderColor: '#2c2c2c' },
  crosshair: { mode: CrosshairMode.Normal },
  autoSize: true,
};

const t = (day: number) => (day * 86400) as UTCTimestamp;
const toLine = (days: number[], vals: number[], s: number, e: number) => {
  const out: ({ time: Time; value: number } | { time: Time })[] = [];
  for (let i = s; i < e; i++) out.push(Number.isFinite(vals[i]) ? { time: t(days[i]), value: vals[i] } : { time: t(days[i]) });
  return out;
};

type IndOperand = Extract<Operand, { type: 'indicator' }>;

export function PriceChart({
  bars,
  start,
  end,
  indicators,
  result,
  logScale,
}: {
  bars: SymbolBars;
  start: number;
  end: number;
  indicators: IndOperand[];
  result: BacktestResult | null;
  logScale: boolean;
}) {
  const el = useRef<HTMLDivElement>(null);
  const rangeRef = useRef<LogicalRange | null>(null);
  const [readout, setReadout] = useState<{ o: number; h: number; l: number; c: number; date: string } | null>(null);

  // group indicators: one entry per (id, params), with all plottable outputs
  const groups = useMemo(() => {
    const m = new Map<string, { id: string; params: number[]; label: string }>();
    for (const o of indicators) {
      const key = `${o.id}|${o.params.join(',')}`;
      if (!m.has(key)) m.set(key, { id: o.id, params: o.params, label: operandLabel({ ...o, output: INDICATOR_MAP[o.id].outputs[0] }).replace(/ \w+$/, '') });
    }
    return [...m.values()];
  }, [indicators]);

  const overlays = groups.filter((g) => INDICATOR_MAP[g.id].pane === 'overlay');
  const panes = groups.filter((g) => INDICATOR_MAP[g.id].pane === 'separate');

  useEffect(() => {
    if (!el.current) return;
    const chart: IChartApi = createChart(el.current, {
      ...baseOptions,
      rightPriceScale: { ...baseOptions.rightPriceScale, mode: logScale ? 1 : 0 },
      timeScale: { ...baseOptions.timeScale, minBarSpacing: 0.05 },
    });
    const cache = new SeriesCache(bars);
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: UP,
      downColor: DOWN,
      borderVisible: false,
      wickUpColor: UP,
      wickDownColor: DOWN,
      priceLineVisible: false,
    });
    const data = [];
    for (let i = start; i < end; i++) data.push({ time: t(bars.d[i]), open: bars.o[i], high: bars.h[i], low: bars.l[i], close: bars.c[i] });
    candles.setData(data);

    overlays.forEach((g, gi) => {
      const def = INDICATOR_MAP[g.id];
      const color = OVERLAY_COLORS[gi % OVERLAY_COLORS.length];
      const plottable = def.outputs.filter((o) => !['percentB', 'width', 'direction'].includes(o));
      plottable.forEach((out) => {
        const series = cache.get({ type: 'indicator', id: g.id, params: g.params, output: out }) as number[];
        const s = chart.addSeries(LineSeries, {
          color,
          lineWidth: out === 'middle' || plottable.length === 1 ? 2 : 1,
          lineStyle: out === 'middle' ? LineStyle.Dashed : LineStyle.Solid,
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
      const outs = def.outputs.filter((o) => !['percentB', 'width', 'direction'].includes(o));
      outs.forEach((out, oi) => {
        const series = cache.get({ type: 'indicator', id: g.id, params: g.params, output: out }) as number[];
        if (out === 'hist') {
          const h = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, paneIndex);
          const d = [];
          for (let i = start; i < end; i++)
            d.push(Number.isFinite(series[i]) ? { time: t(bars.d[i]), value: series[i], color: series[i] >= 0 ? '#00a88866' : '#eb626366' } : { time: t(bars.d[i]) });
          h.setData(d);
        } else {
          const s = chart.addSeries(LineSeries, { color: OVERLAY_COLORS[oi % OVERLAY_COLORS.length], lineWidth: 2, priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: false }, paneIndex);
          s.setData(toLine(bars.d, series, start, end));
          if (oi === 0) def.levels?.forEach((lv) => s.createPriceLine({ price: lv, color: '#555', lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false }));
        }
      });
    });
    const allPanes = chart.panes();
    allPanes.forEach((p, i) => i > 0 && p.setHeight(110));

    if (result) {
      const markers: SeriesMarker<Time>[] = [];
      const long = result.trades[0]?.side !== 'short';
      for (const tr of result.trades) {
        markers.push({ time: t(bars.d[tr.entryIndex]), position: long ? 'belowBar' : 'aboveBar', color: '#338ced', shape: long ? 'arrowUp' : 'arrowDown', text: long ? 'B' : 'S' });
        markers.push({
          time: t(bars.d[tr.exitIndex]),
          position: long ? 'aboveBar' : 'belowBar',
          color: '#e76624',
          shape: long ? 'arrowDown' : 'arrowUp',
          text: `${tr.returnPct >= 0 ? '+' : ''}${(tr.returnPct * 100).toFixed(1)}%`,
        });
      }
      markers.sort((a, b) => (a.time as number) - (b.time as number));
      createSeriesMarkers(candles, markers);
    }

    if (rangeRef.current) chart.timeScale().setVisibleLogicalRange(rangeRef.current);
    else chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, end - start - 500), to: end - start + 5 });
    chart.timeScale().subscribeVisibleLogicalRangeChange((r) => (rangeRef.current = r));
    chart.subscribeCrosshairMove((p) => {
      const d = p.seriesData.get(candles) as { open: number; high: number; low: number; close: number } | undefined;
      if (d && p.time) setReadout({ o: d.open, h: d.high, l: d.low, c: d.close, date: new Date((p.time as number) * 1000).toISOString().slice(0, 10) });
      else setReadout(null);
    });
    return () => chart.remove();
  }, [bars, start, end, overlays, panes, result, logScale]);

  // reset zoom when symbol or window changes
  useEffect(() => {
    rangeRef.current = null;
  }, [bars, start, end]);

  const last = end - 1;
  const r = readout ?? { o: bars.o[last], h: bars.h[last], l: bars.l[last], c: bars.c[last], date: new Date(bars.d[last] * 86400000).toISOString().slice(0, 10) };
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span className="font-mono text-ink-2">
          {r.date} <span className="text-ink-3">O</span> {r.o.toFixed(2)} <span className="text-ink-3">H</span> {r.h.toFixed(2)} <span className="text-ink-3">L</span> {r.l.toFixed(2)}{' '}
          <span className="text-ink-3">C</span> <span className={r.c >= r.o ? 'text-[#00a888]' : 'text-[#eb6263]'}>{r.c.toFixed(2)}</span>
        </span>
        {overlays.map((g, i) => (
          <span key={g.label} className="inline-flex items-center gap-1.5 text-ink-2">
            <span className="inline-block h-0.5 w-4" style={{ background: OVERLAY_COLORS[i % OVERLAY_COLORS.length] }} />
            {g.label}
          </span>
        ))}
        {result && (
          <span className="inline-flex items-center gap-3 text-ink-2">
            <span className="text-[#338ced]">▲ entry</span>
            <span className="text-[#e76624]">▼ exit</span>
          </span>
        )}
      </div>
      <div ref={el} style={{ height: 440 + panes.length * 110 }} className="w-full" />
      {panes.length > 0 && <div className="mt-1 text-[11px] text-ink-3">Lower panes: {panes.map((p) => p.label).join(' · ')}</div>}
    </div>
  );
}

const compactUsd = (v: number) => (Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e3 ? `$${(v / 1e3).toFixed(1)}k` : `$${v.toFixed(0)}`);

export function EquityChart({ bars, result, initial }: { bars: SymbolBars; result: BacktestResult; initial: number }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current) return;
    const chart = createChart(el.current, { ...baseOptions, timeScale: { ...baseOptions.timeScale, minBarSpacing: 0.01 } });
    const fmt = { type: 'custom' as const, formatter: compactUsd, minMove: 0.01 };
    const pctFmt = { type: 'custom' as const, formatter: (v: number) => `${v.toFixed(0)}%`, minMove: 0.01 };
    const strat = chart.addSeries(LineSeries, { color: '#338ced', lineWidth: 2, priceLineVisible: false, title: 'Strategy', priceFormat: fmt });
    const bh = chart.addSeries(LineSeries, { color: '#e76624', lineWidth: 2, priceLineVisible: false, title: 'Buy & hold', priceFormat: fmt });
    const days = bars.d.slice(result.start, result.end);
    strat.setData(result.equity.map((v, i) => ({ time: t(days[i]), value: v })));
    bh.setData(result.benchmark.map((v, i) => ({ time: t(days[i]), value: v })));
    strat.priceScale().applyOptions({ mode: 1 }); // log scale for equity only; the drawdown pane stays linear
    // drawdown pane: strategy as bars hanging from 0, buy & hold as a thin line
    const dd = chart.addSeries(
      BaselineSeries,
      { baseValue: { type: 'price', price: 0 }, bottomLineColor: '#338ced', bottomFillColor1: '#338ced55', bottomFillColor2: '#338ced55', topLineColor: '#338ced', topFillColor1: '#338ced00', topFillColor2: '#338ced00', lineWidth: 2, priceLineVisible: false, lastValueVisible: false, priceFormat: pctFmt },
      1,
    );
    dd.setData(drawdownSeries(result.equity).map((v, i) => ({ time: t(days[i]), value: v * 100 })));
    const ddb = chart.addSeries(LineSeries, { color: '#e7662499', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, priceFormat: pctFmt }, 1);
    ddb.setData(drawdownSeries(result.benchmark).map((v, i) => ({ time: t(days[i]), value: v * 100 })));
    dd.priceScale().applyOptions({ mode: 0, scaleMargins: { top: 0.05, bottom: 0.05 } });
    chart.panes()[1]?.setHeight(110);
    const fit = () => chart.timeScale().fitContent();
    fit();
    // autoSize lays out asynchronously; fit again once the container has its real size
    const raf = requestAnimationFrame(() => requestAnimationFrame(fit));
    return () => {
      cancelAnimationFrame(raf);
      chart.remove();
    };
  }, [bars, result, initial]);
  return <div ref={el} className="h-[400px] w-full" />;
}
