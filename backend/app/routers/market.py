from fastapi import APIRouter, HTTPException, Query
from fastapi.concurrency import run_in_threadpool

from ..cache import cache
from ..providers import yahoo
from ..providers.base import ProviderError
from ..services import charting, market

router = APIRouter(prefix="/api", tags=["market"])

PERIOD_MAP = {
    # libellé interface -> (période Yahoo, intervalle par défaut)
    "1D": ("1d", "5m"),
    "5D": ("5d", "15m"),
    "1M": ("1mo", "1d"),
    "6M": ("6mo", "1d"),
    "YTD": ("ytd", "1d"),
    "1Y": ("1y", "1d"),
    "5Y": ("5y", "1wk"),
    "MAX": ("max", "1mo"),
}


@router.get("/market/overview")
async def overview():
    return await run_in_threadpool(market.overview)


@router.get("/market/sectors")
async def sectors():
    return await run_in_threadpool(market.sectors)


@router.get("/quotes")
async def quotes(symbols: str = Query(..., description="Symboles séparés par des virgules")):
    items = [(s.strip().upper(), None) for s in symbols.split(",") if s.strip()][:50]
    res = await run_in_threadpool(market.yahoo_quotes, items)
    return [q.model_dump(mode="json") for q in res]


@router.get("/search")
async def search(q: str = Query(..., min_length=1, max_length=64)):
    try:
        return await run_in_threadpool(lambda: cache.get_or_compute(f"search:{q.lower()}", 3600, lambda: yahoo.search(q)))
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.get("/history/{symbol}")
async def history(symbol: str, range: str = "1Y", interval: str | None = None):
    if range not in PERIOD_MAP:
        raise HTTPException(400, f"Période inconnue : {range}")
    period, default_interval = PERIOD_MAP[range]
    iv = interval or default_interval
    intraday = iv.endswith("m") and not iv.endswith("mo")

    def load():
        df, meta = yahoo.history(symbol, period, iv)
        return {
            "symbol": symbol,
            "name": meta.get("longName") or meta.get("shortName") or symbol,
            "currency": meta.get("currency"),
            "exchange": meta.get("fullExchangeName") or meta.get("exchangeName"),
            "timezone": meta.get("exchangeTimezoneName"),
            "interval": iv,
            "range": range,
            "intraday": intraday,
            "source": yahoo.SOURCE,
            "status": "delayed",
            "status_note": yahoo.DELAY_NOTE,
            "bars": [b.model_dump() for b in yahoo.to_bars(df, intraday)],
        }

    try:
        ttl = 60 if intraday else 900
        return await run_in_threadpool(lambda: cache.get_or_compute(f"hist:{symbol}:{period}:{iv}", ttl, load))
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.get("/chart/{symbol}")
async def chart(symbol: str, range: str = "1Y", interval: str | None = None, lite: bool = False):
    try:
        return await run_in_threadpool(charting.chart, symbol.upper(), range, interval, lite)
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
