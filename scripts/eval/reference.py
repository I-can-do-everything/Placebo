"""
Independent reference check for Placebo's indicators, rule signals, engine and statistics.

Reads the app's own outputs written by scripts/eval/export-js.ts (.cache/eval/js) and the raw
bars (.cache/eval/bars), recomputes everything here with TA-Lib (the C library most trading
software is checked against) or, where TA-Lib has no equivalent, a short pandas/numpy version
written from the textbook definition, and writes src/validation/results/correctness.json.

Nothing here imports or translates the TypeScript code: the engine below is written from the
execution rules stated in the README (signals on the close, fills at the next open, stops and
targets intrabar with the stop first and gaps filled at the open).
"""
import json
import math
import os
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import talib
from scipy import stats as sps

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".cache" / "eval"
OUT = ROOT / "src" / "validation" / "results" / "correctness.json"


# ---------------------------------------------------------------------------
# Reference indicators
# ---------------------------------------------------------------------------
def _atr(h, l, c, n):
    return talib.ATR(h, l, c, timeperiod=int(n))


def supertrend_ref(h, l, c, n, mult):
    """Supertrend as defined by its author (Olivier Seban) and TradingView's built-in."""
    atr = _atr(h, l, c, n)
    hl2 = (h + l) / 2
    upper = np.full(len(c), np.nan)
    lower = np.full(len(c), np.nan)
    line = np.full(len(c), np.nan)
    dirn = np.full(len(c), np.nan)
    d = 1
    fu = fl = np.nan
    for i in range(len(c)):
        if np.isnan(atr[i]):
            continue
        bu = hl2[i] + mult * atr[i]
        bl = hl2[i] - mult * atr[i]
        pc = c[i - 1] if i > 0 else c[i]
        fu = bu if (np.isnan(fu) or bu < fu or pc > fu) else fu
        fl = bl if (np.isnan(fl) or bl > fl or pc < fl) else fl
        if d == 1 and c[i] < fl:
            d = -1
        elif d == -1 and c[i] > fu:
            d = 1
        dirn[i] = d
        line[i] = fl if d == 1 else fu
        upper[i], lower[i] = fu, fl
    return {"value": line, "direction": dirn}


def wilder_adx(h, l, c, n):
    """ADX exactly as in Wilder (1978): the first smoothed TR, +DM and -DM are averages of the
    first n values (TA-Lib starts from n-1 values instead), later ones use Wilder smoothing."""
    m = len(c)
    tr = np.full(m, np.nan)
    pdm = np.full(m, np.nan)
    mdm = np.full(m, np.nan)
    for i in range(1, m):
        tr[i] = max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1]))
        up, dn = h[i] - h[i - 1], l[i - 1] - l[i]
        pdm[i] = up if (up > dn and up > 0) else 0.0
        mdm[i] = dn if (dn > up and dn > 0) else 0.0

    def smooth(x):
        out = np.full(m, np.nan)
        first = int(np.argmax(np.isfinite(x)))
        if first + n > m:
            return out
        out[first + n - 1] = np.mean(x[first:first + n])
        for i in range(first + n, m):
            out[i] = (out[i - 1] * (n - 1) + x[i]) / n
        return out

    a, p_, m_ = smooth(tr), smooth(pdm), smooth(mdm)
    pdi, mdi = 100 * p_ / a, 100 * m_ / a
    s = pdi + mdi
    dx = np.where(s == 0, 0.0, 100 * np.abs(pdi - mdi) / np.where(s == 0, 1, s))
    dx[~np.isfinite(pdi)] = np.nan
    return {"adx": smooth(dx), "plusDI": pdi, "minusDI": mdi}


