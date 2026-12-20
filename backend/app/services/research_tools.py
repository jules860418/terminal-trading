"""Outils mis à disposition de l'assistant IA : ils renvoient uniquement des données réelles déjà utilisées par le terminal.

Chaque résultat porte sa source et son horodatage. Les nombres sont arrondis pour limiter la taille du contexte ;
le contrôle des chiffres de la réponse se fait contre ces mêmes valeurs arrondies.
"""
from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Callable, Literal

import numpy as np
import pandas as pd
from pydantic import BaseModel, Field

from ..analytics import indicators as ind
from ..analytics.performance import period_changes
from ..db import get_conn
from ..providers import yahoo
from ..providers.base import ProviderError
from . import fundamentals, macro, market, news, portfolio


def _r(x, sig: int = 5):
    """Arrondi récursif à `sig` chiffres significatifs ; NaN/inf → None."""
    if isinstance(x, dict):
        return {k: _r(v, sig) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_r(v, sig) for v in x]
    if isinstance(x, (bool, np.bool_)) or x is None or isinstance(x, str):
        return bool(x) if isinstance(x, np.bool_) else x
    if isinstance(x, (int, np.integer)):
        return int(x)
    if isinstance(x, (float, np.floating)):
        x = float(x)
        if not math.isfinite(x):
            return None
        if x == 0:
            return 0.0
        return round(x, max(0, sig - 1 - int(math.floor(math.log10(abs(x))))))
    if hasattr(x, "isoformat"):
        return x.isoformat()
    return x


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# ---------- Entrées (validées avant exécution) ----------
class QuotesIn(BaseModel):
    symbols: list[str] = Field(min_length=1, max_length=10)


class SymbolIn(BaseModel):
    symbol: str = Field(min_length=1, max_length=20)


class FundIn(BaseModel):
    ticker: str = Field(min_length=1, max_length=10)
    peers: list[str] = Field(default_factory=list, max_length=5)


class NewsIn(BaseModel):
    symbol: str | None = None
    category: str | None = None
    limit: int = Field(12, ge=1, le=25)


class NoIn(BaseModel):
    pass


class PortfolioIn(BaseModel):
    portfolio_id: int
    period: Literal["1Y", "3Y", "5Y", "10Y"] = "5Y"


class RelationIn(BaseModel):
    relation_id: str


# ---------- Outils ----------
def get_quotes(a: QuotesIn) -> dict:
    qs = market.yahoo_quotes([(s.strip().upper(), None) for s in a.symbols])
    out = []
    for q in qs:
        if q.error:
            out.append({"symbol": q.symbol, "error": q.error})
            continue
        out.append({"symbol": q.symbol, "name": q.name, "price": q.price, "currency": q.currency, "change_1d_pct": q.change_pct,
                    "perf_pct": q.perf, "as_of": q.as_of, "status": q.status.value, "status_note": q.status_note, "source": q.source})
    return {"quotes": out, "retrieved_at": _now()}


