"""Analytique de portefeuille et optimisation de Markowitz.

Hypothèses (affichées dans l'interface) :
- Rendements simples quotidiens calculés sur les cours ajustés (dividendes et splits réinvestis).
- Annualisation : 252 séances. Rendement annualisé = moyenne quotidienne x 252 ; volatilité = écart-type x √252.
- CAGR = (valeur finale / valeur initiale)^(252 / nombre de séances) - 1.
- Sharpe = (rendement annualisé - taux sans risque) / volatilité annualisée.
- Sortino = (rendement annualisé - taux sans risque) / écart-type de baisse annualisé
  (racine de la moyenne des min(r - rf_quotidien, 0)², toutes séances comptées).
- Bêta = cov(portefeuille, indice) / var(indice) ; Alpha de Jensen annualisé.
- Markowitz : espérances = moyennes historiques, covariances historiques. Ce sont des estimations
  du passé, très sensibles à la période choisie : le portefeuille « optimal » n'est pas une prévision.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.optimize import minimize

TRADING_DAYS = 252


def daily_rf(rf_annual: float) -> float:
    return (1 + rf_annual) ** (1 / TRADING_DAYS) - 1


def drawdown_series(equity: pd.Series) -> pd.Series:
    return equity / equity.cummax() - 1


def metrics(returns: pd.Series, rf_annual: float = 0.0, bench: pd.Series | None = None) -> dict:
    r = returns.dropna()
    n = len(r)
    if n < 2:
        return {}
    equity = (1 + r).cumprod()
    total = float(equity.iloc[-1] - 1)
    cagr = float(equity.iloc[-1] ** (TRADING_DAYS / n) - 1)
    ann_ret = float(r.mean() * TRADING_DAYS)
    vol = float(r.std(ddof=1) * np.sqrt(TRADING_DAYS))
    rf_d = daily_rf(rf_annual)
    downside = np.sqrt(np.mean(np.minimum(r.to_numpy() - rf_d, 0.0) ** 2)) * np.sqrt(TRADING_DAYS)
    out = {
        "total_return": total,
        "cagr": cagr,
        "annualized_return": ann_ret,
        "annualized_volatility": vol,
        "max_drawdown": float(drawdown_series(pd.concat([pd.Series([1.0]), equity.reset_index(drop=True)])).min()),
        "sharpe": (ann_ret - rf_annual) / vol if vol > 0 else None,
        "sortino": (ann_ret - rf_annual) / downside if downside > 0 else None,
        "days": n,
        "best_day": float(r.max()),
        "worst_day": float(r.min()),
    }
    if bench is not None:
        j = pd.concat([r, bench], axis=1, join="inner").dropna()
        if len(j) > 2:
            p, b = j.iloc[:, 0], j.iloc[:, 1]
            var_b = b.var(ddof=1)
            beta = float(p.cov(b) / var_b) if var_b > 0 else None
            out["beta"] = beta
            out["alpha"] = float(((p - rf_d).mean() - beta * (b - rf_d).mean()) * TRADING_DAYS) if beta is not None else None
            out["correlation_benchmark"] = float(p.corr(b))
    return out


def portfolio_returns(asset_returns: pd.DataFrame, weights: np.ndarray, rebalance: str = "monthly") -> pd.Series:
    """Rendements quotidiens d'un portefeuille avec dérive des poids entre deux rééquilibrages.
    rebalance : 'daily' | 'monthly' | 'quarterly' | 'yearly' | 'none'."""
    w_target = np.asarray(weights, dtype="float64")
    R = asset_returns.to_numpy()
    idx = asset_returns.index
    if rebalance == "daily":
        return pd.Series(R @ w_target, index=idx)
    period = {"monthly": idx.to_period("M"), "quarterly": idx.to_period("Q"), "yearly": idx.to_period("Y")}.get(rebalance)
    holdings = w_target.copy()  # valeur de chaque ligne, portefeuille = 1 au départ
    out = np.empty(len(R))
    for i in range(len(R)):
        if period is not None and i > 0 and period[i] != period[i - 1]:
            holdings = holdings.sum() * w_target  # rééquilibrage au début de la nouvelle période
        before = holdings.sum()
        holdings = holdings * (1 + R[i])
        out[i] = holdings.sum() / before - 1
    return pd.Series(out, index=idx)


# ---------- Markowitz ----------

def _bounds(n: int, lo: float | list[float], hi: float | list[float]) -> list[tuple[float, float]]:
    los = lo if isinstance(lo, list) else [lo] * n
    his = hi if isinstance(hi, list) else [hi] * n
    b = list(zip(los, his))
    if sum(x[0] for x in b) > 1 + 1e-9 or sum(x[1] for x in b) < 1 - 1e-9:
        raise ValueError("Contraintes incompatibles : la somme des minimums dépasse 100 % ou celle des maximums est inférieure à 100 %.")
    return b


def _start(bounds) -> np.ndarray:
    n = len(bounds)
    w = np.array([max(lo, min(hi, 1 / n)) for lo, hi in bounds])
    # projette grossièrement sur la somme = 1 dans les bornes
    for _ in range(100):
        gap = 1 - w.sum()
        if abs(gap) < 1e-12:
            break
        free = [i for i, (lo, hi) in enumerate(bounds) if (gap > 0 and w[i] < hi) or (gap < 0 and w[i] > lo)]
        if not free:
            break
        for i in free:
            w[i] = min(bounds[i][1], max(bounds[i][0], w[i] + gap / len(free)))
    return w


def _solve(obj, bounds, extra=()):
    cons = [{"type": "eq", "fun": lambda w: w.sum() - 1}, *extra]
    res = minimize(obj, _start(bounds), method="SLSQP", bounds=bounds, constraints=cons,
                   options={"ftol": 1e-12, "maxiter": 1000})
    if not res.success:
        return None
    w = np.clip(res.x, [b[0] for b in bounds], [b[1] for b in bounds])
    return w / w.sum()


def stats(w: np.ndarray, mu: np.ndarray, cov: np.ndarray, rf: float) -> dict:
    ret = float(w @ mu)
    vol = float(np.sqrt(w @ cov @ w))
    return {"return": ret, "volatility": vol, "sharpe": (ret - rf) / vol if vol > 0 else None, "weights": [float(x) for x in w]}


def min_variance(mu, cov, bounds):
    return _solve(lambda w: w @ cov @ w, bounds)


def max_sharpe(mu, cov, rf, bounds):
    def neg(w):
        v = np.sqrt(w @ cov @ w)
        return -(w @ mu - rf) / v if v > 0 else 1e6
    return _solve(neg, bounds)


def efficient_frontier(mu, cov, bounds, n_points: int = 40) -> list[np.ndarray]:
    wmin = min_variance(mu, cov, bounds)
    if wmin is None:
        return []
    wmax = _solve(lambda w: -(w @ mu), bounds)
    r_lo, r_hi = float(wmin @ mu), float(wmax @ mu) if wmax is not None else float(wmin @ mu)
    pts = []
    for target in np.linspace(r_lo, r_hi, n_points):
        w = _solve(lambda w: w @ cov @ w, bounds, ({"type": "eq", "fun": lambda w, t=target: w @ mu - t},))
        if w is not None:
            pts.append(w)
    return pts


def random_portfolios(n_assets: int, bounds, n: int = 2000, seed: int = 7) -> np.ndarray:
    rng = np.random.default_rng(seed)
    lo = np.array([b[0] for b in bounds]); hi = np.array([b[1] for b in bounds])
    out = []
    tries = 0
    while len(out) < n and tries < n * 50:
        tries += 1
        w = rng.dirichlet(np.ones(n_assets) * 0.8)
        if np.all(w >= lo - 1e-12) and np.all(w <= hi + 1e-12):
            out.append(w)
    return np.array(out)
