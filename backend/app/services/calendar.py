"""Calendrier économique et calendrier des résultats.

Sources (gratuites, sans clé) :
- Yahoo Finance : dates des annonces sur plusieurs semaines, période, valeur précédente, réalisé une fois publié.
- ForexFactory (flux JSON public faireconomy.media, semaine en cours) : consensus (« forecast ») et importance.
- Calendrier FOMC 2027 publié par la Fed (communiqué du 12/11/2026), saisi ici.
- Réaction anticipée par les options : volatilité implicite des options SPY (Yahoo) autour de la date.
"""
from __future__ import annotations

import logging
import math
from datetime import date, datetime, timedelta, timezone

import httpx
import pandas as pd
import yfinance as yf

from ..analytics import events as ev
from ..cache import cache
from ..providers.base import ProviderError
from . import options

log = logging.getLogger(__name__)

FF_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) terminal-trading/0.1 (usage personnel)"}

REGIONS = {
    "US": "États-Unis", "EU": "Zone euro", "DE": "Allemagne", "FR": "France", "GB": "Royaume-Uni", "IT": "Italie",
    "ES": "Espagne", "JP": "Japon", "CN": "Chine", "CH": "Suisse", "CA": "Canada", "AU": "Australie", "NZ": "Nouvelle-Zélande",
}
FF_REGION = {"USD": "US", "EUR": "EU", "GBP": "GB", "JPY": "JP", "CNY": "CN", "CHF": "CH", "CAD": "CA", "AUD": "AU", "NZD": "NZ"}
FF_IMPACT = {"High": 3, "Medium": 2, "Low": 1}
YAHOO_REGIONS = {"US", "EU", "DE", "FR", "GB", "IT", "ES", "JP", "CN", "CH", "CA"}

# Fed, calendrier révisé publié le 12/11/2026 : décision le 2e jour à 14 h (New York). Octobre 2027 : réunion sans décision.
FOMC_2027 = ["2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09", "2027-07-28", "2027-09-15", "2027-11-17", "2028-01-26"]


def _ny_14h_utc(d: str) -> datetime:
    y, m, dd = map(int, d.split("-"))
    # Heure d'été US : du 2e dimanche de mars au 1er dimanche de novembre
    mar = date(y, 3, 8 + (6 - date(y, 3, 8).weekday()) % 7)
    nov = date(y, 11, 1 + (6 - date(y, 11, 1).weekday()) % 7)
    dst = mar <= date(y, m, dd) < nov
    return datetime(y, m, dd, 18 if dst else 19, tzinfo=timezone.utc)


def _ff() -> tuple[list[dict], str | None]:
    key = "ffcal"
    hit = cache.get(key, 1800)
    if hit is not None:
        return hit, None
    try:
        r = httpx.get(FF_URL, headers=UA, timeout=15)
        r.raise_for_status()
        data = r.json()
        cache.set(key, data)
        return data, None
    except (httpx.HTTPError, ValueError) as exc:
        old = cache.get_stale(key)
        msg = f"ForexFactory indisponible ({type(exc).__name__}) : consensus de la semaine absent."
        return (old[1] if old else []), msg


def _yahoo_econ(start: date, end: date) -> pd.DataFrame:
    def get():
        cal = yf.Calendars()
        frames = []
        for off in range(0, 3000, 100):
            df = cal.get_economic_events_calendar(start=start.isoformat(), end=end.isoformat(), limit=100, offset=off, force=True)
            if df is None or df.empty:
                break
            frames.append(df.reset_index())
            if len(df) < 100:
                break
        return pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    return cache.get_or_compute(f"yecon:{start}:{end}", 1800, get)


def _num(v):
    try:
        f = float(v)
        return None if math.isnan(f) else f
    except (TypeError, ValueError):
        return None


def _base(time: datetime, region: str, title: str, source: str) -> dict:
    kind = ev.classify(title)
    return {"time": time.isoformat(), "region": region, "region_label": REGIONS.get(region, region), "title": title,
            "kind": ev.describe(kind), "importance": kind.importance if kind else 1, "source": source,
            "period": None, "actual": None, "forecast": None, "previous": None, "revised": None, "surprise": None}


