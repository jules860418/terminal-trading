"""Macroéconomie : indicateurs FRED, courbe des taux, banques centrales, relations macro → marchés.

Toutes les valeurs sont des publications officielles relayées par FRED. La date affichée est la
période d'observation (ex. 2026-10-01 = octobre 2026), pas la date de publication.
"""
from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone

import pandas as pd

from ..analytics import macro as ma
from ..cache import cache
from ..providers import fred
from ..providers.base import ProviderError
from . import portfolio as pf_svc
from .market import INSTRUMENTS

NAMES = {sym: label for _, sym, label in INSTRUMENTS} | {"EEM": "iShares MSCI Emerging Markets (EEM)"}

TTL = 6 * 3600
START = date(1960, 1, 1)

# id FRED, libellé, groupe, fréquence, transformation, unité, type de variation, description
# variation : "bp" = points de base, "pt" = points (même unité), "rel" = variation relative en %
CATALOG: list[dict] = [
    # Inflation
    {"id": "CPIAUCSL", "label": "Inflation CPI (US)", "group": "Inflation", "freq": "M", "tf": "yoy", "unit": "%", "chg": "pt",
     "desc": "Indice des prix à la consommation, glissement annuel (BLS)."},
    {"id": "CPILFESL", "label": "CPI sous-jacent (hors énergie et alimentation)", "group": "Inflation", "freq": "M", "tf": "yoy", "unit": "%", "chg": "pt",
     "desc": "CPI hors alimentation et énergie, glissement annuel."},
    {"id": "PCEPI", "label": "Inflation PCE (US)", "group": "Inflation", "freq": "M", "tf": "yoy", "unit": "%", "chg": "pt",
     "desc": "Déflateur des dépenses de consommation (BEA), glissement annuel."},
    {"id": "PCEPILFE", "label": "PCE sous-jacent (mesure suivie par la Fed)", "group": "Inflation", "freq": "M", "tf": "yoy", "unit": "%", "chg": "pt",
     "desc": "PCE hors alimentation et énergie ; cible de la Fed : 2 % sur le PCE total."},
    {"id": "CP0000EZ19M086NEST", "label": "Inflation IPCH zone euro", "group": "Inflation", "freq": "M", "tf": "yoy", "unit": "%", "chg": "pt",
     "desc": "Indice des prix harmonisé (Eurostat), glissement annuel ; cible BCE : 2 %."},
    {"id": "T10YIE", "label": "Point mort d'inflation 10 ans", "group": "Inflation", "freq": "D", "tf": "level", "unit": "%", "chg": "bp",
     "desc": "Inflation anticipée par le marché : Treasury 10 ans − TIPS 10 ans."},
    # Croissance et activité
    {"id": "A191RL1Q225SBEA", "label": "PIB réel US (trimestre annualisé)", "group": "Croissance et activité", "freq": "Q", "tf": "level", "unit": "%", "chg": "pt",
     "desc": "Variation du PIB réel par rapport au trimestre précédent, en rythme annualisé (BEA)."},
    {"id": "GDPC1", "label": "PIB réel US (glissement annuel)", "group": "Croissance et activité", "freq": "Q", "tf": "yoy", "unit": "%", "chg": "pt",
     "desc": "PIB réel, variation sur un an."},
    {"id": "INDPRO", "label": "Production industrielle US", "group": "Croissance et activité", "freq": "M", "tf": "yoy", "unit": "%", "chg": "pt",
     "desc": "Indice de production industrielle (Fed), glissement annuel."},
    {"id": "GACDFSA066MSFRBPHI", "label": "Philly Fed : activité manufacturière", "group": "Croissance et activité", "freq": "M", "tf": "level", "unit": "pts", "chg": "pt",
     "desc": "Indice de diffusion (> 0 = expansion). Alternative gratuite aux PMI, voir note."},
    {"id": "GACDISA066MSFRBNY", "label": "Empire State : activité manufacturière", "group": "Croissance et activité", "freq": "M", "tf": "level", "unit": "pts", "chg": "pt",
     "desc": "Enquête de la Fed de New York (> 0 = expansion)."},
    # Emploi
    {"id": "UNRATE", "label": "Taux de chômage US", "group": "Emploi", "freq": "M", "tf": "level", "unit": "%", "chg": "pt",
     "desc": "Taux de chômage (BLS)."},
    {"id": "PAYEMS", "label": "Créations d'emplois non agricoles", "group": "Emploi", "freq": "M", "tf": "diff", "unit": "k", "chg": "pt",
     "desc": "Variation mensuelle de l'emploi salarié non agricole, en milliers (NFP)."},
    {"id": "ICSA", "label": "Inscriptions hebdomadaires au chômage", "group": "Emploi", "freq": "W", "tf": "level", "unit": "n", "chg": "rel",
     "desc": "Nouvelles demandes d'allocations chômage (Département du Travail)."},
    # Confiance
    {"id": "UMCSENT", "label": "Confiance des consommateurs (Michigan)", "group": "Confiance", "freq": "M", "tf": "level", "unit": "pts", "chg": "pt",
     "desc": "Indice de l'Université du Michigan (base 100 = 1966). Publié sur FRED avec un léger décalage."},
    # Banques centrales
    {"id": "DFEDTARU", "label": "Fed : borne haute de la cible", "group": "Banques centrales", "freq": "D", "tf": "level", "unit": "%", "chg": "bp",
     "desc": "Borne supérieure de la fourchette cible des Fed Funds (FOMC)."},
    {"id": "DFEDTARL", "label": "Fed : borne basse de la cible", "group": "Banques centrales", "freq": "D", "tf": "level", "unit": "%", "chg": "bp",
     "desc": "Borne inférieure de la fourchette cible des Fed Funds."},
    {"id": "EFFR", "label": "Fed Funds effectif", "group": "Banques centrales", "freq": "D", "tf": "level", "unit": "%", "chg": "bp",
     "desc": "Taux effectif des Fed Funds (moyenne pondérée des prêts au jour le jour)."},
    {"id": "ECBDFR", "label": "BCE : taux de dépôt", "group": "Banques centrales", "freq": "D", "tf": "level", "unit": "%", "chg": "bp",
     "desc": "Taux de la facilité de dépôt, taux directeur de référence de la BCE depuis 2024."},
    {"id": "ECBMRRFR", "label": "BCE : refinancement principal", "group": "Banques centrales", "freq": "D", "tf": "level", "unit": "%", "chg": "bp",
     "desc": "Taux des opérations principales de refinancement."},
    {"id": "WALCL", "label": "Bilan de la Fed (actif total)", "group": "Banques centrales", "freq": "W", "tf": "level", "unit": "M$", "chg": "rel",
     "desc": "Actif total de la Réserve fédérale, en millions de dollars (QE / QT)."},
    # Taux et dollar
    {"id": "DGS2", "label": "Treasury 2 ans", "group": "Taux et dollar", "freq": "D", "tf": "level", "unit": "%", "chg": "bp",
     "desc": "Rendement à maturité constante 2 ans ; très sensible aux anticipations de la Fed."},
    {"id": "DGS10", "label": "Treasury 10 ans", "group": "Taux et dollar", "freq": "D", "tf": "level", "unit": "%", "chg": "bp",
     "desc": "Rendement à maturité constante 10 ans ; taux d'actualisation de référence."},
    {"id": "T10Y2Y", "label": "Écart 10 ans − 2 ans", "group": "Taux et dollar", "freq": "D", "tf": "level", "unit": "%", "chg": "bp",
     "desc": "Pente de la courbe ; négatif = courbe inversée."},
    {"id": "T10Y3M", "label": "Écart 10 ans − 3 mois", "group": "Taux et dollar", "freq": "D", "tf": "level", "unit": "%", "chg": "bp",
     "desc": "Pente suivie par la Fed de New York pour son modèle de probabilité de récession."},
    {"id": "DFII10", "label": "Taux réel 10 ans (TIPS)", "group": "Taux et dollar", "freq": "D", "tf": "level", "unit": "%", "chg": "bp",
     "desc": "Rendement réel des TIPS 10 ans ; facteur clé pour l'or et les valeurs de croissance."},
    {"id": "DTWEXBGS", "label": "Dollar US (indice large)", "group": "Taux et dollar", "freq": "D", "tf": "level", "unit": "idx", "chg": "rel",
     "desc": "Indice du dollar pondéré par les échanges commerciaux (Fed)."},
]
BY_ID = {c["id"]: c for c in CATALOG}
GROUPS = ["Inflation", "Croissance et activité", "Emploi", "Confiance", "Banques centrales", "Taux et dollar"]