def get_technical_analysis(a: SymbolIn) -> dict:
    sym = a.symbol.strip().upper()
    df, meta = yahoo.history(sym, "2y", "1d")
    df = df.rename(columns=str.lower)
    c, h, l = df["close"], df["high"], df["low"]
    last_t = df.index[-1]
    mac = ind.macd(c)
    bb = ind.bollinger(c)
    atr = ind.atr(h, l, c)
    view = df.iloc[-252:].copy()
    view["time"] = [int(pd.Timestamp(d.date()).timestamp()) for d in view.index]
    view = view.reset_index(drop=True)
    levels = ind.support_resistance(view)
    for lv in levels:
        lv["last_touch"] = datetime.fromtimestamp(lv["last_touch"], tz=timezone.utc).date().isoformat()
    tr = ind.trend(c, 252, 50)
    uv = ind.unusual_volume(df["volume"]) if "volume" in df and df["volume"].fillna(0).sum() > 0 else pd.Series(dtype=float)
    recent_uv = [{"date": d.date().isoformat(), "ratio_vs_avg20": float(r)} for d, r in uv.iloc[-20:].dropna().items()] if len(uv) else []
    s50, s200 = ind.sma(c, 50), ind.sma(c, 200)
    cross = None
    for i in range(len(c) - 1, max(len(c) - 252, 200), -1):
        if s50.iloc[i - 1] <= s200.iloc[i - 1] and s50.iloc[i] > s200.iloc[i]:
            cross = {"kind": "golden cross (SMA50 passe au-dessus de SMA200)", "date": c.index[i].date().isoformat()}
            break
        if s50.iloc[i - 1] >= s200.iloc[i - 1] and s50.iloc[i] < s200.iloc[i]:
            cross = {"kind": "death cross (SMA50 passe sous SMA200)", "date": c.index[i].date().isoformat()}
            break
    last = float(c.iloc[-1])
    y = c.iloc[-252:]
    return _r({
        "symbol": sym, "currency": meta.get("currency"), "last_close": last, "last_bar_date": last_t.date().isoformat(),
        "perf_pct": period_changes(c), "high_52w": float(y.max()), "low_52w": float(y.min()),
        "sma": {str(n): float(ind.sma(c, n).iloc[-1]) for n in (20, 50, 100, 200)},
        "ema": {str(n): float(ind.ema(c, n).iloc[-1]) for n in (20, 50)},
        "price_vs_sma_pct": {str(n): (last / float(ind.sma(c, n).iloc[-1]) - 1) * 100 for n in (50, 200)},
        "rsi14": float(ind.rsi(c).iloc[-1]),
        "macd": {k: float(mac[k].iloc[-1]) for k in ("macd", "signal", "hist")},
        "bollinger20_2": {k: float(bb[k].iloc[-1]) for k in bb.columns},
        "atr14": float(atr.iloc[-1]), "atr14_pct_of_price": float(atr.iloc[-1]) / last * 100,
        "fibonacci_52w": ind.fibonacci(view["high"], view["low"]),
        "support_resistance_52w": levels,
        "trend_50d": tr, "last_sma50_200_cross_12m": cross, "unusual_volume_last_20_sessions": recent_uv,
        "source": "Yahoo Finance (cours quotidiens, différés) ; indicateurs calculés par le terminal",
        "conventions": "RSI et ATR de Wilder (14) ; MACD 12/26/9 ; Bollinger 20 / 2 écarts-types ; tendance = régression du log-prix sur 50 séances (sans tendance nette si R² < 0,3).",
        "retrieved_at": _now(),
    })


def get_fundamentals(a: FundIn) -> dict:
    d = fundamentals.overview(a.ticker.strip().upper(), [p.strip().upper() for p in a.peers])
    keys = ("year", "revenue", "revenue_growth", "gross_margin", "operating_margin", "net_margin", "eps", "eps_growth", "fcf",
            "roe", "roic", "debt_to_equity", "current_ratio", "net_income", "ebitda", "debt", "cash", "dps")
    rows = [{k: r.get(k) for k in keys} for r in d["statements"][-6:]]
    snap_keys = ("ticker", "name", "price", "currency", "price_time", "market_cap", "enterprise_value", "pe", "ev_ebitda", "ps", "pb",
                 "dividend_yield", "peg", "fcf_yield", "fiscal_year", "fiscal_end", "net_debt", "shares", "eps_cagr_3y", "revenue_cagr_5y")
    return _r({
        **{k: d.get(k) for k in snap_keys},
        "annual_statements_last_years": rows,
        "units": "montants en dollars ; marges, croissances, ROE, ROIC et rendements en fraction (0,25 = 25 %)",
        "historical_median_multiples": d["historical_median"], "peer_median_multiples": d["peer_median"],
        "peers": [{k: p.get(k) for k in ("ticker", "name", "pe", "ev_ebitda", "ps", "pb", "market_cap")} for p in d["peers"]],
        "peer_errors": d["peer_errors"],
        "yahoo_estimates_unofficial": {k: d["yahoo"].get(k) for k in ("forwardPE", "forwardEps", "sector", "industry")},
        "source": f"{d['source']} (rapports 10-K) ; cours Yahoo Finance (différé)",
        "warning": "Les multiples « forward » Yahoo reposent sur des estimations d'analystes non officielles.",
        "retrieved_at": _now(),
    })


def get_macro_snapshot(_: NoIn) -> dict:
    d = macro.dashboard()
    out = []
    for i in d["indicators"]:
        if i.get("error"):
            out.append({"id": i["id"], "label": i["label"], "error": i["error"]})
            continue
        out.append({"id": i["id"], "label": i["label"], "group": i["group"], "value": i["value"], "unit": i["unit"],
                    "observation_period": i["date"], "previous": i["previous"], "year_ago": i["year_ago"],
                    "last_policy_move": i.get("last_move")})
    return _r({"indicators": out, "units_note": "unit '%' = pourcentage ; inflation et PIB en glissement annuel sauf mention ; PAYEMS en milliers d'emplois créés sur le mois",
               "notes": d["notes"], "source": d["source"], "retrieved_at": _now()})


