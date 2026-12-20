from fastapi import APIRouter, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from ..providers.base import ProviderError
from ..services import news as svc

router = APIRouter(prefix="/api/news", tags=["news"])


@router.get("")
async def feed(category: str | None = None, symbol: str | None = None):
    return await run_in_threadpool(svc.feed, category, symbol.upper() if symbol else None)


class ItemIn(BaseModel):
    id: str
    title: str
    link: str
    summary: str | None = None
    source: str | None = None
    published: str | None = None
    force: bool = False


@router.post("/analyze")
async def analyze(body: ItemIn):
    if not body.link.startswith(("http://", "https://")):
        raise HTTPException(422, "Lien d'article invalide.")
    item = body.model_dump(exclude={"force"})
    try:
        return await run_in_threadpool(svc.analyze, item, body.force)
    except ProviderError as exc:
        raise HTTPException(502, str(exc))


@router.get("/analyses")
async def analyses():
    return await run_in_threadpool(svc.history)