MATURITIES: list[tuple[str, str, float]] = [
    ("DGS1MO", "1M", 1 / 12), ("DGS3MO", "3M", 0.25), ("DGS6MO", "6M", 0.5), ("DGS1", "1A", 1), ("DGS2", "2A", 2),
    ("DGS3", "3A", 3), ("DGS5", "5A", 5), ("DGS7", "7A", 7), ("DGS10", "10A", 10), ("DGS20", "20A", 20), ("DGS30", "30A", 30),
]

NOTES = {
    "pmi": "Les PMI (ISM, S&P Global) sont des données propriétaires absentes des sources gratuites : FRED les a retirées en 2016. "
           "Alternatives affichées : enquêtes manufacturières des Fed de Philadelphie et de New York (gratuites, même logique de diffusion). "
           "Pour les vrais PMI : abonnement S&P Global ou un fournisseur payant (FMP Ultimate, Trading Economics).",
    "confidence": "L'indice Conference Board est propriétaire ; l'indice de l'Université du Michigan est utilisé à la place.",
    "dates": "Les dates sont des périodes d'observation (ex. 2026-10-01 = octobre 2026), pas des dates de publication. "
             "Les chiffres récents peuvent être révisés par les agences statistiques.",
}

# Relations prédéfinies : (id, libellé, série A, série B, lecture attendue)
RELATIONS: list[dict] = [
    {"id": "dgs10_spx", "label": "Taux 10 ans US → S&P 500", "a": "fred:DGS10", "b": "yahoo:^GSPC",
     "reading": "Une hausse des taux augmente le taux d'actualisation des actions ; le signe de la relation change selon que la hausse vient de la croissance ou de l'inflation."},
    {"id": "dgs10_ndx", "label": "Taux 10 ans US → Nasdaq 100", "a": "fred:DGS10", "b": "yahoo:^NDX",
     "reading": "Les valeurs de croissance, dont les flux sont lointains, sont en théorie plus sensibles aux taux."},
    {"id": "real_gold", "label": "Taux réel 10 ans → Or", "a": "fred:DFII10", "b": "yahoo:GC=F",
     "reading": "L'or ne verse pas de coupon : un taux réel plus élevé augmente son coût d'opportunité (relation historiquement négative, plus instable depuis 2022)."},
    {"id": "dollar_gold", "label": "Dollar US → Or", "a": "fred:DTWEXBGS", "b": "yahoo:GC=F",
     "reading": "L'or est coté en dollars : un dollar fort tend à peser sur son prix."},
    {"id": "oil_breakeven", "label": "Pétrole WTI → Inflation anticipée 10 ans", "a": "yahoo:CL=F", "b": "fred:T10YIE",
     "reading": "L'énergie pèse dans l'inflation : les anticipations de marché réagissent au prix du pétrole."},
    {"id": "dollar_em", "label": "Dollar US → Actions émergentes (EEM)", "a": "fred:DTWEXBGS", "b": "yahoo:EEM",
     "reading": "Un dollar fort durcit les conditions financières des pays émergents endettés en dollars."},
]
REL_BY_ID = {r["id"]: r for r in RELATIONS}