def _implied_moves() -> tuple[dict[str, dict], str | None]:
    """Mouvement du S&P 500 (SPY) anticipé par les options, échéance par échéance.

    - move_to : straddle à la monnaie / cours = mouvement moyen attendu d'ici la clôture de cette échéance ;
    - day_move : volatilité propre à cette journée, extraite par différence de variance implicite entre deux échéances consécutives.
    """
    try:
        o = options.analyze("SPY")
    except ProviderError as exc:
        return {}, str(exc)
    out, prev_var, prev_day = {}, None, None
    for e in o["expiries"]:
        var = (e["iv_move_pct"] or 0) ** 2 if e["iv_move_pct"] else None
        day = None
        if var is not None and prev_var is not None and prev_day is not None and e["days"] - prev_day == 1:
            day = math.sqrt(max(var - prev_var, 0.0))
        out[e["exp"]] = {"move_to_pct": e["expected_move_pct"], "day_move_pct": day, "atm_iv": e["atm_iv"]}
        prev_var, prev_day = var, e["days"]
    return out, None


def economic(days_back: int = 7, days_ahead: int = 28) -> dict:
    now = datetime.now(timezone.utc)
    start, end = now.date() - timedelta(days=days_back), now.date() + timedelta(days=days_ahead)
    warnings: list[str] = []
    out: list[dict] = []

    ff, ff_err = _ff()
    if ff_err:
        warnings.append(ff_err)
    ff_days: set[str] = set()
    for x in ff:
        region = FF_REGION.get(x.get("country"))
        if not region or x.get("impact") == "Holiday":
            continue
        try:
            t = datetime.fromisoformat(x["date"]).astimezone(timezone.utc)
        except (KeyError, ValueError):
            continue
        ff_days.add(t.date().isoformat())
        e = _base(t, region, x.get("title", ""), "ForexFactory")
        e["importance"] = FF_IMPACT.get(x.get("impact"), e["importance"])
        e["forecast"] = x.get("forecast") or None
        e["previous"] = x.get("previous") or None
        out.append(e)

    try:
        y = _yahoo_econ(start, end)
    except Exception as exc:  # yfinance lève des erreurs variées
        log.warning("Calendrier Yahoo : %s", exc)
        y = pd.DataFrame()
        warnings.append(f"Calendrier Yahoo indisponible ({type(exc).__name__}).")
    seen = set()
    for r in (y.to_dict("records") if not y.empty else []):
        region = r.get("Region")
        if region not in YAHOO_REGIONS:
            continue
        title = str(r.get("Event") or "").rstrip("* ").strip()
        t = pd.Timestamp(r.get("Event Time"))
        t = (t.tz_localize("UTC") if t.tzinfo is None else t.tz_convert("UTC")).to_pydatetime()
        k = (title, t.isoformat())
        if k in seen:
            continue
        seen.add(k)
        actual, last, exp, rev = _num(r.get("Actual")), _num(r.get("Last")), _num(r.get("Expected")), _num(r.get("Revised"))
        if t.date().isoformat() in ff_days and region in {"US", "EU", "GB", "JP", "CN", "CH", "CA"}:
            # Semaine couverte par ForexFactory : on complète le réalisé si l'annonce correspond (même pays, même type, ±10 min)
            kind = ev.classify(title)
            for e in out:
                if e["source"].startswith("ForexFactory") and e["region"] == region and kind and e["kind"] and e["kind"]["key"] == kind.key \
                        and abs((datetime.fromisoformat(e["time"]) - t).total_seconds()) <= 600 and e["actual"] is None and actual is not None:
                    e["actual"], e["actual_label"] = actual, title
                    e["source"] = "ForexFactory + Yahoo"
                    break
            continue
        e = _base(t, region, title, "Yahoo Finance")
        e.update(period=r.get("For") if isinstance(r.get("For"), str) else None, actual=actual, forecast=exp, previous=last, revised=rev)
        out.append(e)

    for d in FOMC_2027:
        t = _ny_14h_utc(d)
        if start <= t.date() <= end:
            e = _base(t, "US", "FOMC Rate Decision (Fed)", "Calendrier officiel de la Fed")
            e["importance"] = 3
            out.append(e)

    moves, mv_err = _implied_moves()
    if mv_err:
        warnings.append(f"Mouvements implicites indisponibles : {mv_err}")
    for e in out:
        e["surprise"] = ev.surprise(e["actual"], e["forecast"])
        d = datetime.fromisoformat(e["time"]).date().isoformat()
        if e["region"] == "US" and e["importance"] >= 2 and d in moves:
            e["implied"] = moves[d]

    out.sort(key=lambda e: e["time"])
    return {
        "events": out, "generated_at": now.isoformat(), "warnings": warnings,
        "range": {"start": start.isoformat(), "end": end.isoformat()},
        "implied_moves": moves,
        "regions": REGIONS,
        "notes": [
            "Consensus (« prévu ») et importance : ForexFactory, uniquement pour la semaine en cours. Semaines suivantes : dates et valeurs précédentes Yahoo Finance (consensus non fourni gratuitement).",
            "Les réactions indiquées sont les réactions TYPIQUES observées historiquement quand le chiffre surprend le consensus : ce ne sont pas des prévisions. Le marché réagit à la surprise, et le contexte peut inverser la réaction.",
            "Mouvement implicite : calculé à partir des options SPY (Yahoo, différé). C'est l'amplitude moyenne que le marché des options « paie » pour se couvrir, pas une direction.",
            "Heures affichées en heure de Paris.",
        ],
    }


