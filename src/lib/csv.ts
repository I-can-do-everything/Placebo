/**
 * Reading price files people export from other tools. Each dialect below was written against the
 * layout its tool documents or produces; the tests in csv.test.ts hold a sample of each.
 *
 *  - Yahoo Finance download: Date,Open,High,Low,Close,Adj Close,Volume (prices are rescaled by
 *    Adj Close / Close, so splits and dividends are allowed for).
 *  - TradingView "Export chart data": time,open,high,low,close,Volume and any plotted indicator
 *    columns, with the time as Unix seconds or as ISO 8601 with a UTC offset.
 *  - Stooq: Date,Open,High,Low,Close,Volume for daily files, Date,Time,... for intraday ones, and
 *    the bulk ASCII layout <TICKER>,<PER>,<DATE>,<TIME>,<OPEN>,... with 20240102 dates.
 *  - MetaTrader 5 (tab separated, <DATE> <TIME> <OPEN> ... <TICKVOL> <VOL> <SPREAD>, 2024.01.02
 *    dates) and MetaTrader 4 history exports (no header: 2024.01.02,13:00,open,high,low,close,volume).
 *  - Binance klines from data.binance.vision: twelve columns with no header (spot) or with an
 *    open_time header (futures); the open time is in milliseconds, or microseconds in spot files
 *    from 2025 on.
 *  - European exports: semicolons, dd.mm.yyyy dates and decimal commas (1.234,56).
 *  - Anything else with a header row naming at least a date and a close column, or a headerless
 *    file laid out as date, open, high, low, close and optionally volume.
 *
 * Times are kept as the wall-clock time written in the file. An ISO time with a UTC offset keeps
 * its local time and drops the offset, so a 09:30 New York bar still reads 09:30. Unix
 * timestamps, which carry no time zone, are read as UTC.
 */
import type { SymbolBars } from './data';
import { detectInterval, isIntraday } from '../core/timeframe';

export type Dialect = 'yahoo' | 'tradingview' | 'stooq' | 'stooq-ascii' | 'metatrader5' | 'metatrader4' | 'binance' | 'european' | 'generic';

export const DIALECT_LABEL: Record<Dialect, string> = {
  yahoo: 'a Yahoo Finance download',
  tradingview: 'a TradingView chart export',
  stooq: 'a Stooq file',
  'stooq-ascii': 'a Stooq bulk ASCII file',
  metatrader5: 'a MetaTrader 5 export',
  metatrader4: 'a MetaTrader 4 history export',
  binance: 'Binance klines',
  european: 'a European export with semicolons and decimal commas',
  generic: 'a plain date, open, high, low, close file',
};

export interface ParsedCsv extends SymbolBars {
  dialect: Dialect;
  interval: string;
  /** Sentences about rows skipped or choices made while reading, fit for the upload message. */
  notes: string[];
}

/** Earliest and latest times accepted from a file, as days since 1970-01-01. */
const MIN_DAY = Math.floor(Date.UTC(1900, 0, 1) / 86_400_000);
const maxDay = () => Math.floor(Date.now() / 86_400_000) + 366;
/** A file covering more than this many years is almost certainly a broken export. */
const MAX_SPAN_YEARS = 150;

const MIN = 60_000;
/** No price above this is believed: charts cannot draw beyond about 9e13, and no listed asset is near it. */
const MAX_PRICE = 1e12;
/** An open, high or low further than this factor from its own close is a broken cell, not a price. */
const MAX_BAR_RATIO = 100;

/** Split one line, honouring double quotes around cells that contain the delimiter. */
export function splitLine(line: string, delim: string): string[] {
  if (!line.includes('"')) return line.split(delim).map((c) => c.trim());
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else quoted = !quoted;
    } else if (ch === delim && !quoted) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function pickDelimiter(first: string): string {
  const count = (ch: string) => first.split(ch).length - 1;
  const tabs = count('\t');
  const semis = count(';');
  const commas = count(',');
  if (tabs > 0 && tabs >= commas && tabs >= semis) return '\t';
  if (semis > commas) return ';';
  return ',';
}

/** Minutes since 1970-01-01 from a clock time: 13:00, 13:00:00, 130000 or 1300. */
function clockMinutes(raw: string): number {
  const t = raw.trim();
  if (!t) return 0;
  let m = t.match(/^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/);
  if (!m) m = t.match(/^(\d{2})(\d{2})(\d{2})?$/);
  if (!m) return NaN;
  const h = +m[1];
  const mi = +m[2];
  if (h > 23 || mi > 59) return NaN;
  return h * 60 + mi;
}

