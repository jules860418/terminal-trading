"""Calculs macro purs (sans réseau) : transformations, synthèses, courbe des taux, relations.

Conventions :
- Glissement annuel (« yoy ») : valeur / valeur à la même période un an plus tôt − 1, en %.
  Le rapprochement se fait sur la date exacte (FRED date chaque observation au 1er jour de la période),
  donc une observation manquante donne une valeur absente plutôt qu'un décalage silencieux.
- Variation de taux en points de pourcentage (affichée en points de base côté interface).
- Relations : données ramenées en fin de mois ; rendements en % pour les prix, différences pour les taux.
  Une corrélation décrit une co-variation passée, pas une causalité.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd


def transform(s: pd.Series, kind: str) -> pd.Series:
    s = s.dropna().sort_index()
    if kind == "level":
        return s
    if kind == "yoy":
        prev = s.reindex(s.index - pd.DateOffset(years=1))
        prev.index = s.index
        return ((s / prev - 1) * 100).dropna()
    if kind == "diff":
        return s.diff().dropna()
    raise ValueError(f"Transformation inconnue : {kind}")


def _value_at(s: pd.Series, when: pd.Timestamp) -> tuple[pd.Timestamp, float] | None:
    sub = s[s.index <= when]
    if sub.empty:
        return None
    return sub.index[-1], float(sub.iloc[-1])


def summary(s: pd.Series) -> dict:
    """Dernière observation, précédente, et valeur un an plus tôt."""
    s = s.dropna()
    last_d, last = s.index[-1], float(s.iloc[-1])
    prev = float(s.iloc[-2]) if len(s) > 1 else None
    year = _value_at(s, last_d - pd.DateOffset(years=1))
    return {
        "date": last_d.date().isoformat(),
        "value": last,
        "previous": prev,
        "previous_date": s.index[-2].date().isoformat() if len(s) > 1 else None,
        "change": (last - prev) if prev is not None else None,
        "year_ago": year[1] if year else None,
        "change_1y": (last - year[1]) if year else None,
    }


def last_change(s: pd.Series) -> dict | None:
    """Pour un taux directeur : date de la dernière modification et niveau précédent."""
    s = s.dropna()
    changed = s[s.diff().fillna(0) != 0]
    if changed.empty:
        return None
    d = changed.index[-1]
    before = s[s.index < d]
    return {"date": d.date().isoformat(), "from": float(before.iloc[-1]) if len(before) else None, "to": float(changed.iloc[-1])}


def history(s: pd.Series, years: float | None, max_points: int = 1500) -> list[list]:
    """Série [date ISO, valeur] ; sous-échantillonnée en hebdomadaire si trop longue (dernière valeur de la semaine)."""
    s = s.dropna()
    if years:
        s = s[s.index >= s.index[-1] - pd.DateOffset(days=int(365.25 * years))]
    if len(s) > max_points:
        s = s.resample("W-FRI").last().dropna()
    if len(s) > max_points:
        s = s.resample("ME").last().dropna()
    return [[d.date().isoformat(), round(float(v), 4)] for d, v in s.items()]


def recessions(usrec: pd.Series) -> list[list[str]]:
    """Périodes de récession NBER (série mensuelle 0/1) → [[début, fin], ...]."""
    out: list[list[str]] = []
    start = None
    prev_d = None
    for d, v in usrec.dropna().items():
        if v >= 1 and start is None:
            start = d
        elif v < 1 and start is not None:
            out.append([start.date().isoformat(), prev_d.date().isoformat()])
            start = None
        prev_d = d
    if start is not None:
        out.append([start.date().isoformat(), prev_d.date().isoformat()])
    return out


def curve(series: dict[str, pd.Series], maturities: list[tuple[str, str, float]], offsets: list[tuple[str, pd.DateOffset | None]]) -> dict:
    """Courbe des taux à plusieurs dates. `maturities` = (id, libellé, années) ; `offsets` = (libellé, décalage)."""
    ref_id = next((m[0] for m in maturities if m[0] in series), None)
    if ref_id is None:
        raise ValueError("Aucune maturité disponible.")
    latest = max(series[m[0]].index[-1] for m in maturities if m[0] in series)
    curves = []
    for label, off in offsets:
        when = latest if off is None else latest - off
        points = []
        for sid, mlabel, yrs in maturities:
            s = series.get(sid)
            hit = _value_at(s, when) if s is not None else None
            # on n'utilise pas une valeur trop ancienne (maturité interrompue, ex. 20 ans entre 1987 et 1993)
            ok = hit is not None and (when - hit[0]).days <= 10
            points.append({"id": sid, "label": mlabel, "years": yrs, "value": hit[1] if ok else None,
                           "date": hit[0].date().isoformat() if ok else None})
        curves.append({"label": label, "date": when.date().isoformat(), "points": points})
    return {"as_of": latest.date().isoformat(), "curves": curves}


def to_monthly(s: pd.Series) -> pd.Series:
    """Dernière valeur de chaque mois ; le mois en cours est daté de sa dernière observation réelle."""
    s = s.dropna()
    m = s.resample("ME").last().dropna()
    if len(m) and m.index[-1] > s.index[-1]:
        m.index = m.index[:-1].append(pd.DatetimeIndex([s.index[-1]]))
    return m


def monthly_change(s: pd.Series, how: str) -> pd.Series:
    m = to_monthly(s)
    if how == "return":
        return (m.pct_change() * 100).dropna()
    if how == "diff":
        return m.diff().dropna()
    raise ValueError(how)


def _finite(x: float) -> float | None:
    return None if x is None or not math.isfinite(x) else float(x)


def relation(a: pd.Series, b: pd.Series, how_a: str, how_b: str, window: int = 36) -> dict:
    """Co-variation mensuelle de deux séries : corrélation totale, glissante, bêta de B sur A, niveaux alignés."""
    ca, cb = monthly_change(a, how_a), monthly_change(b, how_b)
    j = pd.concat([ca.rename("a"), cb.rename("b")], axis=1, join="inner").dropna()
    if len(j) < max(24, window // 2):
        raise ValueError(f"Historique commun insuffisant ({len(j)} mois).")
    corr = j["a"].corr(j["b"])
    var_a = j["a"].var()
    beta = j["a"].cov(j["b"]) / var_a if var_a > 0 else float("nan")
    roll = j["a"].rolling(window).corr(j["b"]).dropna()
    la, lb = to_monthly(a), to_monthly(b)
    levels = pd.concat([la.rename("a"), lb.rename("b")], axis=1, join="inner").dropna()
    levels = levels[levels.index >= j.index[0] - pd.offsets.MonthEnd(1)]
    # corrélation sur 3 sous-périodes : montre si la relation est stable dans le temps
    thirds = []
    edges = np.linspace(0, len(j), 4).astype(int)
    for lo, hi in zip(edges[:-1], edges[1:]):
        part = j.iloc[lo:hi]
        if len(part) >= 12:
            thirds.append({"start": part.index[0].date().isoformat(), "end": part.index[-1].date().isoformat(),
                           "corr": _finite(part["a"].corr(part["b"])), "n": int(len(part))})
    return {
        "n": int(len(j)),
        "start": j.index[0].date().isoformat(),
        "end": j.index[-1].date().isoformat(),
        "corr": _finite(corr),
        "beta": _finite(beta),
        "window": window,
        "rolling_corr": [[d.date().isoformat(), round(float(v), 4)] for d, v in roll.items()],
        "subperiods": thirds,
        "levels": [[d.date().isoformat(), round(float(r.a), 4), round(float(r.b), 4)] for d, r in levels.iterrows()],
        "scatter": [[round(float(r.a), 4), round(float(r.b), 4), d.date().isoformat()] for d, r in j.iterrows()],
    }
