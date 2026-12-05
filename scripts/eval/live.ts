/**
 * How far a provisional signal can be trusted.
 *
 * While a day is still trading, the live monitor reads the rules on the day's bar as it stands and
 * calls any signal "provisional". This study replays that on real hourly bars: for each held-out
 * stock or fund, each of the last two years' trading days and each of the seven template
 * strategies, it builds the day's bar from the hours seen so far (after one hour, three hours and
 * six hours of trading, that is at 10:30, 12:30 and 15:30 New York time), reads the entry and exit
 * rules on it, and compares that with the rules read on the official daily bar after the close.
 *
 * A "fresh" signal is a rule group that holds on day D but did not hold at the close of D-1, which is
 * what makes the monitor's verdict change. Two rates are reported for each time of day:
 *   - held: of the fresh provisional signals, the share still there at the close;
 *   - caught: of the fresh signals at the close, the share already showing at that hour.
 * Nothing here is tuned, so only the held-out tickers are used, as for every reported figure.
 *
 * Before that, a consistency check: on every held-out ticker and template, at 25 cut points, the
 * monitor's reading at the close of bar t (position, and the order for the next open) must be what
 * the engine actually does at bar t+1 when given one more bar.
 *
 *   npx tsx scripts/eval/live.ts [--quick]
 *
 * Hourly bars are cached in .cache/eval/live (gitignored); daily bars come from .cache/eval/bars.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchYahooBars, type Bars as ProxyBars } from '../../server/yahoo';
import { runBacktest, type Bars } from '../../src/core/engine';
import { monitorState } from '../../src/core/monitor';
import { evalGroup, SeriesCache, TEMPLATES } from '../../src/core/strategy';
import { CACHE, loadCached, log, quick, writeResult } from './common';
import { HELD_OUT, UNIVERSE } from './universe';

const DIR = join(CACHE, 'live');
mkdirSync(DIR, { recursive: true });
/** Daily bars before the day being judged: enough for a 200-bar average to settle. */
const WINDOW = 800;
/** Hours of trading seen when the provisional bar is read. */
const SLOTS = [1, 3, 6];
const crypto = new Set(UNIVERSE.filter((u) => u.k === 'Crypto').map((u) => u.s));
const tickers = HELD_OUT.filter((s) => !crypto.has(s)).slice(0, quick ? 3 : undefined);

async function hourly(symbol: string): Promise<ProxyBars> {
  const f = join(DIR, `${symbol}-1h.json`);
  if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8'));
  const b = await fetchYahooBars(symbol, 0, '1h');
  writeFileSync(f, JSON.stringify(b));
  await new Promise((r) => setTimeout(r, 300));
  return b;
}

// ---- 1. the monitor against the engine one bar later ----
const consistency = { checks: 0, mismatches: 0, entries: 0, exits: 0 };
for (const sym of HELD_OUT.slice(0, quick ? 3 : undefined)) {
  const all = loadCached(sym);
  if (!all) continue;
  const head = (n: number): Bars => ({ d: all.d.slice(0, n), o: all.o.slice(0, n), h: all.h.slice(0, n), l: all.l.slice(0, n), c: all.c.slice(0, n), v: all.v.slice(0, n) });
  for (const tpl of TEMPLATES) {
    for (let j = 0; j < 25; j++) {
      const t = 300 + Math.floor(((all.c.length - 302) * (j + 0.5)) / 25);
      const st = monitorState(head(t + 1), tpl.strategy);
      const next = runBacktest(head(t + 2), tpl.strategy);
      const open = next.trades.find((x) => x.entryIndex <= t && x.exitIndex > t);
      const entered = next.trades.some((x) => x.entryIndex === t + 1);
      const exitedAtOpen = !!open && open.exitIndex === t + 1 && (open.reason === 'signal' || open.reason === 'time');
      const ok =
        !!st.position === !!open &&
        (!st.position || st.position.entryIndex === open!.entryIndex) &&
        (st.pending?.kind === 'entry') === (entered && !st.position) &&
        (!st.position || (st.pending?.kind === 'exit') === exitedAtOpen);
      consistency.checks++;
      if (!ok) consistency.mismatches++;
      if (st.pending?.kind === 'entry') consistency.entries++;
      if (st.pending?.kind === 'exit') consistency.exits++;
    }
  }
}
log(`monitor against engine: ${consistency.checks} checks, ${consistency.mismatches} mismatches, ${consistency.entries} entry and ${consistency.exits} exit orders`);

