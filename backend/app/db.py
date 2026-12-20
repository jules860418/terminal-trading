"""Stockage local SQLite : watchlists, portefeuilles, analyses IA des actualités (évite de repayer une analyse)."""
import sqlite3
import threading
from contextlib import contextmanager

from .config import get_settings

_lock = threading.Lock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS watchlists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS watchlist_items (
    watchlist_id INTEGER NOT NULL REFERENCES watchlists(id) ON DELETE CASCADE,
    symbol TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (watchlist_id, symbol)
);
CREATE TABLE IF NOT EXISTS portfolios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS news_analyses (
    key TEXT PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    model TEXT NOT NULL,
    payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS portfolio_holdings (
    portfolio_id INTEGER NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
    symbol TEXT NOT NULL,
    weight REAL NOT NULL,
    PRIMARY KEY (portfolio_id, symbol)
);
"""


def _connect() -> sqlite3.Connection:
    path = get_settings().database_path
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(SCHEMA)
        n = conn.execute("SELECT COUNT(*) FROM watchlists").fetchone()[0]
        if n == 0:
            cur = conn.execute("INSERT INTO watchlists(name) VALUES (?)", ("Ma watchlist",))
            for i, s in enumerate(["AAPL", "MSFT", "NVDA", "AVGO", "MC.PA"]):
                conn.execute(
                    "INSERT INTO watchlist_items(watchlist_id, symbol, position) VALUES (?,?,?)",
                    (cur.lastrowid, s, i),
                )
        if conn.execute("SELECT COUNT(*) FROM portfolios").fetchone()[0] == 0:
            cur = conn.execute("INSERT INTO portfolios(name) VALUES (?)", ("Exemple tech + défensif",))
            for s, w in [("AAPL", 0.2), ("MSFT", 0.2), ("NVDA", 0.15), ("JNJ", 0.15), ("TLT", 0.15), ("GLD", 0.15)]:
                conn.execute("INSERT INTO portfolio_holdings(portfolio_id, symbol, weight) VALUES (?,?,?)", (cur.lastrowid, s, w))


@contextmanager
def get_conn():
    with _lock:
        conn = _connect()
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()
