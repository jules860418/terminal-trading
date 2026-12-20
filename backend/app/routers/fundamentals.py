from fastapi import APIRouter, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from ..providers.base import ProviderError
from ..services import fundamentals as svc

router = APIRouter(prefix="/api/fundamentals", tags=["fundamentals"])


@router.get("/{ticker}")
async def overview(ticker: str, peers: str = ""):
    peer_list = [p.strip().upper() for p in peers.split(",") if p.strip() and p.strip().upper() != ticker.upper()]
    try:
        return await run_in_threadpool(svc.overview, ticker.upper(), peer_list)
    except ProviderError as exc:
        raise HTTPException(422, str(exc))


class DcfIn(BaseModel):
    fcf0: float
    growth: float = Field(ge=-0.5, le=1.0)
    years: int = Field(5, ge=1, le=15)
    wacc: float = Field(gt=0, le=0.5)
    terminal_growth: float = Field(ge=-0.05, le=0.06)
    net_debt: float
    shares: float = Field(gt=0)


@router.post("/dcf")
async def dcf(body: DcfIn):
    try:
        return svc.run_dcf(**body.model_dump())
    except ValueError as exc:
        raise HTTPException(422, str(exc))
