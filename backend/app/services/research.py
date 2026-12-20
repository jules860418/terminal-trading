"""Assistant de recherche financière : boucle d'outils avec l'API Claude, réponse diffusée en continu (SSE).

Garde-fous :
- le modèle n'a accès qu'aux outils du terminal (données réelles horodatées) ; aucune recherche web ;
- consigne stricte : aucun chiffre hors des résultats d'outils, « donnée indisponible » sinon ;
- contrôle automatique après coup : chaque nombre de la réponse est recherché dans les données consultées,
  les nombres introuvables sont listés à l'utilisateur.
"""
from __future__ import annotations

import json
import re
from typing import Iterator

import anthropic

from ..providers import claude_ai
from ..providers.base import ProviderError
from . import research_tools as rt
from .news import PRICES

MAX_STEPS = 10
SECTIONS = ["Contexte", "Données quantitatives", "Analyse fondamentale", "Analyse technique", "Facteurs macro", "Risques", "Scénarios"]

SYSTEM = f"""Tu es l'assistant de recherche d'un terminal financier personnel. Tu réponds en français à des questions sur les marchés,
des actions, des portefeuilles ou la macroéconomie.

Données :
- Tu n'as PAS accès à Internet. Tes seules sources sont les outils du terminal ; appelle-les avant de répondre (plusieurs à la fois si utile).
- Chaque chiffre de ta réponse doit provenir d'un résultat d'outil de cette conversation. N'utilise jamais tes connaissances
  pour donner un cours, un ratio, un taux, une date d'événement ou une actualité. Si une donnée manque ou qu'un outil échoue,
  écris « donnée indisponible » et dis pourquoi.
- Les chiffres sont contrôlés automatiquement contre les données consultées : recopie-les tels quels (tu peux arrondir),
  et si tu calcules une valeur dérivée (écart, ratio), indique « (calculé) ».
- Indique la source et la date des données clés entre parenthèses, et précise quand une cotation est différée.
- Les montants SEC sont en dollars ; les marges/ROE/rendements de fondamentaux et portefeuilles sont en fraction (0,25 = 25 %).

Structure obligatoire de la réponse finale, en Markdown, avec exactement ces titres de niveau 2 et dans cet ordre :
{chr(10).join('## ' + s for s in SECTIONS)}
Si une section ne s'applique pas à la question (ex. analyse fondamentale d'un indice), écris une phrase qui l'explique.

Analyse :
- Distingue clairement faits (données) et interprétations.
- « Scénarios » : au moins un scénario favorable et un défavorable, formulés au conditionnel avec les conditions qui les déclencheraient.
  Pas d'objectif de cours, pas de probabilité chiffrée inventée, pas de recommandation d'achat ou de vente.
- Une estimation (DCF, multiples « forward », projection) doit être présentée comme une estimation, jamais comme une certitude.
- Sois concis : privilégie les tableaux Markdown pour les chiffres."""


# ---------- Contrôle des chiffres ----------
_STRIP = [
    re.compile(r"\b\d{4}-\d{2}-\d{2}(?:T[\d:+.Z-]+)?"),                     # dates ISO
    re.compile(r"\b\d{1,2}/\d{1,2}(?:/\d{2,4})?\b"),                         # 27/11, 27/11/2026
    re.compile(r"\b\d{1,2}[:h]\d{2}\b"),                                      # heures
    re.compile(r"\b(?:S&P|Nasdaq|CAC|Russell|Nikkei|FTSE|DAX|Stoxx|Dow Jones)\s?\d+", re.I),
    re.compile(r"\b(?:SMA|EMA|RSI|ATR|MACD|Bollinger|T|Q|S)\s?\d+(?:[/,]\d+)*", re.I),  # paramètres, trimestres
    re.compile(r"\b\d+\s?(?:ans?|mois|jours?|séances?|semaines?|years?)\b", re.I),  # durées
    re.compile(r"\b(?:10-K|10-Q|8-K)\b"),
    re.compile(r"\b(?:19|20)\d{2}\b"),                                         # années
]
_NUM = re.compile(r"(?<![\w.,])[-−+]?\d{1,3}(?:[   ]\d{3})+(?:,\d+)?|(?<![\w.,])[-−+]?\d+(?:[.,]\d+)?")
_SCALE = re.compile(r"^\s*(T\$|Mds|Md|milliards?|bn|B|M\$|millions?|M|k)(?![A-Za-zÀ-ÿ])", re.I)


def _collect(obj, out: list[float]) -> None:
    if isinstance(obj, dict):
        for v in obj.values():
            _collect(v, out)
    elif isinstance(obj, list):
        for v in obj:
            _collect(v, out)
    elif isinstance(obj, bool):
        return
    elif isinstance(obj, (int, float)):
        out.append(abs(float(obj)))