def reference(ind, p, b):
    o, h, l, c, v = b["o"], b["h"], b["l"], b["c"], b["v"]
    s = pd.Series(c)
    if ind == "SMA":
        return {"value": talib.SMA(c, int(p[0]))}
    if ind == "EMA":
        return {"value": talib.EMA(c, int(p[0]))}
    if ind == "WMA":
        return {"value": talib.WMA(c, int(p[0]))}
    if ind == "BB":
        up, mid, lo = talib.BBANDS(c, timeperiod=int(p[0]), nbdevup=p[1], nbdevdn=p[1], matype=0)
        return {"upper": up, "middle": mid, "lower": lo, "percentB": (c - lo) / (up - lo), "width": (up - lo) / mid}
    if ind == "KC":
        mid = talib.EMA(c, int(p[0]))
        a = _atr(h, l, c, p[1])
        return {"upper": mid + p[2] * a, "middle": mid, "lower": mid - p[2] * a}
    if ind == "DC":
        n = int(p[0])
        up = pd.Series(h).rolling(n).max().shift(1).to_numpy()
        lo = pd.Series(l).rolling(n).min().shift(1).to_numpy()
        return {"upper": up, "lower": lo, "middle": (up + lo) / 2}
    if ind == "VWAP":
        n = int(p[0])
        tp = (h + l + c) / 3
        pv = pd.Series(tp * v).rolling(n).sum().to_numpy()
        vol = pd.Series(v).rolling(n).sum().to_numpy()
        # a window with no traded volume falls back to the close; the warm-up stays empty
        val = np.where(vol > 0, pv / np.where(vol > 0, vol, 1), c)
        return {"value": np.where(np.isnan(vol), np.nan, val)}
    if ind == "ST":
        return supertrend_ref(h, l, c, int(p[0]), p[1])
    if ind == "PSAR":
        return {"value": talib.SAR(h, l, acceleration=p[0], maximum=p[1])}
    if ind == "RSI":
        return {"value": talib.RSI(c, int(p[0]))}
    if ind == "MACD":
        # MACD from its definition: two independently seeded EMAs and an EMA of their difference.
        # (TA-Lib's own MACD starts the fast EMA late to line it up with the slow one, which only
        # changes the first few hundred bars; it is reported separately as MACD-talib.)
        m = talib.EMA(c, int(p[0])) - talib.EMA(c, int(p[1]))
        sg = np.full(len(c), np.nan)
        first = int(np.argmax(np.isfinite(m)))
        sg[first:] = talib.EMA(m[first:], int(p[2]))
        return {"macd": m, "signal": sg, "hist": m - sg}
    if ind == "MACD-talib":
        m, sg, hist = talib.MACD(c, fastperiod=int(p[0]), slowperiod=int(p[1]), signalperiod=int(p[2]))
        return {"macd": m, "signal": sg, "hist": hist}
    if ind == "STOCH":
        k, d = talib.STOCH(h, l, c, fastk_period=int(p[0]), slowk_period=int(p[2]), slowk_matype=0, slowd_period=int(p[1]), slowd_matype=0)
        return {"k": k, "d": d}
    if ind == "ADX":
        return wilder_adx(h, l, c, int(p[0]))
    if ind == "ADX-talib":
        n = int(p[0])
        return {"adx": talib.ADX(h, l, c, n), "plusDI": talib.PLUS_DI(h, l, c, n), "minusDI": talib.MINUS_DI(h, l, c, n)}
    if ind == "ATR":
        return {"value": _atr(h, l, c, p[0])}
    if ind == "ATRP":
        return {"value": talib.NATR(h, l, c, int(p[0]))}
    if ind == "CCI":
        return {"value": talib.CCI(h, l, c, int(p[0]))}
    if ind == "ROC":
        return {"value": talib.ROC(c, int(p[0]))}
    if ind == "WILLR":
        return {"value": talib.WILLR(h, l, c, int(p[0]))}
    if ind == "MFI":
        return {"value": talib.MFI(h, l, c, v, int(p[0]))}
    if ind == "ZSCORE":
        n = int(p[0])
        m = s.rolling(n).mean()
        sd = s.rolling(n).std(ddof=0)
        return {"value": ((s - m) / sd).to_numpy()}
    if ind == "OBV":
        return {"value": talib.OBV(c, v)}
    if ind == "VOLSMA":
        return {"value": talib.SMA(v, int(p[0]))}
    raise KeyError(ind)


# Indicators whose value depends on all earlier bars (exponential or Wilder smoothing, or a
# trailing state). Their first values depend on how the recursion is started, which differs
# between libraries, so they are also compared after a burn-in where that start has decayed.
RECURSIVE = {"EMA", "KC", "ST", "PSAR", "RSI", "MACD", "MACD-talib", "ADX", "ADX-talib", "ATR", "ATRP"}


