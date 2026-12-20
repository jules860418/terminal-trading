from fastapi import APIRouter, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from ..db import get_conn
from ..providers.base import ProviderError
from ..services import portfolio as svc

router = APIRouter(prefix="/api", tags=["portfolio"])


class Holding(BaseModel):
    symbol: str = Field(min_length=1, max_length=24)
    weight: float = Field(ge=0)


class PortfolioIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    holdings: list[Holding] = []


class AnalyzeIn(BaseModel):
    holdings: list[Holding] = Field(min_length=1, max_length=40)
    period: str = "5Y"
    benchmark: str | None = "SPY"
    risk_free: float = 0.0
    rebalance: str = "monthly"
    base_currency: str = "USD"


class OptimizeIn(BaseModel):
    symbols: list[str] = Field(min_length=2, max_length=30)
    period: str = "5Y"
    risk_free: float = 0.0
    min_weight: float = Field(0.0, ge=0, le=1)
    max_weight: float = Field(1.0, ge=0, le=1)
    base_currency: str = "USD"
    current_weights: list[float] | None = None


def _list():
    with get_conn() as conn:
        ps = conn.execute("SELECT id, name FROM portfolios ORDER BY id").fetchall()
        return [{"id": p["id"], "name": p["name"],
                 "holdings": [{"symbol": h["symbol"], "weight": h["weight"]} for h in conn.execute(
                     "SELECT symbol, weight FROM portfolio_holdings WHERE portfolio_id=? ORDER BY weight DESC", (p["id"],))]}
                for p in ps]


def _save(pid: int, holdings: list[Holding], conn):
    conn.execute("DELETE FROM portfolio_holdings WHERE portfolio_id=?", (pid,))
    for h in holdings:
        conn.execute("INSERT OR REPLACE INTO portfolio_holdings(portfolio_id, symbol, weight) VALUES (?,?,?)",
                     (pid, h.symbol.strip().upper(), h.weight))


@router.get("/portfolios")
def list_portfolios():
    return _list()


@router.post("/portfolios")
def create_portfolio(body: PortfolioIn):
    try:
        with get_conn() as conn:
            cur = conn.execute("INSERT INTO portfolios(name) VALUES (?)", (body.name.strip(),))
            _save(cur.lastrowid, body.holdings, conn)
    except Exception as exc:
        if "UNIQUE" in str(exc):
            raise HTTPException(409, "Un portefeuille porte déjà ce nom.")
        raise
    return _list()


@router.put("/portfolios/{pid}")
def update_portfolio(pid: int, body: PortfolioIn):
    with get_conn() as conn:
        if not conn.execute("SELECT 1 FROM portfolios WHERE id=?", (pid,)).fetchone():
            raise HTTPException(404, "Portefeuille introuvable.")
        conn.execute("UPDATE portfolios SET name=? WHERE id=?", (body.name.strip(), pid))
        _save(pid, body.holdings, conn)
    return _list()


@router.delete("/portfolios/{pid}")
def delete_portfolio(pid: int):
    with get_conn() as conn:
        conn.execute("DELETE FROM portfolios WHERE id=?", (pid,))
    return _list()


@router.get("/portfolio/risk-free")
async def risk_free():
    return await run_in_threadpool(svc.risk_free)


@router.post("/portfolio/analyze")
async def analyze(body: AnalyzeIn):
    if body.rebalance not in ("none", "monthly", "quarterly", "yearly"):
        raise HTTPException(400, "Rééquilibrage inconnu.")
    try:
        return await run_in_threadpool(svc.analyze, [h.model_dump() for h in body.holdings], body.period,
                                       (body.benchmark or "").upper() or None, body.risk_free, body.rebalance, body.base_currency.upper())
    except ProviderError as exc:
        raise HTTPException(422, str(exc))


@router.post("/portfolio/optimize")
async def optimize(body: OptimizeIn):
    if body.min_weight > body.max_weight:
        raise HTTPException(400, "Le poids minimum dépasse le poids maximum.")
    try:
        return await run_in_threadpool(svc.optimize, body.symbols, body.period, body.risk_free, body.min_weight,
                                       body.max_weight, body.base_currency.upper(), body.current_weights)
    except ProviderError as exc:
        raise HTTPException(422, str(exc))
