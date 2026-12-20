from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from ..services import research as svc

router = APIRouter(prefix="/api/research", tags=["research"])


class Msg(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(max_length=40000)


class AskIn(BaseModel):
    question: str = Field(min_length=2, max_length=4000)
    history: list[Msg] = Field(default_factory=list, max_length=20)


@router.post("/ask")
def ask(body: AskIn):
    gen = svc.ask(body.question, [m.model_dump() for m in body.history])
    return StreamingResponse(gen, media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"})
