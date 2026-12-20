from fastapi import APIRouter, HTTPException
from fastapi.concurrency import run_in_threadpool

from ..providers.base import ProviderError
from ..services import calendar as cal
from ..services import consensus as cons
from ..services import options as svc

router = APIRouter(prefix="/api", tags=["options", "calendar", "consensus"])


async def _run(fn, *args, code: int = 502):
    try:
        return await run_in_threadpool(fn, *args)
    except ProviderError as exc:
        raise HTTPException(code, str(exc))


@router.get("/options/analyze")
async def analyze(symbol: str = "SPY"):
    return await _run(svc.analyze, symbol[:15], code=422)


@router.get("/options/chain")
async def chain(symbol: str, exp: str):
    return await _run(svc.chain, symbol.upper()[:15], exp[:10], code=422)


@router.get("/options/vol")
async def vol():
    return await _run(svc.vol_regime)


@router.get("/calendar/economic")
async def economic(back: int = 7, ahead: int = 28):
    return await _run(cal.economic, max(0, min(back, 30)), max(1, min(ahead, 60)))


@router.get("/calendar/earnings")
async def earnings(back: int = 3, ahead: int = 21, min_cap: float = 5e9):
    return await _run(cal.earnings, max(0, min(back, 30)), max(1, min(ahead, 45)), max(min_cap, 1e8))


@router.get("/consensus/street")
async def street(days: int = 14):
    return await _run(cons.street_feed, max(1, min(days, 90)))


@router.get("/consensus/{symbol}")
async def consensus(symbol: str):
    return await _run(cons.ticker, symbol[:15], code=422)