def burn_in(ind, p):
    if ind == "PSAR":
        return 250
    longest = max([x for x in p if x >= 1] or [1])
    return int(10 * longest) + 50


def compare(a, r):
    both = np.isfinite(a) & np.isfinite(r)
    one = np.isfinite(a) ^ np.isfinite(r)
    if not both.any():
        return None
    d = np.abs(a[both] - r[both])
    scale = np.median(np.abs(r[both])) or 1.0
    denom = np.maximum(np.abs(r[both]), 1e-6 * scale)
    return {
        "n": int(both.sum()),
        "maxAbs": float(d.max()),
        "maxRel": float((d / denom).max()),
        "maskMismatch": int(one.sum()),
    }


def merge(acc, x):
    if x is None:
        return acc
    if acc is None:
        return dict(x)
    return {
        "n": acc["n"] + x["n"],
        "maxAbs": max(acc["maxAbs"], x["maxAbs"]),
        "maxRel": max(acc["maxRel"], x["maxRel"]),
        "maskMismatch": acc["maskMismatch"] + x["maskMismatch"],
    }


# ---------------------------------------------------------------------------
# Reference engine, written from the documented execution rules.
# ---------------------------------------------------------------------------
def ref_engine(b, strat, entry, exit_, cap0=10_000.0):
    o, h, l, c = b["o"], b["h"], b["l"], b["c"]
    n = len(c)
    side = 1 if strat["side"] == "long" else -1
    slip = strat["costs"]["slippageBps"] / 1e4
    comm = strat["costs"]["commissionBps"] / 1e4
    size = min(max(strat["sizePct"], 1), 100) / 100
    risk = strat["risk"]
    cash = cap0
    pos = None  # dict(entry_px, shares, committed, index, best)
    want = None
    why = "signal"
    trades, equity = [], []

    def fill_entry(t):
        nonlocal cash, pos
        px = o[t] * (1 + side * slip)  # pay up when buying, receive less when selling short
        committed = cash * size
        shares = committed * (1 - comm) / px
        cash -= committed
        pos = {"px": px, "q": shares, "cap": committed, "i": t, "best": px, "worst": px}

    def fill_exit(t, raw, reason):
        nonlocal cash, pos
        px = raw * (1 - side * slip)
        q = pos["q"]
        value = q * px if side == 1 else q * (2 * pos["px"] - px)
        proceeds = value - q * px * comm
        cash += proceeds
        trades.append({"side": strat["side"], "entryIndex": pos["i"], "exitIndex": t, "entryPrice": pos["px"], "exitPrice": px, "pnl": proceeds - pos["cap"], "returnPct": proceeds / pos["cap"] - 1, "reason": reason})
        pos = None

    for t in range(n):
        if want == "exit" and pos is not None:
            fill_exit(t, o[t], why)
        if want == "enter" and pos is None and cash > 0:  # a wiped-out account cannot trade
            fill_entry(t)
        want = None
        if pos is not None:
            stop, stop_reason = math.nan, "stop"
            if risk["stopLossPct"] is not None:
                stop = pos["px"] * (1 - side * risk["stopLossPct"] / 100)
            if risk["trailingStopPct"] is not None:
                trail = pos["best"] * (1 - side * risk["trailingStopPct"] / 100)
                if math.isnan(stop) or (trail > stop if side == 1 else trail < stop):
                    stop, stop_reason = trail, "trailing"
            target = pos["px"] * (1 + side * risk["takeProfitPct"] / 100) if risk["takeProfitPct"] is not None else math.nan
            if not math.isnan(stop) and (l[t] <= stop if side == 1 else h[t] >= stop):
                gap = o[t] <= stop if side == 1 else o[t] >= stop
                fill_exit(t, o[t] if gap else stop, stop_reason)
            elif not math.isnan(target) and (h[t] >= target if side == 1 else l[t] <= target):
                gap = o[t] >= target if side == 1 else o[t] <= target
                fill_exit(t, o[t] if gap else target, "target")
            else:
                pos["best"] = max(pos["best"], h[t]) if side == 1 else min(pos["best"], l[t])
        if t < n - 1:
            if pos is not None:
                if risk["maxBars"] is not None and t - pos["i"] + 1 >= risk["maxBars"]:
                    want, why = "exit", "time"
                elif exit_[t]:
                    want, why = "exit", "signal"
            elif entry[t] and cash > 0:
                want = "enter"
        if pos is not None:
            value = cash + (pos["q"] * c[t] if side == 1 else pos["q"] * (2 * pos["px"] - c[t]))
            if value <= 0:  # margin call: everything is lost, close at the close
                fill_exit(t, c[t], "ruin")
                want = None
        if pos is None:
            equity.append(cash)
        else:
            equity.append(cash + (pos["q"] * c[t] if side == 1 else pos["q"] * (2 * pos["px"] - c[t])))
    if pos is not None:
        # closed at the last close with commission but no slippage, as documented
        q = pos["q"]
        px = c[n - 1]
        value = q * px if side == 1 else q * (2 * pos["px"] - px)
        proceeds = value - q * px * comm
        cash += proceeds
        trades.append({"side": strat["side"], "entryIndex": pos["i"], "exitIndex": n - 1, "entryPrice": pos["px"], "exitPrice": px, "pnl": proceeds - pos["cap"], "returnPct": proceeds / pos["cap"] - 1, "reason": "end"})
        equity[-1] = cash
    # Excursions, from the bars alone: every bar fully held, plus the price the trade left at.
    # A trade that leaves at an open (rule or time exit) did not hold that bar; one stopped out
    # inside a bar held it only until the stop; the last close and a margin call hold the whole bar.
    for tr in trades:
        e, x = tr["entryIndex"], tr["exitIndex"]
        full_last = tr["reason"] in ("end", "ruin")
        last = x if full_last else x - 1
        lows = list(l[e:last + 1])
        highs = list(h[e:last + 1])
        if tr["reason"] == "end":
            leave = c[x]
        elif tr["reason"] == "ruin":
            leave = c[x]
        elif tr["reason"] in ("signal", "time"):
            leave = o[x]
        else:
            leave = tr["exitPrice"] / (1 - side * slip)
        lows.append(leave)
        highs.append(leave)
        lows.append(tr["entryPrice"])
        highs.append(tr["entryPrice"])
        if side == 1:
            tr["mae"], tr["mfe"] = min(lows) / tr["entryPrice"] - 1, max(highs) / tr["entryPrice"] - 1
        else:
            tr["mae"], tr["mfe"] = tr["entryPrice"] / max(highs) - 1, tr["entryPrice"] / min(lows) - 1
    return trades, np.array(equity)