def check_numbers(answer: str, tool_results: list[dict]) -> dict:
    """Recherche chaque nombre de la réponse dans les résultats d'outils (tolérance d'arrondi, échelles k/M/Md/T, % ↔ fraction, pb)."""
    src: list[float] = []
    for r in tool_results:
        _collect(r, src)
    text = answer
    for rx in _STRIP:
        text = rx.sub(" ", text)
    checked, missing = 0, []
    for m in _NUM.finditer(text):
        raw = m.group(0)
        s = raw.replace("−", "-").replace(" ", "").replace(" ", "").replace(" ", "").replace(",", ".")
        try:
            v = abs(float(s))
        except ValueError:
            continue
        dec = len(s.split(".")[1]) if "." in s else 0
        if dec == 0 and v <= 10:
            continue  # petits entiers (énumérations, « 3 scénarios »)
        tail = text[m.end(): m.end() + 12]
        scale = 1.0
        sm = _SCALE.match(tail)
        if sm:
            u = sm.group(1).lower()
            scale = 1e12 if u.startswith("t") else 1e9 if u in ("md", "mds", "bn", "b") or u.startswith("milliard") else 1e3 if u == "k" else 1e6
        half = 0.5 * 10 ** (-dec)
        cands = [(v * scale, half * scale), (v, half)]
        if scale == 1.0:
            cands += [(v / 100, half / 100), (v * 1e3, half * 1e3), (v * 1e6, half * 1e6), (v * 1e9, half * 1e9), (v * 100, half * 100)]
        checked += 1
        ok = any(abs(c - x) <= max(tol * 1.0001, 0.006 * x) for c, tol in cands for x in src)
        if not ok:
            missing.append(raw.strip())
    return {"checked": checked, "missing": missing[:40], "missing_count": len(missing)}


def sections_present(answer: str) -> list[str]:
    return [s for s in SECTIONS if re.search(rf"^##\s*{re.escape(s)}", answer, re.M | re.I)]


def _sse(obj: dict) -> str:
    return f"data: {json.dumps(obj, ensure_ascii=False, default=str)}\n\n"


def ask(question: str, history: list[dict]) -> Iterator[str]:
    """Générateur d'événements SSE : step, text, tool, tool_result, done, error."""
    try:
        client = claude_ai.client()
    except ProviderError as exc:
        yield _sse({"type": "error", "message": str(exc)})
        return
    model = claude_ai.model()
    messages = [{"role": m["role"], "content": m["content"]} for m in history[-8:] if m.get("content")]
    messages.append({"role": "user", "content": question})
    tools = rt.api_tools()
    results_for_check: list[dict] = []
    used: list[dict] = []
    usage = {"input_tokens": 0, "output_tokens": 0}
    final_text = ""

    for step in range(MAX_STEPS):
        yield _sse({"type": "step", "step": step})
        try:
            with client.messages.stream(model=model, max_tokens=16000, system=SYSTEM, tools=tools, messages=messages,
                                        output_config={"effort": "medium"}) as stream:
                for ev in stream:
                    if ev.type == "content_block_delta" and getattr(ev.delta, "type", "") == "text_delta":
                        yield _sse({"type": "text", "delta": ev.delta.text})
                final = stream.get_final_message()
        except anthropic.APIError as exc:
            yield _sse({"type": "error", "message": str(claude_ai.explain(exc))})
            return
        except ValueError:
            yield _sse({"type": "error", "message": "Réponse du modèle illisible (appel d'outil mal formé) : relance la question."})
            return
        usage["input_tokens"] += final.usage.input_tokens
        usage["output_tokens"] += final.usage.output_tokens
        tool_uses = [b for b in final.content if b.type == "tool_use"]
        if final.stop_reason == "refusal":
            yield _sse({"type": "error", "message": "Le modèle a refusé de répondre à cette demande."})
            return
        if final.stop_reason == "max_tokens":
            yield _sse({"type": "error", "message": "Réponse tronquée (limite de longueur atteinte) : pose une question plus ciblée."})
            return
        messages.append({"role": "assistant", "content": final.content})
        if final.stop_reason != "tool_use" or not tool_uses:
            final_text = "".join(b.text for b in final.content if b.type == "text")
            break
        blocks = []
        for tu in tool_uses:
            yield _sse({"type": "tool", "id": tu.id, "name": tu.name, "input": tu.input})
            ok, res = rt.run(tu.name, tu.input)
            if ok:
                results_for_check.append(res)
            used.append({"name": tu.name, "input": tu.input, "ok": ok, "error": None if ok else (res.get("error") or res.get("INVALID_INPUT")),
                         "source": res.get("source") if isinstance(res, dict) else None, "retrieved_at": res.get("retrieved_at") if isinstance(res, dict) else None})
            yield _sse({"type": "tool_result", "id": tu.id, "name": tu.name, "ok": ok, "error": used[-1]["error"]})
            blocks.append({"type": "tool_result", "tool_use_id": tu.id, "is_error": not ok,
                           "content": json.dumps(res, ensure_ascii=False, default=str)})
        messages.append({"role": "user", "content": blocks})
    else:
        yield _sse({"type": "error", "message": f"Trop d'appels d'outils (plus de {MAX_STEPS} étapes) : reformule la question."})
        return

    price = PRICES.get(model)
    cost = (usage["input_tokens"] * price[0] + usage["output_tokens"] * price[1]) / 1e6 if price else None
    yield _sse({"type": "done", "answer": final_text, "model": model, "usage": usage | {"estimated_cost_usd": cost},
                "tools_used": used, "number_check": check_numbers(final_text, results_for_check),
                "sections": sections_present(final_text), "expected_sections": SECTIONS})
