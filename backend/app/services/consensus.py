"""Consensus des analystes (Yahoo Finance) : recommandations, objectifs de cours, estimations, révisions, surprises,
et avis récents des banques (relèvements / abaissements). Les chiffres viennent tels quels de Yahoo, qui compile
les prévisions des analystes ; rien n'est estimé par le terminal, sauf les synthèses signalées comme telles.
"""
from __future__ import annotations

import logging
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd
import yfinance as yf

from ..cache import cache
from ..providers.base import ProviderError
from . import market

log = logging.getLogger(__name__)
SOURCE = "Yahoo Finance (consensus des analystes)"
TTL = 1800

PERIODS = {"0q": "Trimestre en cours", "+1q": "Trimestre suivant", "0y": "Exercice en cours", "+1y": "Exercice suivant", "LTG": "Long terme (5 ans)"}
ACTIONS = {"up": "Relèvement", "down": "Abaissement", "main": "Maintien", "reit": "Réitération", "init": "Initiation"}
PT_ACTIONS = {"Raises": "relève", "Lowers": "abaisse", "Maintains": "maintient", "Announces": "annonce", "": ""}

# Grandes capitalisations suivies pour le fil « avis des analystes » de la page News
WATCH = ["AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "AVGO", "JPM", "V", "LLY", "UNH", "XOM", "NFLX", "AMD",
         "COST", "WMT", "BAC", "ORCL", "CRM", "INTC", "BA", "DIS", "PLTR", "MU"]


def _f(v):
    try:
        f = float(v)
        return None if math.isnan(f) or math.isinf(f) else f
    except (TypeError, ValueError):
        return None


def _records(df) -> list[dict]:
    if df is None or not isinstance(df, pd.DataFrame) or df.empty:
        return []
    d = df.reset_index()

    def conv(v):
        if isinstance(v, (bool, np.bool_)):
            return bool(v)
        if isinstance(v, (int, float, np.integer, np.floating)):
            return _f(v)
        if isinstance(v, (pd.Timestamp, datetime)):
            return None if pd.isna(v) else pd.Timestamp(v).isoformat()
        if v is None or (isinstance(v, float) and math.isnan(v)):
            return None
        return v if isinstance(v, str) else str(v)
    return [{str(k): conv(v) for k, v in r.items()} for r in d.to_dict("records")]


def _safe(fn, name: str, errors: list[str]):
    try:
        return fn()
    except Exception as exc:  # chaque bloc Yahoo peut manquer indépendamment
        log.info("consensus %s : %s", name, exc)
        errors.append(f"{name} indisponible")
        return None


def _upgrades(t: yf.Ticker, days: int = 180) -> list[dict]:
    df = t.upgrades_downgrades
    if df is None or df.empty:
        return []
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    out = []
    for when, r in df.iterrows():
        ts = pd.Timestamp(when)
        ts = ts.tz_localize("UTC") if ts.tzinfo is None else ts.tz_convert("UTC")
        if ts < cutoff:
            continue
        out.append({"date": ts.isoformat(), "firm": r.get("Firm"), "to": r.get("ToGrade") or None, "from": r.get("FromGrade") or None,
                    "action": r.get("Action"), "action_label": ACTIONS.get(r.get("Action"), r.get("Action")),
                    "pt_action": r.get("priceTargetAction") or "", "pt": _f(r.get("currentPriceTarget")) or None,
                    "pt_prior": _f(r.get("priorPriceTarget")) or None})
    return out