def ref_stats(b, equity, trades, n_bars):
    days = b["d"]
    prev = equity[:-1]
    rets = np.where(prev > 0, np.maximum(equity[1:] / np.where(prev > 0, prev, 1) - 1, -1), 0.0)
    span = max((days[-1] - days[0]) / 365.25, 1 / 365.25)
    total = equity[-1] / equity[0] - 1
    cagr = max(1 + total, 1e-12) ** (1 / span) - 1  # a total loss counts as -100% a year
    # markets that trade every day (crypto) are annualized with 365 days, the rest with 252
    ppy = 365 if (len(equity) - 1) / span > 300 else 252
    vol = rets.std(ddof=1) * math.sqrt(ppy)
    sharpe = rets.mean() * ppy / vol if vol > 0 else 0.0
    peak = np.maximum.accumulate(equity)
    mdd = float(np.maximum(equity / peak - 1, -1).min())
    tr = np.array([t["returnPct"] for t in trades])
    pnl = np.array([t["pnl"] for t in trades])
    wins = pnl[pnl > 0].sum()
    losses = -pnl[pnl <= 0].sum()
    out = {"totalReturn": total, "cagr": cagr, "volatility": vol, "sharpe": sharpe, "maxDrawdown": mdd, "trades": len(trades)}
    if len(tr) > 1 and tr.std(ddof=1) > 0:
        tstat = tr.mean() / (tr.std(ddof=1) / math.sqrt(len(tr)))
        out["pValue"] = float(sps.t.sf(tstat, df=len(tr) - 1))
    if len(tr) > 1:
        side = -1 if trades and trades[0].get("side") == "short" else 1
        per_bar = (b["c"][-1] / b["c"][0]) ** (1 / (len(equity) - 1)) - 1
        ex = np.array([t["returnPct"] - side * ((1 + per_bar) ** (t["exitIndex"] - t["entryIndex"]) - 1) for t in trades])
        if ex.std(ddof=1) > 0:
            out["excessPValue"] = float(sps.t.sf(ex.mean() / (ex.std(ddof=1) / math.sqrt(len(ex))), df=len(ex) - 1))
    out["winRate"] = float((pnl > 0).mean()) if len(pnl) else 0.0
    out["profitFactor"] = float(wins / losses) if losses > 0 else None
    out["expectancy"] = float(tr.mean()) if len(tr) else 0.0
    return out


