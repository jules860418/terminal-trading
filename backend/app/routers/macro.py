from fastapi import APIRouter, HTTPException, Query
from fastapi.concurrency import run_in_threadpool

from ..providers.base import ProviderError
from ..services import macro as svc

router = APIRouter(prefix="/api/macro", tags=["macro"])


@router.get("/dashboard")
async def dashboard():
    return await run_in_threadpool(svc.dashboard)


@router.get("/series")
async def series(ids: str, years: float | None = Query(None, ge=0.5, le=80)):
    id_list = [i.strip() for i in ids.split(",") if i.strip()][:8]
    try:
        return await run_in_threadpool(svc.series, id_list, years)
    except ProviderError as exc:
        raise HTTPException(422, str(exc))


@router.get("/curve")
async def curve():
    try:
        return await run_in_threadpool(svc.yield_curve)
    except ProviderError as exc:
        raise HTTPException(502, str(exc))


@router.get("/relations")
def presets():
    return svc.presets()


@router.get("/relation")
async def relation(id: str | None = None, a: str | None = None, b: str | None = None,
                   years: int = Query(20, ge=0, le=60), window: int = Query(36, ge=12, le=120)):
    try:
        return await run_in_threadpool(svc.relation, id, a, b, years, window)
    except ProviderError as exc:
        raise HTTPException(422, str(exc))