// ---- 2. provisional signals against the close ----
type Tally = { prov: number; held: number; caught: number };
const tally = () => Object.fromEntries(SLOTS.map((s) => [s, { prov: 0, held: 0, caught: 0 } as Tally])) as Record<number, Tally>;
const total = { finals: 0, days: 0, slots: tally() };
const byStrategy: Record<string, { finals: number; slots: Record<number, Tally> }> = Object.fromEntries(TEMPLATES.map((t) => [t.key, { finals: 0, slots: tally() }]));

for (const sym of tickers) {
  const daily = loadCached(sym);
  if (!daily) {
    log(`${sym}: no cached daily bars, skipped (run fetch-universe first)`);
    continue;
  }
  const h = await hourly(sym);
  // Hourly bars grouped by local day.
  const hoursOf = new Map<number, number[]>();
  h.d.forEach((d, i) => {
    const k = Math.floor(d);
    if (!hoursOf.has(k)) hoursOf.set(k, []);
    hoursOf.get(k)!.push(i);
  });
  const dayIndex = new Map(daily.d.map((d, i) => [d, i]));
  const days = [...hoursOf.keys()].sort((a, b) => a - b);
  let used = 0;
  for (let k = 1; k < days.length; k++) {
    const D = days[k];
    const iD = dayIndex.get(D);
    const prevHours = hoursOf.get(days[k - 1])!;
    const hours = hoursOf.get(D)!;
    // Whole sessions only, and the previous day must be the previous trading day in both series.
    if (iD == null || iD < WINDOW || hours.length < 7 || daily.d[iD - 1] !== days[k - 1]) continue;
    // Hourly prices are not adjusted for dividends; scale them onto the adjusted daily series.
    const s = daily.c[iD - 1] / h.c[prevHours[prevHours.length - 1]];
    const w0 = iD - WINDOW;
    const slice = (a: number[]) => a.slice(w0, iD + 1);
    const base: Bars = { d: slice(daily.d), o: slice(daily.o), h: slice(daily.h), l: slice(daily.l), c: slice(daily.c), v: slice(daily.v) };
    const t = WINDOW;
    const finalCache = new SeriesCache(base);
    const provCaches = SLOTS.map((n) => {
      const idx = hours.slice(0, n);
      const b: Bars = { ...base, o: [...base.o], h: [...base.h], l: [...base.l], c: [...base.c], v: [...base.v] };
      b.o[t] = h.o[idx[0]] * s;
      b.h[t] = Math.max(...idx.map((i) => h.h[i])) * s;
      b.l[t] = Math.min(...idx.map((i) => h.l[i])) * s;
      b.c[t] = h.c[idx[idx.length - 1]] * s;
      b.v[t] = idx.reduce((a, i) => a + h.v[i], 0);
      return new SeriesCache(b);
    });
    used++;
    for (const tpl of TEMPLATES) {
      for (const g of [tpl.strategy.entry, tpl.strategy.exit]) {
        if (!g.rules.length) continue;
        const before = evalGroup(finalCache, g, t - 1);
        if (before) continue; // already holding: nothing fresh can happen today
        const fin = evalGroup(finalCache, g, t);
        if (fin) {
          total.finals++;
          byStrategy[tpl.key].finals++;
        }
        SLOTS.forEach((n, j) => {
          const p = evalGroup(provCaches[j], g, t);
          for (const acc of [total.slots[n], byStrategy[tpl.key].slots[n]]) {
            if (p) acc.prov++;
            if (p && fin) acc.held++;
            if (fin && p) acc.caught++;
          }
        });
      }
    }
  }
  total.days += used;
  log(`${sym}: ${used} days`);
}

const rates = (finals: number, slots: Record<number, Tally>) =>
  SLOTS.map((n) => ({ hours: n, provisional: slots[n].prov, held: slots[n].prov ? slots[n].held / slots[n].prov : null, finals, caught: finals ? slots[n].caught / finals : null }));
const result = {
  consistency,
  tickers,
  window: WINDOW,
  days: total.days,
  slots: SLOTS,
  pooled: rates(total.finals, total.slots),
  byStrategy: Object.fromEntries(Object.entries(byStrategy).map(([k, v]) => [k, rates(v.finals, v.slots)])),
};
log(JSON.stringify(result.pooled, null, 1));
if (!quick) writeResult('live', result);
