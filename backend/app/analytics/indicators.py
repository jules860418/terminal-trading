"""Indicateurs techniques, implémentés selon leurs définitions de référence.

- SMA : moyenne arithmétique sur n périodes.
- EMA : alpha = 2/(n+1), initialisée par la SMA des n premières valeurs (convention TradingView / StockCharts).
- RSI : méthode de Wilder (moyennes lissées alpha = 1/n, initialisées par une moyenne simple).
- MACD : EMA12 - EMA26, signal = EMA9 du MACD, histogramme = MACD - signal.
- Bandes de Bollinger : SMA20 ± 2 écarts-types (écart-type de population, ddof=0).
- ATR : moyenne de Wilder du True Range sur 14 périodes.
- VWAP : intraday, cumul (prix typique x volume) / cumul volume, remis à zéro à chaque séance.
  En données quotidiennes ou plus longues : VWAP ancré au début de la période affichée (signalé comme tel).
"""
from __future__ import annotations

import numpy as np
import pandas as pd


def sma(s: pd.Series, n: int) -> pd.Series:
    return s.rolling(n, min_periods=n).mean()


def ema(s: pd.Series, n: int) -> pd.Series:
    vals = s.to_numpy(dtype="float64")
    out = np.full(len(vals), np.nan)
    valid = np.flatnonzero(~np.isnan(vals))
    if len(valid) < n:
        return pd.Series(out, index=s.index)
    start = valid[0]
    seed_end = start + n - 1
    if np.isnan(vals[start:seed_end + 1]).any():
        # séries avec trous : repli sur la récursion pandas
        return s.ewm(span=n, adjust=False, min_periods=n).mean()
    out[seed_end] = vals[start:seed_end + 1].mean()
    a = 2.0 / (n + 1)
    for i in range(seed_end + 1, len(vals)):
        x = vals[i]
        out[i] = out[i - 1] if np.isnan(x) else a * x + (1 - a) * out[i - 1]
    return pd.Series(out, index=s.index)


def _wilder(values: np.ndarray, n: int) -> np.ndarray:
    """Moyenne lissée de Wilder, première valeur = moyenne simple des n premières."""
    out = np.full(len(values), np.nan)
    if len(values) < n:
        return out
    out[n - 1] = values[:n].mean()
    for i in range(n, len(values)):
        out[i] = (out[i - 1] * (n - 1) + values[i]) / n
    return out


def rsi(close: pd.Series, n: int = 14) -> pd.Series:
    c = close.to_numpy(dtype="float64")
    out = np.full(len(c), np.nan)
    if len(c) <= n:
        return pd.Series(out, index=close.index)
    d = np.diff(c)
    gain = np.where(d > 0, d, 0.0)
    loss = np.where(d < 0, -d, 0.0)
    ag = _wilder(gain, n)
    al = _wilder(loss, n)
    with np.errstate(divide="ignore", invalid="ignore"):
        rs = ag / al
        r = 100 - 100 / (1 + rs)
    r = np.where((al == 0) & (ag > 0), 100.0, r)
    r = np.where((al == 0) & (ag == 0), 50.0, r)
    out[1:] = r
    return pd.Series(out, index=close.index)


def macd(close: pd.Series, fast: int = 12, slow: int = 26, signal: int = 9) -> pd.DataFrame:
    line = ema(close, fast) - ema(close, slow)
    sig = ema(line, signal)
    return pd.DataFrame({"macd": line, "signal": sig, "hist": line - sig})


def bollinger(close: pd.Series, n: int = 20, k: float = 2.0) -> pd.DataFrame:
    mid = sma(close, n)
    sd = close.rolling(n, min_periods=n).std(ddof=0)
    return pd.DataFrame({"mid": mid, "upper": mid + k * sd, "lower": mid - k * sd})


def true_range(high: pd.Series, low: pd.Series, close: pd.Series) -> pd.Series:
    prev = close.shift(1)
    tr = pd.concat([high - low, (high - prev).abs(), (low - prev).abs()], axis=1).max(axis=1)
    tr.iloc[0] = high.iloc[0] - low.iloc[0]
    return tr


def atr(high: pd.Series, low: pd.Series, close: pd.Series, n: int = 14) -> pd.Series:
    tr = true_range(high, low, close).to_numpy(dtype="float64")
    # Convention Wilder : le premier ATR est la moyenne des TR 2..n+1 (le 1er TR n'a pas de clôture précédente)
    out = np.full(len(tr), np.nan)
    if len(tr) > n:
        out[1:] = _wilder(tr[1:], n)
    return pd.Series(out, index=close.index)


