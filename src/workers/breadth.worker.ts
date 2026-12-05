/**
 * Runs the breadth test off the main thread. The page loads each symbol's bars and posts them
 * here as they arrive; each one is backtested and placebo-tested at once and its row posted
 * back, and "finish" posts the combined test. A new job id discards anything left of an old job.
 */
import { breadthSymbol, combineBreadth, type BreadthOptions, type BreadthPart } from '../core/breadth';
import type { Bars } from '../core/engine';
import type { Strategy } from '../core/strategy';

export type BreadthRequest =
  | { type: 'start'; job: number; strategy: Strategy; options: BreadthOptions }
  | { type: 'symbol'; job: number; symbol: string; name: string; bars: Bars }
  | { type: 'finish'; job: number };

export type BreadthReply =
  | { type: 'row'; job: number; part: Omit<BreadthPart, 'sampleLogs'> | null; symbol: string }
  | { type: 'combined'; job: number; combined: ReturnType<typeof combineBreadth> }
  | { type: 'error'; job: number; symbol?: string; message: string };

let job = -1;
let strategy: Strategy | null = null;
let options: BreadthOptions | null = null;
let parts: BreadthPart[] = [];

const post = (m: BreadthReply) => (self as unknown as { postMessage(m: BreadthReply): void }).postMessage(m);

self.onmessage = (e: MessageEvent<BreadthRequest>) => {
  const m = e.data;
  if (m.type === 'start') {
    job = m.job;
    strategy = m.strategy;
    options = m.options;
    parts = [];
    return;
  }
  if (m.job !== job || !strategy || !options) return;
  if (m.type === 'symbol') {
    try {
      const part = breadthSymbol(m.symbol, m.name, m.bars, strategy, options);
      if (part) parts.push(part);
      post({ type: 'row', job, symbol: m.symbol, part: part ? { row: part.row, actualLog: part.actualLog } : null });
    } catch (err) {
      post({ type: 'error', job, symbol: m.symbol, message: (err as Error).message });
    }
  } else if (m.type === 'finish') {
    post({ type: 'combined', job, combined: combineBreadth(parts) });
  }
};
