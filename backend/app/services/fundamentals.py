"""Analyse fondamentale : états financiers SEC + cours Yahoo + valorisation (estimations)."""
from __future__ import annotations

import statistics
from concurrent.futures import ThreadPoolExecutor

import pandas as pd
import yfinance as yf

from ..analytics import fundamentals as fa
from ..cache import cache
from ..providers import sec, yahoo
from ..providers.base import ProviderError


def _shares(facts: dict, rows: list[dict]) -> tuple[float | None, str]:
    dei = facts.get("facts", {}).get("dei", {}).get("EntityCommonStockSharesOutstanding", {}).get("units", {}).get("shares", [])
    if dei:
        last = max(dei, key=lambda e: (e.get("end", ""), e.get("filed", "")))
        return float(last["val"]), f"actions en circulation au {last['end']} (page de garde du dernier dépôt SEC)"
    for r in reversed(rows):
        if r.get("diluted_shares"):
            return r["diluted_shares"], f"nombre moyen dilué d'actions, exercice {r['year']}"
    return None, "indisponible"


def _yahoo_info(ticker: str) -> dict:
    def load():
        try:
            info = yf.Ticker(ticker).info or {}
        except Exception:
            return {}
        keep = ("forwardPE", "trailingPE", "pegRatio", "trailingPegRatio", "forwardEps", "sector", "industry", "longName", "currency")
        return {k: info.get(k) for k in keep if info.get(k) is not None}
    return cache.get_or_compute(f"yinfo:{ticker}", 6 * 3600, load)


def _price_history(ticker: str) -> pd.Series:
    df, _ = yahoo.history(ticker, "max", "1d")
    s = df["Close"].dropna()
    s.index = pd.DatetimeIndex([pd.Timestamp(t.date()) for t in s.index])
    return s


def _snapshot(ticker: str) -> dict:
    """Ratios de valorisation actuels d'une société (utilisé aussi pour les comparables)."""
    facts = sec.company_facts(ticker)
    st = fa.statements(facts, 12)
    rows = st["rows"]
    if not rows:
        raise ProviderError(f"Pas d'exercice annuel exploitable pour {ticker}.")
    q = yahoo.quote(ticker)
    if q.price is None:
        raise ProviderError(f"Cours indisponible pour {ticker} : {q.error}")
    shares, shares_note = _shares(facts, rows)
    last = rows[-1]
    price = q.price
    mcap = price * shares if shares else None
    debt, cash = last.get("debt") or 0.0, last.get("cash") or 0.0
    ev = mcap + debt - cash if mcap is not None else None
    div = lambda a, b: a / b if a is not None and b not in (None, 0) else None  # noqa: E731
    eps_hist = [r for r in rows if r.get("eps") is not None]
    eps_cagr = fa.cagr(eps_hist[-4]["eps"], eps_hist[-1]["eps"], eps_hist[-1]["year"] - eps_hist[-4]["year"]) if len(eps_hist) >= 4 else None
    pe = div(price, last.get("eps")) if last.get("eps") and last["eps"] > 0 else None
    return {
        "ticker": ticker.upper(), "name": facts.get("entityName") or q.name, "currency": q.currency, "price": price,
        "price_time": q.as_of.isoformat() if q.as_of else None, "price_status": q.status.value,
        "shares": shares, "shares_note": shares_note, "fiscal_year": last["year"], "fiscal_end": last.get("end"),
        "market_cap": mcap, "enterprise_value": ev, "net_debt": debt - cash,
        "pe": pe, "ev_ebitda": div(ev, last.get("ebitda")) if last.get("ebitda") and last["ebitda"] > 0 else None,
        "ps": div(mcap, last.get("revenue")), "pb": div(mcap, last.get("equity")) if last.get("equity") and last["equity"] > 0 else None,
        "dividend_yield": div(last.get("dps"), price), "eps_cagr_3y": eps_cagr,
        "peg": (pe / (eps_cagr * 100)) if pe and eps_cagr and eps_cagr > 0 else None,
        "fcf_yield": div(last.get("fcf"), mcap),
        "_rows": rows, "_tags": st["tags"],
    }


def snapshot(ticker: str) -> dict:
    return cache.get_or_compute(f"fsnap:{ticker.upper()}", 900, lambda: _snapshot(ticker))