def get_yield_curve(_: NoIn) -> dict:
    d = macro.yield_curve()
    return _r({"as_of": d["as_of"], "curves": [{"label": c["label"], "date": c["date"], "yields_pct": {p["label"]: p["value"] for p in c["points"]}} for c in d["curves"]],
               "spreads_latest_pct": {k: v["value"] for k, v in d["spread_latest"].items()}, "inversion": d["inversion"],
               "source": d["source"], "retrieved_at": _now()})


def get_market_overview(_: NoIn) -> dict:
    ov, sec = market.overview(), market.sectors()
    rows = []
    for g in ov["groups"]:
        for q in g["items"]:
            rows.append({"group": g["name"], "symbol": q["symbol"], "name": q["name"], "price": q["price"], "perf": q["perf"],
                         "perf_unit": "points de base" if q["perf_unit"] == "bp" else "%", "as_of": q["as_of"], "status": q["status"], "error": q["error"]})
    sectors = [{"etf": q["symbol"], "name": q["name"], "perf_pct": q["perf"], "error": q["error"]} for q in sec["items"]]
    return _r({"instruments": rows, "us_sectors": sectors, "sectors_note": sec["note"],
               "source": "Yahoo Finance (différé) ; taux US : FRED", "retrieved_at": _now()})


def get_news(a: NewsIn) -> dict:
    d = news.feed(a.category, a.symbol.strip().upper() if a.symbol else None, a.limit)
    return {"items": [{k: it[k] for k in ("title", "source", "published", "link")} | {"summary": it["summary"][:240]} for it in d["items"]],
            "failed_feeds": [f["source"] for f in d["feeds"] if not f["ok"]], "categories": d["categories"],
            "note": "Titres et chapôs des flux RSS ; le contenu complet des articles n'est pas lu par cet outil.", "retrieved_at": _now()}


def list_portfolios(_: NoIn) -> dict:
    with get_conn() as conn:
        ps = conn.execute("SELECT id, name FROM portfolios ORDER BY id").fetchall()
        out = [{"id": p["id"], "name": p["name"], "holdings": [{"symbol": h["symbol"], "weight": h["weight"]} for h in conn.execute(
            "SELECT symbol, weight FROM portfolio_holdings WHERE portfolio_id=? ORDER BY weight DESC", (p["id"],))]} for p in ps]
    return {"portfolios": out}


def analyze_portfolio(a: PortfolioIn) -> dict:
    ps = {p["id"]: p for p in list_portfolios(NoIn())["portfolios"]}
    p = ps.get(a.portfolio_id)
    if not p:
        raise ProviderError(f"Portefeuille {a.portfolio_id} introuvable.")
    rf = portfolio.risk_free()
    d = portfolio.analyze(p["holdings"], a.period, "SPY", rf.get("value") or 0.0, "monthly", "USD")
    return _r({"portfolio": p["name"], "period": f"{d['start']} → {d['end']}", "risk_free_used": rf,
               "metrics_portfolio": d["portfolio"], "metrics_equal_weight": d.get("equal_weight"), "metrics_benchmark_SPY": d.get("benchmark_metrics"),
               "assets": d["assets"], "units": "rendements, volatilités et drawdowns en fraction (0,12 = 12 %) ; rebalancement mensuel ; devise USD",
               "source": "Yahoo Finance (clôtures ajustées) ; taux sans risque FRED", "retrieved_at": _now()})


def get_macro_relation(a: RelationIn) -> dict:
    d = macro.relation(a.relation_id, None, None, 20, 36)
    return _r({k: d[k] for k in ("label", "reading", "n", "start", "end", "corr", "beta", "subperiods", "caveat")}
              | {"a": d["a"], "b": d["b"], "rolling_corr_last": d["rolling_corr"][-1] if d["rolling_corr"] else None, "retrieved_at": _now()})


NO_PARAMS = {"type": "object", "properties": {}, "additionalProperties": False}

