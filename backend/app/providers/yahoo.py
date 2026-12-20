"""Adaptateur Yahoo Finance via yfinance.

Yahoo n'a pas d'API officielle : usage personnel uniquement, pas de redistribution.
Les cotations peuvent être différées selon la place (souvent 15 à 20 min) ; on les marque
donc toujours comme « différé possible » et on affiche l'horodatage réel de la dernière cotation.
"""
from __future__ import annotations

import logging
import time
from datetime import datetime, timedelta, timezone

import pandas as pd
import yfinance as yf

from ..analytics.performance import period_changes
from .base import Bar, DataStatus, ProviderError, Quote

log = logging.getLogger(__name__)

SOURCE = "Yahoo Finance"
DELAY_NOTE = "Yahoo Finance : cotation possiblement différée (jusqu'à 15-20 min selon la place)."

VALID = {
    # période -> intervalles autorisés par Yahoo
    "1d": ["1m", "2m", "5m", "15m", "30m", "60m"],
    "5d": ["1m", "2m", "5m", "15m", "30m", "60m", "1d"],
    "1mo": ["2m", "5m", "15m", "30m", "60m", "1d"],
    "3mo": ["60m", "1d", "1wk"],
    "6mo": ["60m", "1d", "1wk"],
    "1y": ["60m", "1d", "1wk", "1mo"],
    "2y": ["60m", "1d", "1wk", "1mo"],
    "5y": ["1d", "1wk", "1mo"],
    "10y": ["1d", "1wk", "1mo"],
    "ytd": ["60m", "1d", "1wk"],
    "max": ["1d", "1wk", "1mo"],
}


def history(symbol: str, period: str = "2y", interval: str = "1d") -> tuple[pd.DataFrame, dict]:
    if period not in VALID:
        raise ProviderError(f"Période inconnue : {period}")
    if interval not in VALID[period]:
        raise ProviderError(f"Intervalle {interval} non disponible sur Yahoo pour la période {period}.")
    try:
        t = yf.Ticker(symbol)
        df = t.history(period=period, interval=interval, auto_adjust=False, actions=False, raise_errors=True)
    except Exception as exc:  # yfinance lève des exceptions variées (réseau, limite de requêtes, cache local)
        log.warning("Yahoo %s %s/%s : %s: %s", symbol, period, interval, type(exc).__name__, exc)
        raise ProviderError(f"Yahoo Finance n'a pas renvoyé de données pour {symbol} : {type(exc).__name__} {exc}".strip()) from exc
    if df is None or df.empty:
        raise ProviderError(f"Aucune donnée Yahoo Finance pour {symbol}.")
    try:
        meta = dict(t.history_metadata or {})
    except Exception as exc:  # métadonnées facultatives
        log.warning("Métadonnées Yahoo indisponibles pour %s : %s", symbol, exc)
        meta = {}
    return df, meta


def market_time(meta: dict) -> datetime | None:
    """Heure de la dernière cotation : selon la version de yfinance, entier UNIX ou Timestamp pandas."""
    v = meta.get("regularMarketTime")
    if v is None or v == "":
        return None
    try:
        if isinstance(v, (int, float)):
            return datetime.fromtimestamp(int(v), tz=timezone.utc)
        ts = pd.Timestamp(v)
        ts = ts.tz_localize("UTC") if ts.tzinfo is None else ts.tz_convert("UTC")
        return ts.to_pydatetime()
    except (TypeError, ValueError, OverflowError):
        return None


CLOSED_AFTER = timedelta(minutes=30)


def market_closed(as_of: datetime | None, now: datetime | None = None) -> bool | None:
    """Pas de nouvelle cotation depuis plus de 30 min (au-delà du différé de 15-20 min) : place fermée, le prix est la clôture."""
    if as_of is None:
        return None
    return ((now or datetime.now(timezone.utc)) - as_of) > CLOSED_AFTER


def to_bars(df: pd.DataFrame, intraday: bool) -> list[Bar]:
    bars: list[Bar] = []
    for ts, row in df.iterrows():
        if any(pd.isna(row.get(c)) for c in ("Open", "High", "Low", "Close")):
            continue
        ts = pd.Timestamp(ts)
        if intraday:
            t = int(ts.tz_convert("UTC").timestamp()) if ts.tzinfo else int(ts.timestamp())
        else:
            t = int(pd.Timestamp(ts.date()).tz_localize("UTC").timestamp())
        vol = row.get("Volume")
        bars.append(Bar(time=t, open=float(row["Open"]), high=float(row["High"]), low=float(row["Low"]),
                        close=float(row["Close"]), volume=None if pd.isna(vol) else float(vol)))
    return bars


def quote(symbol: str, name: str | None = None) -> Quote:
    """Cotation + performances 1J/1S/1M/YTD/1A ; une erreur inattendue donne une cotation « indisponible », jamais un plantage."""
    try:
        return _quote(symbol, name)
    except Exception as exc:
        log.exception("Cotation %s", symbol)
        return Quote(symbol=symbol, name=name, source=SOURCE, status=DataStatus.unavailable, error=f"Erreur inattendue : {type(exc).__name__} {exc}")


def _quote(symbol: str, name: str | None = None) -> Quote:
    """Cotation + performances 1J/1S/1M/YTD/1A calculées sur 2 ans d'historique quotidien."""
    try:
        df, meta = history(symbol, "2y", "1d")
    except ProviderError:
        # Yahoo refuse parfois une requête parmi plusieurs lancées en parallèle (limite de débit) : on réessaie une fois.
        time.sleep(1.5)
        try:
            df, meta = history(symbol, "2y", "1d")
        except ProviderError as exc:
            return Quote(symbol=symbol, name=name, source=SOURCE, status=DataStatus.unavailable, error=str(exc))
    closes = df["Close"]
    perf = period_changes(closes, "pct")
    s = closes.dropna()
    last = float(s.iloc[-1])
    prev = float(s.iloc[-2]) if len(s) > 1 else None
    as_of = market_time(meta)
    last_ts = pd.Timestamp(s.index[-1])
    session_date = last_ts.date().isoformat()
    closed = market_closed(as_of)
    return Quote(
        symbol=symbol,
        name=name or meta.get("longName") or meta.get("shortName") or symbol,
        price=last,
        currency=meta.get("currency"),
        change=(last - prev) if prev is not None else None,
        change_pct=perf.get("1D"),
        perf=perf,
        as_of=as_of,
        session_date=session_date,
        market_closed=closed,
        exchange_tz=meta.get("exchangeTimezoneName"),
        exchange=meta.get("fullExchangeName") or meta.get("exchangeName"),
        source=SOURCE,
        status=DataStatus.delayed,
        status_note=DELAY_NOTE,
        spark=[float(x) for x in s.iloc[-66:].tolist()],  # ~3 mois de séances
    )


def search(query: str, limit: int = 12) -> list[dict]:
    try:
        res = yf.Search(query, max_results=limit, news_count=0)
        quotes = res.quotes or []
    except Exception as exc:
        raise ProviderError(f"Recherche Yahoo indisponible : {exc}") from exc
    out = []
    for q in quotes:
        if not q.get("symbol"):
            continue
        out.append({
            "symbol": q.get("symbol"),
            "name": q.get("longname") or q.get("shortname") or q.get("symbol"),
            "exchange": q.get("exchDisp") or q.get("exchange"),
            "type": q.get("typeDisp") or q.get("quoteType"),
        })
    return out
