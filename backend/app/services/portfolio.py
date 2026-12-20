"""Portefeuilles : chargement des historiques, conversion de devise, analyses et optimisation."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import date

import numpy as np
import pandas as pd

from ..analytics import portfolio as pf
from ..cache import cache
from ..providers import fred, yahoo
from ..providers.base import ProviderError

PERIODS = {"1Y": "1y", "3Y": "5y", "5Y": "5y", "10Y": "10y", "MAX": "max"}


def _adj_close(symbol: str, period: str) -> tuple[pd.Series, dict]:
    def load():
        df, meta = yahoo.history(symbol, period, "1d")
        col = "Adj Close" if "Adj Close" in df.columns else "Close"
        s = df[col].dropna()
        s.index = pd.DatetimeIndex([pd.Timestamp(t.date()) for t in s.index])
        s = s[~s.index.duplicated(keep="last")]
        return s, meta
    return cache.get_or_compute(f"adj:{symbol}:{period}", 3600, load)


def _to_base(s: pd.Series, currency: str | None, base: str, period: str) -> tuple[pd.Series, str | None]:
    """Convertit une série de prix dans la devise de base via le taux de change Yahoo du jour."""
    cur = currency or base
    factor = 1.0
    if cur == "GBp":  # cotation en pence à Londres
        cur, factor = "GBP", 0.01
    if cur == "ILA":
        cur, factor = "ILS", 0.01
    if cur == base:
        return s * factor, None
    fx, _ = _adj_close(f"{cur}{base}=X", period)
    j = pd.concat([s, fx], axis=1).sort_index()
    j.iloc[:, 1] = j.iloc[:, 1].ffill()
    j = j.dropna()
    return j.iloc[:, 0] * j.iloc[:, 1] * factor, f"{cur}→{base} via {cur}{base}=X"


def load_prices(symbols: list[str], period_key: str, base: str = "USD") -> tuple[pd.DataFrame, list[dict]]:
    if period_key not in PERIODS:
        raise ProviderError(f"Période inconnue : {period_key}")
    period = PERIODS[period_key]
    with ThreadPoolExecutor(max_workers=8) as pool:
        loaded = list(pool.map(lambda s: _adj_close(s, period), symbols))
    series, info = {}, []
    for sym, (s, meta) in zip(symbols, loaded):
        conv, note = _to_base(s, meta.get("currency"), base, period)
        series[sym] = conv
        info.append({"symbol": sym, "name": meta.get("longName") or meta.get("shortName") or sym,
                     "currency": meta.get("currency"), "fx": note, "first_date": s.index[0].date().isoformat()})
    prices = pd.concat(series, axis=1, join="inner").dropna()
    if period_key == "3Y":
        prices = prices[prices.index >= prices.index[-1] - pd.DateOffset(years=3)]
    if len(prices) < 60:
        raise ProviderError("Historique commun insuffisant (moins de 60 séances communes). Raccourcis la période ou retire l'actif le plus récent.")
    return prices, info


def risk_free() -> dict:
    def load():
        try:
            s = fred.series("DTB3", start=date(date.today().year - 1, 1, 1))
            return {"value": float(s.iloc[-1]) / 100, "as_of": s.index[-1].date().isoformat(),
                    "source": "FRED DTB3 (bons du Trésor US à 3 mois)"}
        except ProviderError as exc:
            return {"value": None, "as_of": None, "source": None, "error": str(exc)}
    return cache.get_or_compute("rf:DTB3", 3600, load)


def _curve(r: pd.Series) -> list[dict]:
    eq = 100 * (1 + r).cumprod()
    return [{"time": int(pd.Timestamp(t).tz_localize("UTC").timestamp()), "value": float(v)} for t, v in eq.items()]


def _dd(r: pd.Series) -> list[dict]:
    eq = (1 + r).cumprod()
    dd = pf.drawdown_series(eq)
    return [{"time": int(pd.Timestamp(t).tz_localize("UTC").timestamp()), "value": float(v) * 100} for t, v in dd.items()]


def analyze(holdings: list[dict], period: str, benchmark: str, rf: float, rebalance: str, base: str) -> dict:
    syms = [h["symbol"].upper() for h in holdings]
    w = np.array([float(h["weight"]) for h in holdings])
    if len(set(syms)) != len(syms):
        raise ProviderError("Un actif apparaît deux fois.")
    if w.sum() <= 0 or (w < 0).any():
        raise ProviderError("Les pondérations doivent être positives.")
    w = w / w.sum()
    all_syms = syms + ([benchmark] if benchmark and benchmark not in syms else [])
    prices, info = load_prices(all_syms, period, base)
    rets = prices.pct_change().dropna()
    R = rets[syms]
    port = pf.portfolio_returns(R, w, rebalance)
    eqw = pf.portfolio_returns(R, np.full(len(syms), 1 / len(syms)), rebalance)
    bench = rets[benchmark] if benchmark else None

    mu = R.mean().to_numpy() * pf.TRADING_DAYS
    cov = R.cov().to_numpy() * pf.TRADING_DAYS
    port_var = float(w @ cov @ w)
    risk_contrib = (w * (cov @ w)) / port_var if port_var > 0 else np.zeros(len(w))
    assets = []
    for i, s in enumerate(syms):
        m = pf.metrics(R[s], rf, bench)
        assets.append({**next(x for x in info if x["symbol"] == s), "weight": float(w[i]),
                       "annualized_return": m["annualized_return"], "annualized_volatility": m["annualized_volatility"],
                       "cagr": m["cagr"], "max_drawdown": m["max_drawdown"], "sharpe": m["sharpe"], "beta": m.get("beta"),
                       "risk_contribution": float(risk_contrib[i])})
    corr = R.corr()
    return {
        "start": rets.index[0].date().isoformat(), "end": rets.index[-1].date().isoformat(), "days": len(rets),
        "base_currency": base, "rebalance": rebalance, "risk_free": rf, "benchmark": benchmark,
        "portfolio": pf.metrics(port, rf, bench),
        "equal_weight": pf.metrics(eqw, rf, bench),
        "benchmark_metrics": pf.metrics(bench, rf, bench) if bench is not None else None,
        "curves": {"portfolio": _curve(port), "equal_weight": _curve(eqw), **({"benchmark": _curve(bench)} if bench is not None else {})},
        "drawdown": _dd(port),
        "assets": assets,
        "correlation": {"symbols": syms, "matrix": [[float(x) for x in row] for row in corr.to_numpy()]},
        "annual_returns": _annual(port, eqw, bench),
    }


def _annual(port, eqw, bench) -> list[dict]:
    out = []
    for y, g in port.groupby(port.index.year):
        row = {"year": int(y), "portfolio": float((1 + g).prod() - 1),
               "equal_weight": float((1 + eqw[eqw.index.year == y]).prod() - 1)}
        if bench is not None:
            row["benchmark"] = float((1 + bench[bench.index.year == y]).prod() - 1)
        row["partial"] = bool(g.index[0].month > 1 or g.index[0].day > 7 or g.index[-1].month < 12)
        out.append(row)
    return out


def optimize(symbols: list[str], period: str, rf: float, min_w: float, max_w: float, base: str,
             current: list[float] | None = None, n_sim: int = 2500) -> dict:
    syms = [s.upper() for s in symbols]
    if len(syms) < 2:
        raise ProviderError("Il faut au moins 2 actifs pour optimiser.")
    prices, info = load_prices(syms, period, base)
    R = prices.pct_change().dropna()[syms]
    mu = R.mean().to_numpy() * pf.TRADING_DAYS
    cov = R.cov().to_numpy() * pf.TRADING_DAYS
    try:
        bounds = pf._bounds(len(syms), min_w, max_w)
    except ValueError as exc:
        raise ProviderError(str(exc))
    wmin = pf.min_variance(mu, cov, bounds)
    wms = pf.max_sharpe(mu, cov, rf, bounds)
    frontier = [pf.stats(w, mu, cov, rf) for w in pf.efficient_frontier(mu, cov, bounds, 40)]
    sims = pf.random_portfolios(len(syms), bounds, n_sim)
    sim_pts = [{"volatility": float(np.sqrt(w @ cov @ w)), "return": float(w @ mu)} for w in sims]
    eq = np.full(len(syms), 1 / len(syms))
    res = {
        "start": R.index[0].date().isoformat(), "end": R.index[-1].date().isoformat(), "days": len(R),
        "symbols": syms, "assets": [{**i, "return": float(m), "volatility": float(np.sqrt(cov[k, k]))} for k, (i, m) in enumerate(zip(info, mu))],
        "risk_free": rf, "min_weight": min_w, "max_weight": max_w,
        "min_variance": pf.stats(wmin, mu, cov, rf) if wmin is not None else None,
        "max_sharpe": pf.stats(wms, mu, cov, rf) if wms is not None else None,
        "equal_weight": pf.stats(eq, mu, cov, rf) if all(min_w - 1e-9 <= x <= max_w + 1e-9 for x in eq) else {**pf.stats(eq, mu, cov, rf), "outside_bounds": True},
        "frontier": frontier,
        "simulated": sim_pts,
    }
    if current and len(current) == len(syms):
        c = np.array(current, dtype="float64"); c = c / c.sum()
        res["current"] = pf.stats(c, mu, cov, rf)
    # Backtest « dans l'échantillon » : les poids optimisés ont été calculés sur cette même période
    curves = {}
    for key in ("max_sharpe", "min_variance", "equal_weight"):
        if res.get(key):
            r = pf.portfolio_returns(R, np.array(res[key]["weights"]), "monthly")
            curves[key] = {"curve": _curve(r), "metrics": pf.metrics(r, rf)}
    res["backtest"] = curves
    return res
