"""Advanced Charting : historique + indicateurs calculés côté serveur.

Les indicateurs sont calculés sur un historique plus long que la fenêtre affichée
(« préchauffage »), puis tronqués : une SMA 200 est donc juste dès la première bougie visible
quand l'historique existe.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

from ..analytics import indicators as ind
from ..cache import cache
from ..providers import yahoo
from ..providers.base import ProviderError

# plage interface -> (intervalles autorisés, intervalle par défaut)
RANGES: dict[str, tuple[list[str], str]] = {
    "1D": (["1m", "2m", "5m", "15m", "30m", "60m"], "5m"),
    "1W": (["1m", "2m", "5m", "15m", "30m", "60m"], "15m"),
    "1M": (["5m", "15m", "30m", "60m", "1d"], "60m"),
    "6M": (["60m", "1d", "1wk"], "1d"),
    "YTD": (["60m", "1d", "1wk"], "1d"),
    "1Y": (["60m", "1d", "1wk"], "1d"),
    "5Y": (["1d", "1wk", "1mo"], "1wk"),
    "MAX": (["1d", "1wk", "1mo"], "1wk"),
}

INTRADAY = {"1m", "2m", "5m", "15m", "30m", "60m"}
BARS_PER_YEAR = {"1d": 252.0, "1wk": 52.0, "1mo": 12.0}


def _fetch_period(rng: str, interval: str) -> str:
    """Période Yahoo à télécharger (fenêtre + préchauffage), dans les limites de Yahoo."""
    if rng == "1D":
        return "5d"
    if rng == "1W":
        return "1mo" if interval in yahoo.VALID["1mo"] else "5d"
    if rng == "1M":
        return "3mo" if interval in yahoo.VALID["3mo"] else "1mo"
    if rng in ("6M", "YTD", "1Y"):
        return "2y"
    if rng == "5Y":
        return "10y"
    return "max"


def _window_start(rng: str, last: pd.Timestamp, idx: pd.DatetimeIndex) -> pd.Timestamp | None:
    if rng == "1D":
        return pd.Timestamp(last.date(), tz=last.tz)  # dernière séance
    off = {"1W": pd.DateOffset(weeks=1), "1M": pd.DateOffset(months=1), "6M": pd.DateOffset(months=6),
           "1Y": pd.DateOffset(years=1), "5Y": pd.DateOffset(years=5)}.get(rng)
    if off is not None:
        return last - off
    if rng == "YTD":
        return pd.Timestamp(year=last.year, month=1, day=1, tz=last.tz)
    return None


def _num(x) -> float | None:
    return None if x is None or (isinstance(x, float) and math.isnan(x)) or pd.isna(x) else float(x)


def _series(times: list[int], s: pd.Series) -> list[dict]:
    return [{"time": t, "value": float(v)} for t, v in zip(times, s.to_numpy()) if not pd.isna(v)]


def build_chart(symbol: str, rng: str = "1Y", interval: str | None = None, lite: bool = False) -> dict:
    if rng not in RANGES:
        raise ProviderError(f"Période inconnue : {rng}")
    allowed, default = RANGES[rng]
    iv = interval or default
    if iv not in allowed:
        raise ProviderError(f"Unité {iv} indisponible pour la période {rng}. Choix possibles : {', '.join(allowed)}.")
    intraday = iv in INTRADAY

    df_raw, meta = yahoo.history(symbol, _fetch_period(rng, iv), iv)
    df = df_raw.rename(columns=str.lower)[["open", "high", "low", "close", "volume"]].dropna(subset=["open", "high", "low", "close"])
    if df.empty:
        raise ProviderError(f"Aucune bougie exploitable pour {symbol}.")
    idx = pd.DatetimeIndex(df.index)
    if intraday:
        # Lightweight Charts affiche l'heure UTC : on transmet l'heure locale de la place (« faux UTC »)
        local = idx.tz_convert(meta.get("exchangeTimezoneName") or "UTC") if idx.tz is not None else idx
        times_all = [int(pd.Timestamp(t.replace(tzinfo=None)).tz_localize("UTC").timestamp()) for t in local]
        session = pd.Series([t.date() for t in local], index=df.index)
    else:
        times_all = [int(pd.Timestamp(t.date()).tz_localize("UTC").timestamp()) for t in idx]
        session = None
    df = df.assign(time=times_all)

    start = _window_start(rng, idx[-1], idx)
    mask = np.ones(len(df), dtype=bool) if start is None else (idx >= start)
    if not mask.any():
        mask[:] = True
    view = df[mask]
    times = view["time"].tolist()

    out: dict = {
        "symbol": symbol,
        "name": meta.get("longName") or meta.get("shortName") or symbol,
        "currency": meta.get("currency"),
        "exchange": meta.get("fullExchangeName") or meta.get("exchangeName"),
        "timezone": meta.get("exchangeTimezoneName"),
        "range": rng,
        "interval": iv,
        "intervals": allowed,
        "intraday": intraday,
        "source": yahoo.SOURCE,
        "status": "delayed",
        "status_note": yahoo.DELAY_NOTE,
        "last_time": int(mt.timestamp()) if (mt := yahoo.market_time(meta)) else None,
        "bars": [
            {"time": int(t), "open": float(o), "high": float(h), "low": float(l), "close": float(c),
             "volume": _num(v)}
            for t, o, h, l, c, v in zip(view["time"], view["open"], view["high"], view["low"], view["close"], view["volume"])
        ],
    }
    if lite:
        return out

    c, h, l, v = df["close"], df["high"], df["low"], df["volume"]
    m = pd.Series(mask, index=df.index)

    def cut(s: pd.Series) -> pd.Series:
        return s[m.values]

    lines = {f"sma{n}": _series(times, cut(ind.sma(c, n))) for n in (20, 50, 100, 200)}
    lines["ema20"] = _series(times, cut(ind.ema(c, 20)))
    lines["ema50"] = _series(times, cut(ind.ema(c, 50)))
    bb = ind.bollinger(c)
    for k in ("upper", "mid", "lower"):
        lines[f"bb_{k}"] = _series(times, cut(bb[k]))
    has_volume = v.fillna(0).sum() > 0
    if has_volume:
        if intraday:
            vw = ind.vwap(df, session)
            vw_note = "VWAP de séance (remis à zéro chaque jour)"
        else:
            vw = ind.vwap(view, None).reindex(df.index)
            vw_note = "VWAP ancré au début de la période affichée (données quotidiennes ou plus longues)"
        lines["vwap"] = _series(times, cut(vw))
    else:
        vw_note = "VWAP indisponible : pas de volume pour cet instrument (indice, devise)"
    out["lines"] = lines

    mac = ind.macd(c)
    out["macd"] = {k: _series(times, cut(mac[k])) for k in ("macd", "signal", "hist")}
    out["rsi"] = _series(times, cut(ind.rsi(c)))
    out["atr"] = _series(times, cut(ind.atr(h, l, c)))

    vres = view.reset_index(drop=True)
    out["fibonacci"] = ind.fibonacci(vres["high"], vres["low"])
    out["levels"] = ind.support_resistance(vres)
    tr = ind.trend(view["close"], BARS_PER_YEAR.get(iv, 0) or 1.0, min(50, len(view)))
    if tr:
        tr["start_time"] = times[-tr["lookback"]]
        tr["end_time"] = times[-1]
        if iv not in BARS_PER_YEAR:
            tr["slope_annualized_pct"] = None
        tr["change_over_lookback_pct"] = (tr["end_value"] / tr["start_value"] - 1) * 100
    out["trend"] = tr
    if has_volume:
        uv = cut(ind.unusual_volume(v))
        out["unusual_volume"] = [{"time": t, "ratio": float(r)} for t, r in zip(times, uv.to_numpy()) if not pd.isna(r)]
    else:
        out["unusual_volume"] = []
    # croisements SMA50 / SMA200
    s50, s200 = cut(ind.sma(c, 50)).to_numpy(), cut(ind.sma(c, 200)).to_numpy()
    crosses = []
    for i in range(1, len(times)):
        if np.isnan([s50[i - 1], s200[i - 1], s50[i], s200[i]]).any():
            continue
        if s50[i - 1] <= s200[i - 1] and s50[i] > s200[i]:
            crosses.append({"time": times[i], "kind": "golden"})
        elif s50[i - 1] >= s200[i - 1] and s50[i] < s200[i]:
            crosses.append({"time": times[i], "kind": "death"})
    out["crosses"] = crosses
    out["notes"] = {
        "vwap": vw_note,
        "levels": "Supports/résistances : pivots ±5 barres regroupés (tolérance 0,5 x ATR14 médian), au moins 2 contacts.",
        "trend": "Tendance : régression linéaire du log-prix sur les 50 dernières barres ; « sans tendance nette » si R² < 0,3.",
        "unusual_volume": "Volume inhabituel : volume ≥ 2 x moyenne des 20 barres précédentes.",
        "fibonacci": "Retracements entre le plus haut et le plus bas de la période affichée.",
    }
    return out


def chart(symbol: str, rng: str, interval: str | None, lite: bool) -> dict:
    ttl = 60 if (interval or RANGES.get(rng, ([], ""))[1]) in INTRADAY else 900
    return cache.get_or_compute(f"chart:{symbol}:{rng}:{interval}:{lite}", ttl, lambda: build_chart(symbol, rng, interval, lite))