const utcMinutes = (y: number, mo: number, d: number, h = 0, mi = 0) => {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return NaN;
  const ms = Date.UTC(y, mo - 1, d, h, mi);
  // Date.UTC rolls 31 February into March; a date that does not exist is not a date.
  return new Date(ms).getUTCDate() === d ? ms / MIN : NaN;
};

/**
 * A date or date-time cell as minutes since 1970-01-01. `dayFirst` settles 03/04/2024: the file
 * decides once, from its own dates, whether it writes day/month or month/day.
 */
export function parseDateCell(raw: string, dayFirst = false): number {
  const s = raw.trim().replace(/^"|"$/g, '');
  if (!s) return NaN;
  // Unix time in seconds, milliseconds or microseconds.
  if (/^\d{9,10}(\.\d+)?$/.test(s)) return Math.round(+s / 60);
  if (/^\d{12,13}$/.test(s)) return Math.round(+s / MIN);
  if (/^\d{15,16}$/.test(s)) return Math.round(+s / (MIN * 1000));
  // 20240102 (Stooq ASCII), optionally with a time.
  let m = s.match(/^(\d{4})(\d{2})(\d{2})(?:[ T](\d{2}):?(\d{2}))?$/);
  if (m) return utcMinutes(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0));
  // ISO and MetaTrader: 2024-01-02, 2024.01.02, 2024/01/02, with an optional time and offset.
  m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[ T,]+(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?\s*(?:Z|UTC|GMT|[+-]\d{2}:?\d{2})?$/i);
  if (m) return utcMinutes(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0));
  // dd.mm.yyyy (European) and mm/dd/yyyy or dd/mm/yyyy, with an optional time.
  m = s.match(/^(\d{1,2})([./-])(\d{1,2})\2(\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::\d{2})?)?$/);
  if (m) {
    const [a, b] = [+m[1], +m[3]];
    const euro = m[2] === '.';
    const [d, mo] = euro || dayFirst ? [a, b] : [b, a];
    return utcMinutes(+m[4], mo, d, +(m[5] ?? 0), +(m[6] ?? 0));
  }
  // Written-out dates such as "Jan 02, 2024", read as UTC so the day never shifts.
  if (!/[a-z]{3}/i.test(s) || !/\d{4}/.test(s)) return NaN;
  const ms = Date.parse(`${s} UTC`);
  return Number.isFinite(ms) ? Math.round(ms / MIN) : NaN;
}

const cleanCell = (raw: string) => raw.replace(/[$€£\s"']/g, '');

/**
 * A number cell. With `decimalComma` the comma is the decimal mark and dots group thousands
 * (1.234,56); otherwise the dot is the decimal mark and commas group thousands (1,234.56).
 */
function numberCell(raw: string | undefined, decimalComma: boolean): number {
  if (raw == null) return NaN;
  let t = cleanCell(raw);
  if (!t || /^(null|nan|n\/a|-)$/i.test(t)) return NaN;
  t = decimalComma ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  const m = t.match(/^(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([KMB])?$/i);
  if (!m) return NaN;
  const scale = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] ?? '').toUpperCase() as 'K'] ?? 1;
  return parseFloat(m[1]) * scale;
}

/**
 * Which decimal mark a file's price cells use, decided once for the whole file. A cell such as
 * 1,234.56 or 12.5 can only be a decimal point; 1.234,56 or 12,5 can only be a decimal comma; 1,234
 * and 1.234 could be either and settle nothing. A file that holds both kinds is refused rather than
 * guessed, because reading it either way would silently corrupt some of its prices.
 */