# ---------------------------------------------------------------------------
# Rule signals from reference indicators (for the templates)
# ---------------------------------------------------------------------------
def operand(op, b, refcache):
    if op["type"] == "number":
        return np.full(len(b["c"]), float(op["value"]))
    if op["type"] == "price":
        return b[{"open": "o", "high": "h", "low": "l", "close": "c", "volume": "v"}[op["field"]]]
    key = (op["id"], tuple(op["params"]))
    if key not in refcache:
        refcache[key] = reference(op["id"], op["params"], b)
    return refcache[key][op["output"]]


def ref_signal(group, b, refcache):
    n = len(b["c"])
    if not group["rules"]:
        return np.zeros(n, bool)
    parts = []
    for r in group["rules"]:
        L, R = operand(r["left"], b, refcache), operand(r["right"], b, refcache)
        Lp, Rp = np.r_[np.nan, L[:-1]], np.r_[np.nan, R[:-1]]
        ok = np.isfinite(L) & np.isfinite(R)
        okp = ok & np.isfinite(Lp) & np.isfinite(Rp)

        def sign(a, b):
            # values that agree to ten significant digits are equal, as the README states
            with np.errstate(invalid="ignore"):
                d = a - b
                tie = np.abs(d) <= 1e-10 * np.maximum(np.abs(a), np.abs(b))
                return np.where(tie, 0, np.sign(d))

        now, before = sign(L, R), sign(Lp, Rp)
        if r["op"] == "gt":
            x = ok & (now > 0)
        elif r["op"] == "lt":
            x = ok & (now < 0)
        elif r["op"] == "crossesAbove":
            x = okp & (before <= 0) & (now > 0)
        else:
            x = okp & (before >= 0) & (now < 0)
        parts.append(np.nan_to_num(x, nan=0).astype(bool))
    return np.logical_and.reduce(parts) if group["logic"] == "all" else np.logical_or.reduce(parts)