# nom → (fonction, modèle d'entrée, description, schéma JSON)
TOOLS: dict[str, tuple[Callable, type[BaseModel], str, dict]] = {
    "get_quotes": (get_quotes, QuotesIn, "Dernières cotations Yahoo (différées) et performances 1J/1S/1M/YTD/1A en % pour 1 à 10 symboles Yahoo (ex. AAPL, MC.PA, ^GSPC, EURUSD=X).",
                   {"type": "object", "properties": {"symbols": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 10}}, "required": ["symbols"], "additionalProperties": False}),
    "get_technical_analysis": (get_technical_analysis, SymbolIn, "Analyse technique quotidienne calculée par le terminal sur 2 ans : moyennes mobiles, RSI, MACD, Bollinger, ATR, Fibonacci 52 semaines, supports/résistances, tendance, volumes inhabituels, croisements SMA50/200.",
                               {"type": "object", "properties": {"symbol": {"type": "string"}}, "required": ["symbol"], "additionalProperties": False}),
    "get_fundamentals": (get_fundamentals, FundIn, "Fondamentaux d'une société cotée aux États-Unis (SEC EDGAR, rapports 10-K) : comptes annuels, marges, ROE/ROIC, endettement, multiples actuels et historiques, comparables optionnels (tickers US).",
                         {"type": "object", "properties": {"ticker": {"type": "string"}, "peers": {"type": "array", "items": {"type": "string"}, "maxItems": 5}}, "required": ["ticker"], "additionalProperties": False}),
    "get_macro_snapshot": (get_macro_snapshot, NoIn, "Derniers indicateurs macro officiels (FRED) : inflation US et zone euro, PIB, emploi, confiance, taux Fed et BCE, taux souverains, dollar.", NO_PARAMS),
    "get_yield_curve": (get_yield_curve, NoIn, "Courbe des taux US (1 mois à 30 ans) aujourd'hui, il y a 1 mois, 1 an et 3 ans, pentes 10a-2a et 10a-3m et état d'inversion.", NO_PARAMS),
    "get_market_overview": (get_market_overview, NoIn, "Vue d'ensemble des marchés : indices US et internationaux, VIX, matières premières, devises, bitcoin, taux US, et performances des 11 secteurs US.", NO_PARAMS),
    "get_news": (get_news, NewsIn, "Titres d'actualité récents (flux RSS) avec source, date et lien ; filtrer par symbole (actus société) ou par catégorie.",
                 {"type": "object", "properties": {"symbol": {"type": "string"}, "category": {"type": "string", "enum": ["Marchés", "Macro & banques centrales", "Entreprises & résultats", "Technologie", "Énergie & matières premières", "Crypto", "France & Europe"]},
                                                   "limit": {"type": "integer", "minimum": 1, "maximum": 25}}, "additionalProperties": False}),
    "list_portfolios": (list_portfolios, NoIn, "Liste les portefeuilles enregistrés par l'utilisateur (id, nom, lignes et poids).", NO_PARAMS),
    "analyze_portfolio": (analyze_portfolio, PortfolioIn, "Métriques d'un portefeuille enregistré (rendement, volatilité, Sharpe, Sortino, drawdown, bêta vs SPY, contribution au risque).",
                          {"type": "object", "properties": {"portfolio_id": {"type": "integer"}, "period": {"type": "string", "enum": ["1Y", "3Y", "5Y", "10Y"]}}, "required": ["portfolio_id"], "additionalProperties": False}),
    "get_macro_relation": (get_macro_relation, RelationIn, "Corrélation historique mensuelle entre une variable macro et un actif (relations prédéfinies).",
                           {"type": "object", "properties": {"relation_id": {"type": "string", "enum": [r["id"] for r in macro.RELATIONS]}}, "required": ["relation_id"], "additionalProperties": False}),
}


def api_tools() -> list[dict]:
    return [{"name": n, "description": d, "input_schema": s, "eager_input_streaming": True} for n, (_, _, d, s) in TOOLS.items()]


def run(name: str, raw_input) -> tuple[bool, dict]:
    """Valide l'entrée puis exécute l'outil. Renvoie (succès, résultat ou erreur)."""
    if name not in TOOLS:
        return False, {"error": f"Outil inconnu : {name}"}
    fn, model, _, _ = TOOLS[name]
    try:
        args = model.model_validate(raw_input if isinstance(raw_input, dict) else {})
    except Exception as exc:  # entrée invalide ou tronquée : on ne l'exécute pas
        return False, {"INVALID_INPUT": str(exc)[:500]}
    try:
        return True, fn(args)
    except ProviderError as exc:
        return False, {"error": str(exc)}
    except Exception as exc:  # erreur inattendue : signalée au modèle plutôt que d'interrompre la réponse
        return False, {"error": f"Erreur interne de l'outil : {exc.__class__.__name__}"}