export function decimalMark(cells: Iterable<string>, delim: string): 'comma' | 'point' {
  let point = 0;
  let comma = 0;
  let groupedComma = false;
  let pointExample = '';
  let commaExample = '';
  for (const raw of cells) {
    const t = cleanCell(raw).replace(/[KMB]$/i, '');
    if (!/^-?[\d.,]*\d[\d.,]*$/.test(t)) continue;
    const lastDot = t.lastIndexOf('.');
    const lastComma = t.lastIndexOf(',');
    let kind: 'point' | 'comma' | null = null;
    if (lastDot >= 0 && lastComma >= 0) kind = lastDot > lastComma ? 'point' : 'comma';
    else if (lastComma >= 0) {
      if (/^-?\d{1,3}(,\d{3})+$/.test(t)) groupedComma = true;
      else kind = 'comma';
    } else if (lastDot >= 0 && !/^-?\d{1,3}(\.\d{3})+$/.test(t)) kind = 'point';
    if (kind === 'point') {
      point++;
      pointExample ||= raw.trim();
    } else if (kind === 'comma') {
      comma++;
      commaExample ||= raw.trim();
    }
  }
  if (point && comma)
    throw new Error(
      `The file writes some prices with a decimal point (${pointExample}) and others with a decimal comma (${commaExample}), so it cannot be read safely. Export it again with one number format`,
    );
  if (comma) return 'comma';
  if (point) return 'point';
  // Only cells like 1,234 or 1.234: a comma in a semicolon file is a decimal comma, as before.
  return groupedComma && delim === ';' ? 'comma' : 'point';
}

const norm = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .replace(/^"|"$/g, '')
    .replace(/[<>*]/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/[\s_.]+/g, ' ')
    .trim();

interface Layout {
  dialect: Dialect;
  date: number;
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  adj: number;
  volume: number;
  /** MetaTrader's tick volume, used when its real volume column is all zeros (as it is for FX). */
  tickVolume?: number;
  header: boolean;
}

const looksNumeric = (c: string) => /^-?[\d.,]+$/.test(c.trim());

function headerLayout(head: string[], delim: string): Layout | null {
  const exact = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const date = exact('date', 'datetime', 'date time', 'timestamp', 'open time', 'opentime', 'time', 'day', 'datum', 'gmt time', 'local time', 'data', 'fecha');
  if (date < 0) return null;
  const time = head[date] === 'date' ? exact('time') : -1;
  const open0 = exact('open', 'o', 'open price', 'opening price', 'eröffnung', 'erster', 'apertura');
  const high0 = exact('high', 'h', 'max', 'high price', 'hoch', 'höchst', 'massimo');
  const low0 = exact('low', 'l', 'min', 'low price', 'tief', 'tiefst', 'minimo');
  const close0 = exact('close', 'c', 'close/last', 'closing price', 'close price', 'last', 'price', 'schluss', 'schlusskurs', 'letzter', 'chiusura', 'cierre');
  const adj = head.findIndex((h) => h.startsWith('adj'));
  const starts = (name: string) => head.findIndex((h) => h.startsWith(name) && !/time|interest|int$/.test(h));
  const open = open0 >= 0 ? open0 : starts('open');
  const high = high0 >= 0 ? high0 : starts('high');
  const low = low0 >= 0 ? low0 : starts('low');
  const close = close0 >= 0 ? close0 : starts('close');
  const tickVolume = exact('tickvol', 'tick volume', 'tickvolume');
  let volume = exact('volume', 'vol', 'v', 'volumen', 'umsatz', 'base asset volume');
  if (volume < 0) volume = tickVolume;
  if (close < 0) return null;
  let dialect: Dialect = 'generic';
  if (head.includes('ticker') && head.includes('per')) dialect = 'stooq-ascii';
  else if (head.includes('tickvol') || head.includes('spread')) dialect = 'metatrader5';
  else if (head[date] === 'open time' || head.includes('close time') || head.includes('taker buy volume')) dialect = 'binance';
  else if (adj >= 0) dialect = 'yahoo';
  else if (head[date] === 'time' && head[open] === 'open') dialect = 'tradingview';
  else if (delim === ';') dialect = 'european';
  else if (time >= 0 || head.join(',') === 'date,open,high,low,close,volume' || head.join(',') === 'date,open,high,low,close') dialect = 'stooq';
  return { dialect, date, time, open, high, low, close, adj, volume, tickVolume, header: true };
}