def main():
    quick = "--quick" in sys.argv
    files = sorted((CACHE / "js").glob("*.json"))
    if quick:
        files = files[:8]
    ind_all, ind_steady = {}, {}
    engine = {"runs": 0, "tradesCompared": 0, "tradeCountMismatches": 0, "maxPriceRelErr": 0.0, "maxPnlRelErr": 0.0, "maxEquityRelErr": 0.0, "maxExcursionErr": 0.0, "reasonMismatches": 0, "indexMismatches": 0}
    stat_err = {}
    signal_agree = {"bars": 0, "disagree": 0, "examples": []}
    tickers = []
    for f in files:
        meta = json.loads(f.read_text())
        sym = meta["symbol"]
        raw = json.loads((CACHE / "bars" / f"{sym}.json").read_text())
        b = {k: np.asarray(raw[k], dtype=float) for k in ("d", "o", "h", "l", "c", "v")}
        data = np.fromfile(f.with_suffix(".bin"), dtype="<f8")
        n = meta["n"]
        tickers.append(sym)
        refs = {}
        for s in meta["series"]:
            key = (s["id"], tuple(s["params"]))
            if key not in refs:
                refs[key] = reference(s["id"], s["params"], b)
            r = np.asarray(refs[key][s["output"]], dtype=float)
            a = data[s["at"]: s["at"] + n]
            name = f'{s["id"]}({",".join(f"{x:g}" for x in s["params"])}).{s["output"]}'
            ind_all[name] = merge(ind_all.get(name), compare(a, r))
            first = np.argmax(np.isfinite(r)) if np.isfinite(r).any() else n
            cut = first + (burn_in(s["id"], s["params"]) if s["id"] in RECURSIVE else 0)
            ind_steady[name] = merge(ind_steady.get(name), compare(a[cut:], r[cut:]))
            if s["id"] in ("MACD", "ADX"):
                alt = s["id"] + "-talib"
                k2 = (alt, tuple(s["params"]))
                if k2 not in refs:
                    refs[k2] = reference(alt, s["params"], b)
                r2 = np.asarray(refs[k2][s["output"]], dtype=float)
                name2 = f'{alt}({",".join(f"{x:g}" for x in s["params"])}).{s["output"]}'
                ind_all[name2] = merge(ind_all.get(name2), compare(a, r2))
                ind_steady[name2] = merge(ind_steady.get(name2), compare(a[cut:], r2[cut:]))
        for run in meta["runs"]:
            entry = data[run["entryAt"]: run["entryAt"] + n] > 0.5
            exit_ = data[run["exitAt"]: run["exitAt"] + n] > 0.5
            eq_js = data[run["equityAt"]: run["equityAt"] + n]
            trades, eq = ref_engine(b, run["strategy"], entry, exit_)
            engine["runs"] += 1
            js = run["trades"]
            if len(js) != len(trades):
                engine["tradeCountMismatches"] += 1
            for x, y in zip(js, trades):
                engine["tradesCompared"] += 1
                if x["entryIndex"] != y["entryIndex"] or x["exitIndex"] != y["exitIndex"]:
                    engine["indexMismatches"] += 1
                if x["reason"] != y["reason"]:
                    engine["reasonMismatches"] += 1
                for k in ("entryPrice", "exitPrice"):
                    engine["maxPriceRelErr"] = max(engine["maxPriceRelErr"], abs(x[k] - y[k]) / abs(y[k]))
                engine["maxPnlRelErr"] = max(engine["maxPnlRelErr"], abs(x["pnl"] - y["pnl"]) / 10_000)
                engine["maxExcursionErr"] = max(engine["maxExcursionErr"], abs(x["mae"] - y["mae"]), abs(x["mfe"] - y["mfe"]))
            engine["maxEquityRelErr"] = max(engine["maxEquityRelErr"], float(np.max(np.abs(eq_js - eq) / eq)))
            rs = ref_stats(b, eq, trades, n)
            for k, v in rs.items():
                jv = run["stats"].get(k)
                if v is None or jv is None or not np.isfinite(jv):
                    continue
                e = abs(jv - v)
                prev = stat_err.get(k, {"maxAbs": 0.0, "worst": None})
                if e > prev["maxAbs"]:
                    stat_err[k] = {"maxAbs": e, "worst": f'{sym} {run["id"]}: app {jv:.6g}, reference {v:.6g}'}
                else:
                    stat_err.setdefault(k, prev)
            # signals from reference indicators, compared after every indicator has warmed up
            sig_e = ref_signal(run["strategy"]["entry"], b, refs)
            sig_x = ref_signal(run["strategy"]["exit"], b, refs)
            cut = 600
            signal_agree["bars"] += 2 * (n - cut)
            diff = np.flatnonzero((sig_e[cut:] != entry[cut:]) | (sig_x[cut:] != exit_[cut:])) + cut
            signal_agree["disagree"] += int((sig_e[cut:] != entry[cut:]).sum() + (sig_x[cut:] != exit_[cut:]).sum())
            for i in diff[: max(0, 12 - len(signal_agree["examples"]))]:
                signal_agree["examples"].append(f'{sym} {run["id"]} bar {int(i)}')
        print(f"checked {sym}", flush=True)

    def table(d):
        return [{"series": k, **v} for k, v in sorted(d.items())]

    result = {
        "generated": pd.Timestamp.now("UTC").strftime("%Y-%m-%d"),
        "reference": f"TA-Lib {talib.__version__} (C library), pandas {pd.__version__}, NumPy {np.__version__}, SciPy",
        "tickers": tickers,
        "indicatorsAll": table(ind_all),
        "indicatorsSteady": table(ind_steady),
        "engine": engine,
        "stats": stat_err,
        "signals": signal_agree,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(result, indent=1, allow_nan=False) + "\n")
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