def earnings(days_back: int = 3, days_ahead: int = 21, min_cap: float = 5e9) -> dict:
    now = datetime.now(timezone.utc)
    start, end = now.date() - timedelta(days=days_back), now.date() + timedelta(days=days_ahead)

    def get():
        cal = yf.Calendars()
        frames = []
        for off in range(0, 2000, 100):
            df = cal.get_earnings_calendar(market_cap=min_cap, filter_most_active=False, start=start.isoformat(), end=end.isoformat(),
                                           limit=100, offset=off, force=True)
            if df is None or df.empty:
                break
            frames.append(df.reset_index())
            if len(df) < 100:
                break
        return pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    try:
        df = cache.get_or_compute(f"yearn:{start}:{end}:{min_cap}", 1800, get)
    except Exception as exc:
        raise ProviderError(f"Calendrier des résultats Yahoo indisponible ({type(exc).__name__}).") from exc
    rows = []
    for r in (df.to_dict("records") if not df.empty else []):
        t = pd.Timestamp(r.get("Event Start Date"))
        t = (t.tz_localize("UTC") if t.tzinfo is None else t.tz_convert("UTC"))
        est, rep = _num(r.get("EPS Estimate")), _num(r.get("Reported EPS"))
        rows.append({"symbol": r.get("Symbol"), "company": r.get("Company"), "market_cap": _num(r.get("Marketcap")),
                     "event": r.get("Event Name") if isinstance(r.get("Event Name"), str) else None,
                     "time": t.isoformat(), "timing": r.get("Timing"), "eps_estimate": est, "eps_reported": rep,
                     "surprise_pct": _num(r.get("Surprise(%)"))})
    dedup = {}
    for r in rows:
        dedup.setdefault((r["symbol"], r["time"][:10]), r)
    rows = sorted(dedup.values(), key=lambda r: (r["time"][:10], -(r["market_cap"] or 0)))
    return {"items": rows, "generated_at": now.isoformat(), "source": "Yahoo Finance (calendrier des résultats)",
            "range": {"start": start.isoformat(), "end": end.isoformat()}, "min_cap": min_cap,
            "notes": ["BMO = avant l'ouverture de Wall Street, AMC = après la clôture, TNS/TAS = heure non communiquée.",
                      "BPA estimé = moyenne des prévisions des analystes compilée par Yahoo ; surprise = (publié - estimé) / |estimé|."]}