def overview(ticker: str, peers: list[str]) -> dict:
    snap = snapshot(ticker)
    rows = snap["_rows"]
    yinfo = _yahoo_info(ticker)

    # Multiples historiques : cours de clôture à la date de clôture de chaque exercice
    hist = []
    try:
        px = _price_history(ticker)
        for r in rows:
            if not r.get("end"):
                continue
            s = px.loc[: pd.Timestamp(r["end"])]
            if s.empty:
                continue
            p = float(s.iloc[-1])
            mcap = p * snap["shares"] if snap["shares"] else None  # approximation : nombre d'actions actuel
            if r.get("diluted_shares"):
                mcap = p * r["diluted_shares"]
            hist.append({
                "year": r["year"], "price": p,
                "pe": p / r["eps"] if r.get("eps") and r["eps"] > 0 else None,
                "ps": mcap / r["revenue"] if mcap and r.get("revenue") else None,
                "pb": mcap / r["equity"] if mcap and r.get("equity") and r["equity"] > 0 else None,
                "ev_ebitda": (mcap + (r.get("debt") or 0) - (r.get("cash") or 0)) / r["ebitda"] if mcap and r.get("ebitda") and r["ebitda"] > 0 else None,
            })
    except ProviderError:
        pass

    def med(key, data):
        vals = [x[key] for x in data if x.get(key) is not None and x[key] > 0]
        return statistics.median(vals) if vals else None

    last = rows[-1]
    hist_med = {k: med(k, hist) for k in ("pe", "ps", "pb", "ev_ebitda")}
    implied_hist = {}
    if hist_med["pe"] and last.get("eps") and last["eps"] > 0:
        implied_hist["pe"] = hist_med["pe"] * last["eps"]
    if hist_med["ev_ebitda"] and last.get("ebitda") and snap["shares"]:
        implied_hist["ev_ebitda"] = (hist_med["ev_ebitda"] * last["ebitda"] - snap["net_debt"]) / snap["shares"]

    # Comparables
    peer_rows, peer_errors = [], []
    if peers:
        with ThreadPoolExecutor(max_workers=4) as pool:
            futs = {p: pool.submit(snapshot, p) for p in peers[:8]}
        for p, f in futs.items():
            try:
                s = f.result()
                peer_rows.append({k: v for k, v in s.items() if not k.startswith("_")})
            except ProviderError as exc:
                peer_errors.append({"ticker": p, "error": str(exc)})
    peer_med = {k: med(k, peer_rows) for k in ("pe", "ev_ebitda", "ps", "pb")}
    implied_peers = {}
    if peer_med["pe"] and last.get("eps") and last["eps"] > 0:
        implied_peers["pe"] = peer_med["pe"] * last["eps"]
    if peer_med["ev_ebitda"] and last.get("ebitda") and snap["shares"]:
        implied_peers["ev_ebitda"] = (peer_med["ev_ebitda"] * last["ebitda"] - snap["net_debt"]) / snap["shares"]
    if peer_med["ps"] and last.get("revenue") and snap["shares"]:
        implied_peers["ps"] = peer_med["ps"] * last["revenue"] / snap["shares"]

    # Hypothèses DCF par défaut (modifiables dans l'interface)
    fcf_rows = [r for r in rows if r.get("fcf") is not None]
    rev_rows = [r for r in rows if r.get("revenue")]
    rev_cagr = fa.cagr(rev_rows[-6]["revenue"], rev_rows[-1]["revenue"], rev_rows[-1]["year"] - rev_rows[-6]["year"]) if len(rev_rows) >= 6 else (
        fa.cagr(rev_rows[0]["revenue"], rev_rows[-1]["revenue"], rev_rows[-1]["year"] - rev_rows[0]["year"]) if len(rev_rows) >= 2 else None)
    return {
        **{k: v for k, v in snap.items() if not k.startswith("_")},
        "source": sec.SOURCE, "statements": rows, "tags": snap["_tags"],
        "yahoo": yinfo, "historical_multiples": hist, "historical_median": hist_med, "implied_from_history": implied_hist,
        "peers": peer_rows, "peer_errors": peer_errors, "peer_median": peer_med, "implied_from_peers": implied_peers,
        "dcf_defaults": {
            "fcf0": fcf_rows[-1]["fcf"] if fcf_rows else None, "fcf_year": fcf_rows[-1]["year"] if fcf_rows else None,
            "growth": max(0.0, min(0.15, rev_cagr)) if rev_cagr is not None else 0.05,
            "growth_note": f"TCAC du chiffre d'affaires sur {min(5, len(rev_rows) - 1)} ans, borné entre 0 et 15 %" if rev_cagr is not None else "valeur par défaut",
            "years": 5, "wacc": 0.09, "terminal_growth": 0.025,
        },
        "revenue_cagr_5y": rev_cagr,
    }


def run_dcf(fcf0: float, growth: float, years: int, wacc: float, terminal_growth: float, net_debt: float, shares: float) -> dict:
    base = fa.dcf(fcf0, growth, years, wacc, terminal_growth, net_debt, shares)
    grid = []
    for w in (wacc - 0.01, wacc - 0.005, wacc, wacc + 0.005, wacc + 0.01):
        row = []
        for g in (terminal_growth - 0.01, terminal_growth - 0.005, terminal_growth, terminal_growth + 0.005, terminal_growth + 0.01):
            try:
                row.append(fa.dcf(fcf0, growth, years, w, g, net_debt, shares)["per_share"])
            except ValueError:
                row.append(None)
        grid.append({"wacc": w, "values": row})
    base["sensitivity"] = {"terminal_growths": [terminal_growth + d for d in (-0.01, -0.005, 0, 0.005, 0.01)], "rows": grid}
    return base