def _raw(series_id: str) -> tuple[pd.Series, float, bool]:
    """Série FRED brute, en cache 6 h. En cas d'échec, renvoie la dernière copie connue (marquée périmée)."""
    key = f"fredraw:{series_id}"
    hit = cache.get(key, TTL)
    if hit is not None:
        return hit[0], hit[1], False
    try:
        s = fred.series(series_id, START)
    except ProviderError:
        stale = cache.get_stale(key)
        if stale:
            return stale[1][0], stale[1][1], True
        raise
    value = (s, time.time())
    cache.set(key, value)
    return s, value[1], False


def _ts(t: float) -> str:
    return datetime.fromtimestamp(t, tz=timezone.utc).isoformat()


def _load_many(ids: list[str]) -> dict[str, tuple[pd.Series, float, bool] | ProviderError]:
    def one(i):
        try:
            return i, _raw(i)
        except ProviderError as exc:
            return i, exc
    with ThreadPoolExecutor(max_workers=6) as ex:
        return dict(ex.map(one, ids))


def _indicator(meta: dict, loaded, years: float | None) -> dict:
    base = {k: meta[k] for k in ("id", "label", "group", "freq", "unit", "chg", "desc")} | {"transform": meta["tf"], "source": fred.SOURCE}
    if isinstance(loaded, ProviderError):
        return base | {"error": str(loaded)}
    raw, fetched, stale = loaded
    s = ma.transform(raw, meta["tf"])
    if s.empty:
        return base | {"error": "Historique insuffisant pour calculer la transformation."}
    out = base | ma.summary(s) | {"fetched_at": _ts(fetched), "stale": stale, "history": ma.history(s, years, max_points=600)}
    if meta["group"] == "Banques centrales" and meta["unit"] == "%":
        out["last_move"] = ma.last_change(raw)
    return out


def dashboard() -> dict:
    ids = [c["id"] for c in CATALOG] + ["USREC"]
    loaded = _load_many(ids)
    indicators = [_indicator(c, loaded[c["id"]], 10) for c in CATALOG]
    rec = loaded["USREC"]
    return {
        "groups": GROUPS,
        "indicators": indicators,
        "recessions": ma.recessions(rec[0]) if not isinstance(rec, ProviderError) else [],
        "notes": NOTES,
        "source": fred.SOURCE,
    }


def series(ids: list[str], years: float | None) -> dict:
    unknown = [i for i in ids if i not in BY_ID]
    if unknown:
        raise ProviderError(f"Série hors catalogue : {', '.join(unknown)}")
    loaded = _load_many(ids)
    return {"series": [_indicator(BY_ID[i], loaded[i], years) | {"history": _hist(loaded[i], BY_ID[i], years)} for i in ids]}