function headerlessLayout(first: string[]): Layout | null {
  const n = first.length;
  const base = { adj: -1, header: false, time: -1 };
  // Binance klines: open time, open, high, low, close, volume, close time, then five more.
  if (n >= 11 && /^\d{12,16}$/.test(first[0]) && /^\d{12,16}$/.test(first[6]))
    return { ...base, dialect: 'binance', date: 0, open: 1, high: 2, low: 3, close: 4, volume: 5 };
  // MetaTrader 4: 2024.01.02,13:00,open,high,low,close,volume.
  if (n >= 6 && /^\d{4}\.\d{2}\.\d{2}$/.test(first[0]) && /^\d{1,2}:\d{2}(:\d{2})?$/.test(first[1]))
    return { ...base, dialect: 'metatrader4', date: 0, time: 1, open: 2, high: 3, low: 4, close: 5, volume: n > 6 ? 6 : -1 };
  if (n >= 5 && Number.isFinite(parseDateCell(first[0])) && first.slice(1, 5).every(looksNumeric))
    return { ...base, dialect: /^\d{4}\.\d{2}\.\d{2}$/.test(first[0]) ? 'metatrader4' : 'generic', date: 0, open: 1, high: 2, low: 3, close: 4, volume: n > 5 ? 5 : -1 };
  return null;
}

/**
 * Day/month order for a file's slash or dash dates, settled once from the file's own dates. A first
 * part above 12 means day first and a second part above 12 means month first. When every date
 * fits both, as in a monthly file dated on the 1st (01/02/2020), both readings are tried and the
 * one that gives the more evenly spaced bars wins: read the wrong way, such a file turns into a
 * run of twelve consecutive days each January.
 */
export function dayFirstOrder(cells: string[]): { dayFirst: boolean; ambiguous: boolean } {
  let firstBig = false;
  let secondBig = false;
  let any = false;
  for (const c of cells) {
    const m = c.trim().replace(/^"|"$/g, '').match(/^(\d{1,2})[/-](\d{1,2})[/-]\d{4}/);
    if (!m) continue;
    any = true;
    if (+m[1] > 12) firstBig = true;
    if (+m[2] > 12) secondBig = true;
  }
  if (!any || firstBig || secondBig) return { dayFirst: firstBig, ambiguous: false };
  const md = spacingScore(cells.map((c) => parseDateCell(c, false)));
  const dm = spacingScore(cells.map((c) => parseDateCell(c, true)));
  if (Math.abs(md - dm) < 1e-9) return { dayFirst: false, ambiguous: false };
  return { dayFirst: dm < md, ambiguous: true };
}

/** How unevenly spaced a set of times is: the mean distance of each gap from the typical gap, in log terms. Repeats count heavily. */
function spacingScore(times: number[]): number {
  const t = times.filter(Number.isFinite).sort((a, b) => a - b);
  if (t.length < 3) return Infinity;
  const gaps: number[] = [];
  for (let i = 1; i < t.length; i++) gaps.push(t[i] - t[i - 1]);
  const pos = gaps.filter((g) => g > 0).sort((a, b) => a - b);
  if (!pos.length) return Infinity;
  const med = pos[Math.floor(pos.length / 2)];
  return gaps.reduce((s, g) => s + (g > 0 ? Math.abs(Math.log(g / med)) : 5), 0) / gaps.length;
}

/**
 * Parse a price file into bars. `name` is the short label shown for the upload. The bar size is
 * found from the times themselves, so daily, weekly and intraday files all work.
 */