def vwap(df: pd.DataFrame, session_key: pd.Series | None) -> pd.Series:
    tp = (df["high"] + df["low"] + df["close"]) / 3.0
    vol = df["volume"].fillna(0.0)
    pv = tp * vol
    if session_key is None:
        cum_pv, cum_v = pv.cumsum(), vol.cumsum()
    else:
        cum_pv, cum_v = pv.groupby(session_key).cumsum(), vol.groupby(session_key).cumsum()
    return (cum_pv / cum_v.replace(0, np.nan))


def fibonacci(high: pd.Series, low: pd.Series) -> dict:
    """Retracements entre le plus haut et le plus bas de la période. Le sens dépend de l'ordre des extrêmes."""
    hi_i, lo_i = high.idxmax(), low.idxmin()
    hi, lo = float(high.max()), float(low.min())
    up = lo_i < hi_i  # mouvement haussier (bas puis haut) : retracements mesurés depuis le haut
    ratios = [0.0, 0.236, 0.382, 0.5, 0.618, 0.786, 1.0]
    levels = [{"ratio": r, "price": (hi - r * (hi - lo)) if up else (lo + r * (hi - lo))} for r in ratios]
    return {"direction": "haussier" if up else "baissier", "high": hi, "low": lo, "levels": levels}


def pivots(high: pd.Series, low: pd.Series, k: int = 5) -> tuple[list[int], list[int]]:
    """Plus hauts / plus bas locaux stricts sur une fenêtre de ±k barres."""
    h, l = high.to_numpy(), low.to_numpy()
    ph, pl = [], []
    for i in range(k, len(h) - k):
        win_h = h[i - k:i + k + 1]
        win_l = l[i - k:i + k + 1]
        if h[i] == win_h.max() and (win_h == h[i]).sum() == 1:
            ph.append(i)
        if l[i] == win_l.min() and (win_l == l[i]).sum() == 1:
            pl.append(i)
    return ph, pl


def support_resistance(df: pd.DataFrame, k: int = 5, max_levels: int = 3) -> list[dict]:
    """Regroupe les pivots proches (tolérance = 0,5 x ATR14 médian) et classe les zones par nombre de contacts."""
    if len(df) < 2 * k + 15:
        return []
    ph, pl = pivots(df["high"], df["low"], k)
    a = atr(df["high"], df["low"], df["close"]).median()
    tol = 0.5 * a if a and a > 0 else df["close"].iloc[-1] * 0.01
    pts = [(float(df["high"].iloc[i]), i) for i in ph] + [(float(df["low"].iloc[i]), i) for i in pl]
    pts.sort()
    clusters: list[list[tuple[float, int]]] = []
    for p in pts:
        if clusters and p[0] - np.mean([x[0] for x in clusters[-1]]) <= tol:
            clusters[-1].append(p)
        else:
            clusters.append([p])
    last = float(df["close"].iloc[-1])
    levels = []
    for c in clusters:
        if len(c) < 2:
            continue
        price = float(np.mean([x[0] for x in c]))
        levels.append({
            "price": price,
            "touches": len(c),
            "kind": "support" if price < last else "résistance",
            "last_touch": int(df["time"].iloc[max(x[1] for x in c)]),
        })
    sup = sorted([x for x in levels if x["kind"] == "support"], key=lambda x: (-x["touches"], last - x["price"]))[:max_levels]
    res = sorted([x for x in levels if x["kind"] == "résistance"], key=lambda x: (-x["touches"], x["price"] - last))[:max_levels]
    return sorted(sup + res, key=lambda x: x["price"])


def trend(close: pd.Series, bars_per_year: float, lookback: int = 50) -> dict | None:
    """Régression linéaire du log-prix sur les `lookback` dernières barres."""
    s = close.dropna()
    if len(s) < lookback:
        return None
    y = np.log(s.iloc[-lookback:].to_numpy())
    x = np.arange(lookback, dtype="float64")
    slope, intercept = np.polyfit(x, y, 1)
    fitted = slope * x + intercept
    ss_res = ((y - fitted) ** 2).sum()
    ss_tot = ((y - y.mean()) ** 2).sum()
    r2 = 1 - ss_res / ss_tot if ss_tot > 0 else 0.0
    ann = (np.exp(slope * bars_per_year) - 1) * 100
    if r2 < 0.3:
        label = "sans tendance nette"
    else:
        label = "haussière" if slope > 0 else "baissière"
    return {"label": label, "slope_annualized_pct": float(ann), "r2": float(r2), "lookback": lookback,
            "start_value": float(np.exp(fitted[0])), "end_value": float(np.exp(fitted[-1]))}


def unusual_volume(volume: pd.Series, n: int = 20, threshold: float = 2.0) -> pd.Series:
    """Ratio volume / moyenne des n barres précédentes (barre courante exclue)."""
    avg = volume.shift(1).rolling(n, min_periods=n).mean()
    ratio = volume / avg
    return ratio.where(ratio >= threshold)
