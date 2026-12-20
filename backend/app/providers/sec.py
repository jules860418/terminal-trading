"""Adaptateur SEC EDGAR (gratuit, sans clé).

Règles d'accès SEC : 10 requêtes/s maximum et un User-Agent déclarant nom + e-mail
(https://www.sec.gov/os/accessing-edgar-data). Il est lu depuis SEC_USER_AGENT dans backend/.env.
"""
from __future__ import annotations

import threading
import time

import httpx

from ..cache import cache
from ..config import get_settings
from .base import ProviderError

SOURCE = "SEC EDGAR (XBRL companyfacts)"
_lock = threading.Lock()
_last = [0.0]


def _get(url: str) -> dict:
    ua = get_settings().sec_user_agent.strip()
    if not ua or "@" not in ua:
        raise ProviderError("SEC EDGAR exige un User-Agent avec ton nom et ton e-mail : renseigne SEC_USER_AGENT dans backend/.env (ex. « Prénom Nom prenom@exemple.fr »), puis relance le serveur.")
    with _lock:  # ≤ 10 requêtes par seconde
        wait = 0.12 - (time.time() - _last[0])
        if wait > 0:
            time.sleep(wait)
        _last[0] = time.time()
    try:
        r = httpx.get(url, headers={"User-Agent": ua, "Accept-Encoding": "gzip, deflate"}, timeout=30)
    except httpx.HTTPError as exc:
        raise ProviderError(f"SEC EDGAR injoignable : {exc}") from exc
    if r.status_code == 404:
        raise ProviderError("Aucune donnée XBRL à la SEC pour cette société.")
    if r.status_code != 200:
        raise ProviderError(f"SEC EDGAR a répondu {r.status_code}.")
    return r.json()


def ticker_map() -> dict[str, dict]:
    def load():
        data = _get("https://www.sec.gov/files/company_tickers.json")
        return {v["ticker"].upper(): {"cik": int(v["cik_str"]), "name": v["title"]} for v in data.values()}
    return cache.get_or_compute("sec:tickers", 86400, load)


def cik_for(ticker: str) -> dict:
    t = ticker.upper().replace(".", "-")
    m = ticker_map()
    if t not in m:
        raise ProviderError(f"{ticker} n'est pas une société déposant ses comptes à la SEC (les entreprises non américaines, comme celles cotées à Paris, n'y figurent généralement pas).")
    return m[t]


def company_facts(ticker: str) -> dict:
    info = cik_for(ticker)
    return cache.get_or_compute(f"sec:facts:{info['cik']}", 6 * 3600,
                                lambda: _get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{info['cik']:010d}.json"))
