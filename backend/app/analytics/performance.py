"""Calculs de performance sur des séries de clôtures quotidiennes.

Conventions (documentées dans l'interface) :
- 1J  : dernière clôture (ou dernier cours) / clôture de la séance précédente - 1
- 1S, 1M, 1A : dernière valeur / dernière clôture disponible à la date (dernier jour - 7 jours,
  - 1 mois, - 1 an) ou avant - 1. Calendrier, pas un nombre fixe de séances.
- YTD : dernière valeur / dernière clôture de l'année civile précédente - 1
Rendements de prix, hors dividendes.
Pour les taux d'intérêt on renvoie une variation en points de base (différence x 100).
"""
from __future__ import annotations

import math

import pandas as pd

PERIODS = ("1D", "1W", "1M", "YTD", "1Y")


def _clean(closes: pd.Series) -> pd.Series:
    s = closes.dropna()
    s = s[~s.index.duplicated(keep="last")].sort_index()
    if getattr(s.index, "tz", None) is not None:
        s.index = s.index.tz_localize(None)
    return s


def value_on_or_before(closes: pd.Series, date: pd.Timestamp) -> float | None:
    s = closes.loc[:date]
    if s.empty:
        return None
    return float(s.iloc[-1])


def reference_values(closes: pd.Series) -> dict[str, float | None]:
    s = _clean(closes)
    if len(s) < 2:
        return {p: None for p in PERIODS}
    last_date = s.index[-1]
    refs: dict[str, float | None] = {"1D": float(s.iloc[-2])}
    refs["1W"] = value_on_or_before(s, last_date - pd.DateOffset(weeks=1))
    refs["1M"] = value_on_or_before(s, last_date - pd.DateOffset(months=1))
    refs["1Y"] = value_on_or_before(s, last_date - pd.DateOffset(years=1))
    year_start = pd.Timestamp(year=last_date.year, month=1, day=1)
    prev = s.loc[: year_start - pd.Timedelta(days=1)]
    refs["YTD"] = float(prev.iloc[-1]) if not prev.empty else None
    return refs


def period_changes(closes: pd.Series, mode: str = "pct") -> dict[str, float | None]:
    """mode='pct' -> variation en %, mode='bp' -> variation en points de base (taux en %)."""
    s = _clean(closes)
    if s.empty:
        return {p: None for p in PERIODS}
    last = float(s.iloc[-1])
    out: dict[str, float | None] = {}
    for p, ref in reference_values(s).items():
        if ref is None or (mode == "pct" and ref == 0) or math.isnan(ref):
            out[p] = None
        elif mode == "pct":
            out[p] = (last / ref - 1.0) * 100.0
        else:
            out[p] = (last - ref) * 100.0
    return out