def ticker(symbol: str) -> dict:
    symbol = symbol.upper().strip()

    def compute():
        t = yf.Ticker(symbol)
        errors: list[str] = []
        q = market.yahoo_quote(symbol)
        if q.price is None:
            raise ProviderError(q.error or f"Ticker {symbol} introuvable sur Yahoo Finance.")
        rec = _records(_safe(lambda: t.recommendations, "Recommandations", errors))
        pt = _safe(lambda: t.analyst_price_targets, "Objectifs de cours", errors) or {}
        eest = _records(_safe(lambda: t.earnings_estimate, "Estimations de BPA", errors))
        rest = _records(_safe(lambda: t.revenue_estimate, "Estimations de chiffre d'affaires", errors))
        hist = _records(_safe(lambda: t.earnings_history, "Historique des surprises", errors))
        trend = _records(_safe(lambda: t.eps_trend, "Tendance des estimations", errors))
        revs = _records(_safe(lambda: t.eps_revisions, "Révisions", errors))
        growth = _records(_safe(lambda: t.growth_estimates, "Croissance attendue", errors))
        cal = _safe(lambda: t.calendar, "Calendrier", errors) or {}
        ups = _safe(lambda: _upgrades(t), "Avis des banques", errors) or []
        for lst in (eest, rest, trend, revs, growth):
            for r in lst:
                r["period_label"] = PERIODS.get(r.get("period"), r.get("period"))
        cur = rec[0] if rec else None
        score = None
        if cur:
            n = sum(cur.get(k) or 0 for k in ("strongBuy", "buy", "hold", "sell", "strongSell"))
            if n:
                # 1 = achat fort … 5 = vente forte (échelle usuelle des agrégateurs)
                score = (1 * (cur["strongBuy"] or 0) + 2 * (cur["buy"] or 0) + 3 * (cur["hold"] or 0) + 4 * (cur["sell"] or 0) + 5 * (cur["strongSell"] or 0)) / n
        recent = [u for u in ups if pd.Timestamp(u["date"]) >= pd.Timestamp.now(tz="UTC") - pd.Timedelta(days=90)]
        next_earn = None
        if isinstance(cal, dict) and cal.get("Earnings Date"):
            d = cal["Earnings Date"]
            next_earn = str(d[0] if isinstance(d, list) and d else d)
        beats = [h for h in hist if h.get("surprisePercent") is not None]
        return {
            "symbol": symbol, "name": q.name, "price": q.price, "currency": q.currency, "as_of": q.as_of.isoformat() if q.as_of else None,
            "quote_status": q.status, "recommendations": rec, "score": score, "price_targets": {k: _f(v) for k, v in pt.items()} if isinstance(pt, dict) else {},
            "upside_mean": (pt.get("mean") / q.price - 1) if isinstance(pt, dict) and pt.get("mean") and q.price else None,
            "earnings_estimate": eest, "revenue_estimate": rest, "earnings_history": hist, "eps_trend": trend,
            "eps_revisions": revs, "growth": growth, "upgrades": ups[:60],
            "summary": {
                "ups_90d": sum(1 for u in recent if u["action"] == "up"), "downs_90d": sum(1 for u in recent if u["action"] == "down"),
                "pt_raises_90d": sum(1 for u in recent if u["pt_action"] == "Raises"), "pt_cuts_90d": sum(1 for u in recent if u["pt_action"] == "Lowers"),
                "beats": sum(1 for h in beats if h["surprisePercent"] > 0), "misses": sum(1 for h in beats if h["surprisePercent"] < 0), "quarters": len(beats),
            },
            "next_earnings": next_earn, "calendar": {k: (str(v) if not isinstance(v, (int, float)) else v) for k, v in cal.items()} if isinstance(cal, dict) else {},
            "errors": errors, "source": SOURCE, "generated_at": datetime.now(timezone.utc).isoformat(),
        }
    return cache.get_or_compute(f"consensus:{symbol}", TTL, compute)


def street_feed(days: int = 14) -> dict:
    """Derniers avis des banques sur une liste de grandes capitalisations (fil de la page News)."""
    def compute():
        def one(s):
            try:
                return [u | {"symbol": s} for u in _upgrades(yf.Ticker(s), days)]
            except Exception as exc:
                log.info("avis %s : %s", s, exc)
                return []
        with ThreadPoolExecutor(max_workers=6) as ex:
            items = [u for lst in ex.map(one, WATCH) for u in lst]
        items.sort(key=lambda u: u["date"], reverse=True)
        return {"items": items[:150], "symbols": WATCH, "days": days, "source": SOURCE,
                "generated_at": datetime.now(timezone.utc).isoformat(),
                "note": "Avis publiés par les banques et brokers (note, objectif de cours) compilés par Yahoo Finance. Un avis reflète l'opinion d'un analyste, pas une certitude."}
    return cache.get_or_compute(f"street:{days}", TTL, compute)
