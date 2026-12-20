from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..db import get_conn

router = APIRouter(prefix="/api/watchlists", tags=["watchlists"])


class WatchlistIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)


class ItemIn(BaseModel):
    symbol: str = Field(min_length=1, max_length=24)


def _all() -> list[dict]:
    with get_conn() as conn:
        lists = conn.execute("SELECT id, name FROM watchlists ORDER BY id").fetchall()
        out = []
        for wl in lists:
            items = conn.execute(
                "SELECT symbol FROM watchlist_items WHERE watchlist_id=? ORDER BY position, symbol", (wl["id"],)
            ).fetchall()
            out.append({"id": wl["id"], "name": wl["name"], "symbols": [r["symbol"] for r in items]})
        return out


@router.get("")
def list_watchlists():
    return _all()


@router.post("")
def create_watchlist(body: WatchlistIn):
    try:
        with get_conn() as conn:
            conn.execute("INSERT INTO watchlists(name) VALUES (?)", (body.name.strip(),))
    except Exception:
        raise HTTPException(409, "Une watchlist porte déjà ce nom.")
    return _all()


@router.delete("/{wid}")
def delete_watchlist(wid: int):
    with get_conn() as conn:
        conn.execute("DELETE FROM watchlists WHERE id=?", (wid,))
    return _all()


@router.post("/{wid}/items")
def add_item(wid: int, body: ItemIn):
    sym = body.symbol.strip().upper()
    with get_conn() as conn:
        if not conn.execute("SELECT 1 FROM watchlists WHERE id=?", (wid,)).fetchone():
            raise HTTPException(404, "Watchlist introuvable.")
        pos = conn.execute("SELECT COALESCE(MAX(position),0)+1 FROM watchlist_items WHERE watchlist_id=?", (wid,)).fetchone()[0]
        conn.execute("INSERT OR IGNORE INTO watchlist_items(watchlist_id, symbol, position) VALUES (?,?,?)", (wid, sym, pos))
    return _all()


@router.delete("/{wid}/items/{symbol}")
def remove_item(wid: int, symbol: str):
    with get_conn() as conn:
        conn.execute("DELETE FROM watchlist_items WHERE watchlist_id=? AND symbol=?", (wid, symbol.upper()))
    return _all()
