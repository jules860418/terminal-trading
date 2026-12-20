"""Flux RSS publics (gratuits). Chaque article garde sa source, sa date et son lien d'origine.

Les flux changent parfois d'adresse : un flux en échec est signalé dans l'interface, les autres restent affichés.
Pour ajouter ou retirer un flux, modifier FEEDS ci-dessous.
"""
from __future__ import annotations

import calendar
import hashlib
import html
import re
from datetime import datetime, timezone
from urllib.parse import quote_plus

import feedparser
import httpx

from .base import ProviderError

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) terminal-trading/0.1 (lecteur RSS personnel)"}

# (catégorie, source, url)
FEEDS: list[tuple[str, str, str]] = [
    ("Marchés", "CNBC Top News", "https://www.cnbc.com/id/100003114/device/rss/rss.html"),
    ("Marchés", "CNBC Finance", "https://www.cnbc.com/id/10000664/device/rss/rss.html"),
    ("Marchés", "MarketWatch", "https://feeds.content.dowjones.io/public/rss/mw_topstories"),
    ("Marchés", "MarketWatch Market Pulse", "https://feeds.content.dowjones.io/public/rss/mw_marketpulse"),
    ("Macro & banques centrales", "Federal Reserve", "https://www.federalreserve.gov/feeds/press_all.xml"),
    ("Macro & banques centrales", "BCE", "https://www.ecb.europa.eu/rss/press.html"),
    ("Macro & banques centrales", "CNBC Economy", "https://www.cnbc.com/id/20910258/device/rss/rss.html"),
    ("Entreprises & résultats", "CNBC Earnings", "https://www.cnbc.com/id/15839135/device/rss/rss.html"),
    ("Entreprises & résultats", "SEC (communiqués)", "https://www.sec.gov/news/pressreleases.rss"),
    ("Technologie", "CNBC Technology", "https://www.cnbc.com/id/19854910/device/rss/rss.html"),
    ("Énergie & matières premières", "CNBC Energy", "https://www.cnbc.com/id/19836768/device/rss/rss.html"),
    ("Crypto", "CoinDesk", "https://www.coindesk.com/arc/outboundfeeds/rss/"),
    ("Analyses & opinions", "Seeking Alpha (sélection)", "https://seekingalpha.com/tag/editors-picks.xml"),
    ("Analyses & opinions", "Investing.com Analyses", "https://www.investing.com/rss/121899.rss"),
    ("Analyses & opinions", "Investing.com Opinions actions", "https://www.investing.com/rss/302.rss"),
    ("Analyses & opinions", "Calculated Risk (macro US)", "https://www.calculatedriskblog.com/feeds/posts/default?alt=rss"),
    ("Analyses & opinions", "Abnormal Returns (revue de presse)", "https://abnormalreturns.com/feed/"),
    ("Marchés", "Financial Times Markets", "https://www.ft.com/markets?format=rss"),
    ("France & Europe", "Les Echos Finance & Marchés", "https://services.lesechos.fr/rss/les-echos-finance-marches.xml"),
    ("France & Europe", "Google Actualités (Bourse, FR)","https://news.google.com/rss/search?q=bourse+OR+CAC+40&hl=fr&gl=FR&ceid=FR:fr"),
]
CATEGORIES = list(dict.fromkeys(c for c, _, _ in FEEDS))


def ticker_feeds(symbol: str) -> list[tuple[str, str, str]]:
    s = quote_plus(symbol)
    return [
        ("Société", "Yahoo Finance", f"https://feeds.finance.yahoo.com/rss/2.0/headline?s={s}&region=US&lang=en-US"),
        ("Société", "Google Actualités", f"https://news.google.com/rss/search?q={s}+stock&hl=en-US&gl=US&ceid=US:en"),
    ]


_TAG = re.compile(r"<[^>]+>")
_WS = re.compile(r"\s+")


def clean(text: str | None, limit: int = 600) -> str:
    if not text:
        return ""
    t = _WS.sub(" ", html.unescape(_TAG.sub(" ", text))).strip()
    return t if len(t) <= limit else t[: limit - 1].rsplit(" ", 1)[0] + "…"


def item_id(link: str, title: str) -> str:
    return hashlib.sha1((link or title).encode("utf-8")).hexdigest()[:16]


def parse(content: bytes, category: str, source: str) -> list[dict]:
    feed = feedparser.parse(content)
    if feed.bozo and not feed.entries:
        raise ProviderError(f"Flux illisible ({type(feed.bozo_exception).__name__}).")
    out = []
    for e in feed.entries:
        title = clean(e.get("title"), 300)
        link = e.get("link") or ""
        if not title or not link:
            continue
        ts = e.get("published_parsed") or e.get("updated_parsed")
        published = datetime.fromtimestamp(calendar.timegm(ts), tz=timezone.utc).isoformat() if ts else None
        # Google Actualités : la vraie source est dans <source>
        src = source
        if "news.google.com" in link and e.get("source", {}).get("title"):
            src = f"{e['source']['title']} (via Google Actualités)"
        out.append({
            "id": item_id(link, title), "title": title, "link": link, "published": published,
            "summary": clean(e.get("summary") or e.get("description")), "source": src, "category": category,
        })
    return out


def fetch(category: str, source: str, url: str) -> list[dict]:
    try:
        with httpx.Client(timeout=12, headers=UA, follow_redirects=True) as c:
            r = c.get(url)
            r.raise_for_status()
    except httpx.HTTPError as exc:
        raise ProviderError(f"{source} : flux injoignable ({exc.__class__.__name__}).") from exc
    return parse(r.content, category, source)


_P = re.compile(r"<p[^>]*>(.*?)</p>", re.S | re.I)
_SCRIPT = re.compile(r"<(script|style|noscript)[^>]*>.*?</\1>", re.S | re.I)


def article_text(url: str, max_chars: int = 15000) -> str:
    """Texte des paragraphes de la page d'origine (souvent incomplet ou vide pour les sites payants)."""
    try:
        with httpx.Client(timeout=10, headers=UA, follow_redirects=True) as c:
            r = c.get(url)
            r.raise_for_status()
    except httpx.HTTPError:
        return ""
    if "html" not in r.headers.get("content-type", ""):
        return ""
    body = _SCRIPT.sub(" ", r.text)
    paras = [clean(p, 5000) for p in _P.findall(body)]
    text = "\n".join(p for p in paras if len(p) > 60)
    return text[:max_chars]
