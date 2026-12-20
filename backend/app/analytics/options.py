"""Calculs purs sur les chaînes d'options (testés dans tests/test_options.py).

Conventions :
- Black-Scholes sans dividende ; T en années (jours calendaires / 365) ; volatilité en décimal (0,20 = 20 %).
- Exposition gamma (GEX) : gamma × open interest × 100 × S² × 1 %, soit le montant en $ que les teneurs de
  marché devraient acheter ou vendre pour rester couverts si le sous-jacent bouge de 1 %. Hypothèse standard
  (non vérifiable avec des données publiques) : les teneurs de marché sont acheteurs des calls et vendeurs des puts
  détenus par le public, d'où un signe + pour les calls et - pour les puts.
"""
from __future__ import annotations

import math
from typing import Iterable

SQRT_2PI = math.sqrt(2 * math.pi)


def _pdf(x: float) -> float:
    return math.exp(-0.5 * x * x) / SQRT_2PI


def _cdf(x: float) -> float:
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def d1(S: float, K: float, T: float, sigma: float, r: float = 0.0) -> float | None:
    if S <= 0 or K <= 0 or T <= 0 or sigma <= 0:
        return None
    return (math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * math.sqrt(T))


def bs_gamma(S: float, K: float, T: float, sigma: float, r: float = 0.0) -> float | None:
    x = d1(S, K, T, sigma, r)
    if x is None:
        return None
    return _pdf(x) / (S * sigma * math.sqrt(T))


def bs_delta(S: float, K: float, T: float, sigma: float, kind: str, r: float = 0.0) -> float | None:
    x = d1(S, K, T, sigma, r)
    if x is None:
        return None
    return _cdf(x) if kind == "call" else _cdf(x) - 1


def bs_price(S: float, K: float, T: float, sigma: float, kind: str, r: float = 0.0) -> float | None:
    x = d1(S, K, T, sigma, r)
    if x is None:
        return None
    x2 = x - sigma * math.sqrt(T)
    if kind == "call":
        return S * _cdf(x) - K * math.exp(-r * T) * _cdf(x2)
    return K * math.exp(-r * T) * _cdf(-x2) - S * _cdf(-x)


def gex(gamma: float, oi: float, S: float, kind: str) -> float:
    """Exposition gamma en $ pour un mouvement de 1 % du sous-jacent (signe selon l'hypothèse du module)."""
    v = gamma * oi * 100 * S * S * 0.01
    return v if kind == "call" else -v


def max_pain(calls: Iterable[tuple[float, float]], puts: Iterable[tuple[float, float]]) -> float | None:
    """Prix d'expiration qui minimise la valeur totale payée aux acheteurs d'options.

    calls, puts : (strike, open interest). Les candidats sont les strikes présents.
    """
    calls, puts = list(calls), list(puts)
    strikes = sorted({k for k, _ in calls} | {k for k, _ in puts})
    if not strikes:
        return None
    best, best_val = None, None
    for x in strikes:
        pay = sum(oi * max(x - k, 0.0) for k, oi in calls) + sum(oi * max(k - x, 0.0) for k, oi in puts)
        if best_val is None or pay < best_val:
            best, best_val = x, pay
    return best


def gamma_flip(levels: list[tuple[float, float]]) -> float | None:
    """Niveau où l'exposition gamma cumulée (strikes croissants) change de signe, interpolé linéairement.

    levels : (strike, gex net) triés ou non. Renvoie None s'il n'y a pas de changement de signe.
    """
    lv = sorted(levels)
    cum, prev = 0.0, None
    for k, g in lv:
        new = cum + g
        if prev is not None and cum != 0 and (cum < 0) != (new < 0):
            # interpolation entre le strike précédent (cum) et celui-ci (new)
            return prev + (k - prev) * (abs(cum) / (abs(cum) + abs(new)))
        cum, prev = new, k
    return None


def interp(xs: list[float], ys: list[float], x: float) -> float | None:
    """Interpolation linéaire ; None hors de l'intervalle couvert (pas d'extrapolation)."""
    if not xs or x < xs[0] or x > xs[-1]:
        return None
    for i in range(1, len(xs)):
        if x <= xs[i]:
            x0, x1, y0, y1 = xs[i - 1], xs[i], ys[i - 1], ys[i]
            return y0 if x1 == x0 else y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return ys[-1]


def mid(bid: float | None, ask: float | None, last: float | None) -> float | None:
    if bid and ask and bid > 0 and ask >= bid:
        return (bid + ask) / 2
    return last if last and last > 0 else None


def trade_side(last: float | None, bid: float | None, ask: float | None) -> str:
    """Côté probable de la dernière transaction : comparaison du dernier prix au bid/ask de l'instantané."""
    if not last or not bid or not ask or ask < bid or bid <= 0:
        return "inconnu"
    if last >= ask:
        return "achat"
    if last <= bid:
        return "vente"
    return "milieu"
