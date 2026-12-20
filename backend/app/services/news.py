"""Actualités : agrégation de flux RSS et analyse IA d'un article.

Garde-fous de l'analyse :
- le modèle ne reçoit que le texte de l'article (ou, à défaut, le titre et le chapô du flux) ;
- chaque « fait » doit citer un extrait du texte ; l'extrait est vérifié mot pour mot côté serveur ;
- les tickers proposés sont vérifiés auprès de Yahoo, et les cours affichés viennent de Yahoo, jamais du modèle ;
- l'analyse est enregistrée en base pour ne pas la repayer.
"""
from __future__ import annotations

import json
import re
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Literal

import anthropic
from pydantic import BaseModel, Field

from ..cache import cache
from ..db import get_conn
from ..providers import claude_ai, rss
from ..providers.base import ProviderError
from . import market

FEED_TTL = 300

# Prix publics par million de jetons (entrée, sortie), relevés le 28/11/2026 ; sert uniquement à une estimation affichée.
PRICES = {"claude-opus-5-5": (4.0, 20.0), "claude-haiku-5-5": (0.10, 0.50)}


# ---------- Flux ----------
def _feed(category: str, source: str, url: str) -> dict:
    key = f"rss:{url}"
    hit = cache.get(key, FEED_TTL)
    if hit is not None:
        return hit
    try:
        items = rss.fetch(category, source, url)
        res = {"source": source, "category": category, "ok": True, "error": None, "items": items,
               "fetched_at": datetime.now(timezone.utc).isoformat(), "stale": False}
        cache.set(key, res)
        return res
    except ProviderError as exc:
        old = cache.get_stale(key)
        if old:
            return old[1] | {"stale": True, "error": str(exc)}
        return {"source": source, "category": category, "ok": False, "error": str(exc), "items": [], "fetched_at": None, "stale": False}


def _norm_title(t: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", t.lower()).strip()


def merge(results: list[dict], limit: int) -> list[dict]:
    seen_id, seen_title, items = set(), set(), []
    for r in results:
        for it in r["items"]:
            nt = _norm_title(it["title"])
            if it["id"] in seen_id or nt in seen_title:
                continue
            seen_id.add(it["id"])
            seen_title.add(nt)
            items.append(it)
    items.sort(key=lambda i: i["published"] or "", reverse=True)
    return items[:limit]


def feed(category: str | None = None, symbol: str | None = None, limit: int = 150) -> dict:
    if symbol:
        sources = rss.ticker_feeds(symbol)
    else:
        sources = [f for f in rss.FEEDS if not category or f[0] == category]
    with ThreadPoolExecutor(max_workers=8) as ex:
        results = list(ex.map(lambda f: _feed(*f), sources))
    status = [{k: r[k] for k in ("source", "category", "ok", "error", "fetched_at", "stale")} | {"count": len(r["items"])} for r in results]
    return {"items": merge(results, limit), "feeds": status, "categories": rss.CATEGORIES,
            "note": "Titres et résumés fournis par les flux RSS des éditeurs ; cliquer ouvre l'article sur le site d'origine."}


# ---------- Analyse IA ----------
class Company(BaseModel):
    name: str = Field(description="Nom de l'entreprise tel que cité ou clairement désigné dans l'article")
    ticker: str | None = Field(description="Symbole boursier Yahoo Finance si tu en es sûr (ex. AAPL, MC.PA), sinon null")
    impact: str = Field(description="En une phrase : comment l'article concerne cette entreprise")


class Fact(BaseModel):
    statement: str = Field(description="Le fait, reformulé en français")
    quote: str = Field(description="Extrait copié mot pour mot du texte source (langue d'origine) qui établit ce fait")


class NewsAnalysis(BaseModel):
    summary: str = Field(description="Résumé factuel en 3 à 5 phrases")
    companies: list[Company]
    sectors: list[str] = Field(description="Secteurs potentiellement affectés")
    facts: list[Fact] = Field(description="Faits explicitement présents dans le texte, chacun avec sa citation")
    interpretations: list[str] = Field(description="Lectures, conséquences possibles et hypothèses : ce qui n'est PAS écrit dans le texte")
    bull_case: str = Field(description="Scénario haussier : à quelles conditions la nouvelle serait positive pour les actifs concernés")
    bear_case: str = Field(description="Scénario baissier : à quelles conditions elle serait négative")
    confidence: Literal["faible", "moyenne", "élevée"] = Field(description="Confiance dans l'analyse compte tenu de la quantité de texte disponible")
    limits: str = Field(description="Limites : ce que le texte ne dit pas, informations manquantes pour conclure")


SYSTEM = """Tu es analyste financier pour un terminal de marché personnel. Tu analyses UNE actualité à partir du seul texte fourni.

Règles impératives :
- N'utilise que le texte fourni. N'ajoute aucun chiffre, aucune date, aucun événement, aucun cours de bourse qui n'y figure pas.
- Un « fait » doit être explicitement écrit dans le texte et accompagné d'un extrait copié mot pour mot (sans le traduire). Ces extraits sont vérifiés automatiquement.
- Tout le reste (conséquences, effets sur les secteurs, scénarios) va dans « interpretations », « bull_case » ou « bear_case », formulé au conditionnel.
- Les scénarios sont des hypothèses, jamais des prévisions de cours ; n'indique aucun objectif de prix.
- Ne donne un ticker que si tu es certain de la correspondance ; sinon mets null.
- Si le texte est trop court pour conclure (simple titre), dis-le dans « limits » et mets la confiance à « faible ».
- Réponds en français."""


def _strip_accents(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))