def _hist(loaded, meta, years):
    if isinstance(loaded, ProviderError):
        return []
    return ma.history(ma.transform(loaded[0], meta["tf"]), years)


def yield_curve() -> dict:
    ids = [m[0] for m in MATURITIES] + ["T10Y2Y", "T10Y3M", "USREC"]
    loaded = _load_many(ids)
    ok = {i: v[0] for i, v in loaded.items() if not isinstance(v, ProviderError)}
    errors = [{"id": i, "error": str(v)} for i, v in loaded.items() if isinstance(v, ProviderError)]
    if not any(m[0] in ok for m in MATURITIES):
        raise ProviderError("Aucune maturité de la courbe des taux n'a pu être chargée depuis FRED.")
    snap = ma.curve(ok, MATURITIES, [("Dernière", None), ("Il y a 1 mois", pd.DateOffset(months=1)),
                                      ("Il y a 1 an", pd.DateOffset(years=1)), ("Il y a 3 ans", pd.DateOffset(years=3))])
    spreads = {sid: ma.history(ok[sid], None) for sid in ("T10Y2Y", "T10Y3M") if sid in ok}
    latest = {sid: ma.summary(ok[sid]) for sid in ("T10Y2Y", "T10Y3M") if sid in ok}
    # durée de l'inversion en cours (ou de la dernière)
    inversion = {}
    for sid in ("T10Y2Y", "T10Y3M"):
        if sid in ok:
            s = ok[sid]
            neg = s < 0
            if neg.iloc[-1]:
                grp = (~neg).cumsum()
                start = s.index[(grp == grp.iloc[-1]) & neg][0]
                inversion[sid] = {"inverted": True, "since": start.date().isoformat()}
            else:
                last_neg = s[neg]
                inversion[sid] = {"inverted": False, "last_inverted": last_neg.index[-1].date().isoformat() if len(last_neg) else None}
    return snap | {"spreads": spreads, "spread_latest": latest, "inversion": inversion,
                   "recessions": ma.recessions(ok["USREC"]) if "USREC" in ok else [], "errors": errors, "source": fred.SOURCE}


def _side(ref: str) -> tuple[pd.Series, str, str, str]:
    """« fred:ID » ou « yahoo:SYMBOLE » → (série, mode de variation, libellé, source)."""
    src, _, ident = ref.partition(":")
    if src == "fred":
        meta = BY_ID.get(ident)
        s, _, _ = _raw(ident)
        how = "return" if meta and meta["chg"] == "rel" else "diff"
        return s, how, (meta["label"] if meta else ident), fred.SOURCE
    if src == "yahoo":
        s, meta = pf_svc._adj_close(ident, "max")
        name = NAMES.get(ident) or meta.get("longName") or meta.get("shortName") or ident
        return s, "return", name, "Yahoo Finance (clôtures ajustées)"
    raise ProviderError(f"Référence de série invalide : {ref} (attendu fred:ID ou yahoo:SYMBOLE)")


def relation(rel_id: str | None, a: str | None, b: str | None, years: int, window: int) -> dict:
    preset = REL_BY_ID.get(rel_id or "")
    if preset:
        a, b = preset["a"], preset["b"]
    if not a or not b:
        raise ProviderError("Indiquez une relation prédéfinie ou deux séries.")
    (sa, how_a, la, src_a), (sb, how_b, lb, src_b) = _side(a), _side(b)
    if years:
        cut = pd.Timestamp.today().normalize() - pd.DateOffset(years=years)
        sa, sb = sa[sa.index >= cut], sb[sb.index >= cut]
    try:
        res = ma.relation(sa, sb, how_a, how_b, window)
    except ValueError as exc:
        raise ProviderError(str(exc)) from exc
    unit = lambda how: "variation mensuelle en points de %" if how == "diff" else "rendement mensuel en %"
    return res | {
        "id": preset["id"] if preset else None, "label": preset["label"] if preset else f"{la} → {lb}",
        "reading": preset["reading"] if preset else None,
        "a": {"ref": a, "label": la, "how": how_a, "unit": unit(how_a), "source": src_a},
        "b": {"ref": b, "label": lb, "how": how_b, "unit": unit(how_b), "source": src_b},
        "caveat": "Corrélation de variations mensuelles passées : elle ne prouve pas une causalité et peut changer de signe selon le régime de marché "
                  "(voir les sous-périodes). Le bêta est la variation moyenne de B associée à une variation d'une unité de A.",
    }


def presets() -> dict:
    return {"relations": RELATIONS, "catalog": [{k: c[k] for k in ("id", "label", "group")} for c in CATALOG]}
