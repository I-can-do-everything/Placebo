/**
 * The ticker search: a bundled directory of US stocks and ETFs, major indexes, currency pairs,
 * futures and crypto (public/data/symbols.json, built by scripts/fetch-symbols.ts). It loads the
 * first time the ticker box is used, about 140 KB over the wire, and every search runs locally.
 */
export interface SymbolEntry {
  s: string;
  n: string;
  kind: string;
  /** 2 for bundled tickers, 1 for preset-basket members and the curated lists, 0 otherwise. */
  rank: number;
}

export interface SymbolDirectory {
  updated: string;
  entries: SymbolEntry[];
  /** Upper-case names and symbols without punctuation, prepared once for matching. */
  prep: { name: string; words: string[]; bare: string }[];
}

interface RawDirectory {
  updated: string;
  kinds: string[];
  rows: [string, string, number, number][];
}

export function prepareDirectory(raw: RawDirectory): SymbolDirectory {
  const entries = raw.rows.map(([s, n, k, rank]) => ({ s, n, kind: raw.kinds[k] ?? 'Stock', rank }));
  const prep = entries.map((e) => {
    const name = e.n.toUpperCase();
    return { name, words: name.split(/[^A-Z0-9&]+/).filter(Boolean), bare: e.s.replace(/[^A-Z0-9]/g, '') };
  });
  return { updated: raw.updated, entries, prep };
}

let dirPromise: Promise<SymbolDirectory> | null = null;
export function loadSymbolDirectory(): Promise<SymbolDirectory> {
  dirPromise ??= fetch('/data/symbols.json')
    .then((r) => {
      if (!r.ok) throw new Error('Failed to load the symbol directory');
      return r.json() as Promise<RawDirectory>;
    })
    .then(prepareDirectory);
  dirPromise.catch(() => (dirPromise = null));
  return dirPromise;
}

/**
 * The best matches for what was typed, best first. A ticker typed exactly comes first, then
 * tickers that start with it, then names with a word that starts with it. Typing without the
 * punctuation works too: "brkb" finds BRK-B, "eurusd" finds EURUSD=X and "gspc" finds ^GSPC.
 * Several words must all match the name ("s&p 500", "gold miners").
 */
export function searchSymbols(dir: SymbolDirectory, query: string, limit = 8): SymbolEntry[] {
  const q = query.trim().toUpperCase();
  if (!q) return [];
  const qBare = q.replace(/[^A-Z0-9]/g, '');
  const tokens = q.split(/[^A-Z0-9&]+/).filter(Boolean);
  const scored: { i: number; score: number }[] = [];
  for (let i = 0; i < dir.entries.length; i++) {
    const e = dir.entries[i];
    const p = dir.prep[i];
    let score = 0;
    if (e.s === q) score = 1000;
    else if (e.s.startsWith(q)) score = 600 - 8 * (e.s.length - q.length);
    else if (qBare.length >= 2 && p.bare === qBare) score = 900;
    else if (qBare.length >= 2 && p.bare.startsWith(qBare)) score = 500 - 8 * (p.bare.length - qBare.length);
    if (tokens.length) {
      let all = true;
      let firstWord = false;
      for (const t of tokens) {
        const k = p.words.findIndex((w) => w.startsWith(t));
        if (k < 0) {
          all = false;
          break;
        }
        if (k === 0) firstWord = true;
      }
      if (all) score = Math.max(score, firstWord ? 320 : 260);
      else if (q.length >= 4 && p.name.includes(q)) score = Math.max(score, 120);
    }
    if (score > 0) scored.push({ i, score: score + 60 * e.rank });
  }
  scored.sort((a, b) => b.score - a.score || dir.entries[a.i].s.length - dir.entries[b.i].s.length || (dir.entries[a.i].s < dir.entries[b.i].s ? -1 : 1));
  return scored.slice(0, limit).map((x) => dir.entries[x.i]);
}