def _norm(s: str) -> str:
    s = _strip_accents(s).lower()
    s = re.sub(r"[‘’“”«»\"'`]", "", s)
    return re.sub(r"\s+", " ", s).strip(" .…")


def quote_found(quote: str, source: str) -> bool:
    q = _norm(quote)
    return len(q) >= 8 and q in _norm(source)


def _cached(key: str) -> dict | None:
    with get_conn() as conn:
        row = conn.execute("SELECT payload FROM news_analyses WHERE key = ?", (key,)).fetchone()
    return json.loads(row["payload"]) if row else None


def _store(key: str, model: str, payload: dict) -> None:
    with get_conn() as conn:
        conn.execute("INSERT OR REPLACE INTO news_analyses(key, model, payload) VALUES (?,?,?)", (key, model, json.dumps(payload, ensure_ascii=False)))


def _quote_for(ticker: str) -> dict:
    q = market.yahoo_quote(ticker)
    if q.error or q.price is None:
        return {"ticker": ticker, "verified": False, "error": q.error or "Ticker introuvable sur Yahoo"}
    return {"ticker": ticker, "verified": True, "name": q.name, "price": q.price, "currency": q.currency, "change_pct": q.change_pct,
            "as_of": q.as_of.isoformat() if q.as_of else None, "status": q.status, "source": q.source}


def analyze(item: dict, force: bool = False) -> dict:
    model = claude_ai.model()
    key = f"{item['id']}:{model}"
    if not force:
        hit = _cached(key)
        if hit:
            return hit | {"cached": True}
    client = claude_ai.client()

    body = rss.article_text(item["link"])
    if len(body) >= 600:
        basis, source_text = "article", body
    else:
        basis, source_text = "rss", f"{item['title']}\n{item.get('summary') or ''}"
    doc = (f"Source : {item.get('source')}\nDate de publication : {item.get('published') or 'inconnue'}\nLien : {item['link']}\n"
           f"Titre : {item['title']}\nChapô du flux : {item.get('summary') or '(aucun)'}\n\n"
           + (f"Texte de l'article :\n{body}" if basis == "article" else "Texte de l'article : indisponible (seuls le titre et le chapô sont connus)."))
    try:
        resp = client.messages.parse(
            model=model,
            max_tokens=8000,
            system=SYSTEM,
            output_config={"effort": "medium"},
            messages=[{"role": "user", "content": f"<document>\n{doc}\n</document>\n\nAnalyse cette actualité selon les règles."}],
            output_format=NewsAnalysis,
        )
    except anthropic.APIError as exc:
        raise claude_ai.explain(exc) from exc
    if resp.stop_reason == "refusal":
        raise ProviderError("Le modèle a refusé d'analyser ce contenu.")
    if resp.stop_reason == "max_tokens" or resp.parsed_output is None:
        raise ProviderError("Analyse incomplète (réponse tronquée) : réessaie.")
    a: NewsAnalysis = resp.parsed_output

    full_source = f"{item['title']}\n{item.get('summary') or ''}\n{body}"
    facts = [f.model_dump() | {"verified": quote_found(f.quote, full_source)} for f in a.facts]
    tickers = sorted({c.ticker.strip().upper() for c in a.companies if c.ticker})
    with ThreadPoolExecutor(max_workers=4) as ex:
        quotes = {q["ticker"]: q for q in ex.map(_quote_for, tickers)}
    companies = [c.model_dump() | {"market": quotes.get(c.ticker.strip().upper()) if c.ticker else None} for c in a.companies]

    u = resp.usage
    price = PRICES.get(model)
    cost = (u.input_tokens * price[0] + u.output_tokens * price[1]) / 1e6 if price else None
    payload = a.model_dump() | {
        "facts": facts, "companies": companies, "item": item, "basis": basis, "basis_chars": len(source_text),
        "model": model, "created_at": datetime.now(timezone.utc).isoformat(),
        "usage": {"input_tokens": u.input_tokens, "output_tokens": u.output_tokens, "estimated_cost_usd": cost},
        "disclaimer": "Analyse générée par IA à partir du seul texte de l'article. Les faits non vérifiés et les scénarios ne sont pas des certitudes ; ce n'est pas un conseil en investissement.",
    }
    _store(key, model, payload)
    return payload | {"cached": False}


def history(limit: int = 30) -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute("SELECT payload FROM news_analyses ORDER BY created_at DESC LIMIT ?", (limit,)).fetchall()
    out = []
    for r in rows:
        p = json.loads(r["payload"])
        out.append({"item": p["item"], "summary": p["summary"], "model": p["model"], "created_at": p["created_at"]})
    return out