export function parseOhlcvCsv(text: string, name: string, fileName = `${name}.csv`): ParsedCsv {
  const lines = text
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim());
  if (lines.length < 30) throw new Error('Need at least 30 rows of data');
  const delim = pickDelimiter(lines[0]);
  const first = splitLine(lines[0], delim);
  const isHeader = first.some((c) => /[a-z<]/i.test(c) && !Number.isFinite(parseDateCell(c)));
  const layout = isHeader ? headerLayout(first.map(norm), delim) : headerlessLayout(first);
  if (!layout) throw new Error(isHeader ? 'Need at least Date and Close columns' : 'Could not tell which column is which, and the file has no header row');
  const body = (layout.header ? lines.slice(1) : lines).map((l) => splitLine(l, delim));
  if (layout.tickVolume != null && layout.tickVolume >= 0 && layout.volume !== layout.tickVolume && body.every((r) => !(numberCell(r[layout.volume], false) > 0)))
    layout.volume = layout.tickVolume;
  const priceCols = [layout.open, layout.high, layout.low, layout.close, layout.adj].filter((i) => i >= 0);
  const decimalComma = decimalMark(
    (function* () {
      for (const r of body) for (const i of priceCols) if (r[i] != null) yield r[i];
    })(),
    delim,
  ) === 'comma';
  const dialect: Dialect = layout.dialect === 'european' && !decimalComma ? 'generic' : layout.dialect;
  const notes: string[] = [];

  const dayFirst = dayFirstOrder(body.map((r) => r[layout.date] ?? ''));
  if (dayFirst.ambiguous)
    notes.push(
      `Every date in the file could be read as day/month or as month/day. Placebo read them as ${dayFirst.dayFirst ? 'day/month' : 'month/day'}, which gives the more evenly spaced bars; check the dates below against the file`,
    );

  const lo = MIN_DAY;
  const hiDay = maxDay();
  let outOfRange = 0;
  let implausible = 0;
  let negativeVolume = 0;
  const implausibleRows: string[] = [];
  const rows: number[][] = [];
  for (const cells of body) {
    let minutes = parseDateCell(cells[layout.date] ?? '', dayFirst.dayFirst);
    if (layout.time >= 0 && Number.isFinite(minutes)) minutes += clockMinutes(cells[layout.time] ?? '');
    const num = (i: number) => (i < 0 ? NaN : numberCell(cells[i], decimalComma));
    const c = num(layout.close);
    if (!Number.isFinite(minutes) || !Number.isFinite(c) || c <= 0) continue;
    const day = minutes / 1440;
    if (day < lo || day > hiDay) {
      outOfRange++;
      continue;
    }
    const adj = num(layout.adj);
    const k = layout.adj >= 0 && Number.isFinite(adj) && adj > 0 ? adj / c : 1;
    const o = Number.isFinite(num(layout.open)) && num(layout.open) > 0 ? num(layout.open) : c;
    const h = Number.isFinite(num(layout.high)) && num(layout.high) > 0 ? num(layout.high) : Math.max(o, c);
    const l = Number.isFinite(num(layout.low)) && num(layout.low) > 0 ? num(layout.low) : Math.min(o, c);
    const v = num(layout.volume);
    // One broken cell (a volume pasted into a price column, a price of 1e300) would otherwise wreck
    // the chart and every statistic, so such rows are left out and counted.
    const wild = (x: number) => x * k > MAX_PRICE || x > c * MAX_BAR_RATIO || x < c / MAX_BAR_RATIO;
    if (c * k > MAX_PRICE || wild(o) || wild(h) || wild(l)) {
      implausible++;
      if (implausible <= 3) implausibleRows.push(String(cells[layout.date] ?? '').trim());
      continue;
    }
    if (v < 0) negativeVolume++;
    rows.push([minutes, o * k, Math.max(h, o, c) * k, Math.min(l, o, c) * k, c * k, Number.isFinite(v) && v > 0 ? v : 0]);
  }
  if (implausible)
    notes.push(
      `${implausible === 1 ? 'One row was' : `${implausible} rows were`} left out because ${implausible === 1 ? 'its' : 'their'} open, high, low or close could not be a real price (${implausibleRows.join(', ')}${implausible > 3 ? ' and others' : ''})`,
    );
  if (negativeVolume) notes.push(`${negativeVolume === 1 ? 'One row had' : `${negativeVolume} rows had`} a negative volume, read as zero`);
  rows.sort((a, b) => a[0] - b[0]);
  const interval = detectInterval(rows.map((r) => r[0] / 1440));
  const intraday = isIntraday(interval);
  const out: ParsedCsv = { symbol: name.toUpperCase(), name: fileName, uploaded: { fileName }, dialect, interval, notes, d: [], o: [], h: [], l: [], c: [], v: [] };
  for (const r of rows) {
    // Daily and longer bars are dated by the day alone; a time of day in such a file is dropped.
    const d = intraday ? r[0] / 1440 : Math.floor(r[0] / 1440);
    if (out.d.length && out.d[out.d.length - 1] === d) continue;
    out.d.push(d);
    out.o.push(r[1]);
    out.h.push(r[2]);
    out.l.push(r[3]);
    out.c.push(r[4]);
    out.v.push(r[5]);
  }
  if (out.d.length < 30)
    throw new Error(
      outOfRange
        ? `Not enough valid rows. ${outOfRange} ${outOfRange === 1 ? 'row was' : 'rows were'} dated before 1900 or more than a year from now and ${outOfRange === 1 ? 'was' : 'were'} skipped`
        : implausible
          ? `Not enough valid rows. ${notes.find((n) => n.includes('could not be a real price'))}`
          : 'Not enough valid rows',
    );
  if ((out.d[out.d.length - 1] - out.d[0]) / 365.25 > MAX_SPAN_YEARS) throw new Error(`The dates span more than ${MAX_SPAN_YEARS} years, which does not look like one price history`);
  return out;
}
