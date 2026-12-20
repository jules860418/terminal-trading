"""Serveur local du terminal financier. Lancer : uvicorn app.main:app --port 8000"""
import logging

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware

from .config import get_settings
from .db import init_db
from .routers import fundamentals, macro, market, news, portfolio, research, watchlists

logging.basicConfig(level=logging.INFO)

app = FastAPI(title="Terminal Trading API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def _unexpected(request: Request, exc: Exception):
    """Toute erreur non prévue est journalisée (fenêtre du serveur) et renvoyée lisiblement à l'interface."""
    logging.getLogger("terminal").exception("Erreur sur %s", request.url.path)
    return JSONResponse(status_code=500, content={"detail": f"Erreur interne du serveur ({type(exc).__name__} : {exc}). Détail dans la fenêtre « TT - Serveur Python »."})


@app.on_event("startup")
def _startup() -> None:
    init_db()


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/status")
def status():
    """Indique quels fournisseurs sont configurés (jamais la valeur des clés)."""
    s = get_settings()
    return {
        "providers": {
            "yahoo": {"configured": True, "note": "Gratuit, non officiel, différé possible"},
            "fred": {"configured": bool(s.fred_api_key), "note": "Sans clé : export CSV public utilisé"},
            "twelvedata": {"configured": bool(s.twelvedata_api_key)},
            "fmp": {"configured": bool(s.fmp_api_key)},
            "sec": {"configured": bool(s.sec_user_agent)},
            "anthropic": {"configured": bool(s.anthropic_api_key)},
        }
    }


app.include_router(market.router)
app.include_router(watchlists.router)
app.include_router(portfolio.router)
app.include_router(fundamentals.router)
app.include_router(macro.router)
app.include_router(news.router)
app.include_router(research.router)
