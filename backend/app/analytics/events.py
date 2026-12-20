"""Base de connaissances des annonces économiques : nom en français, explication, importance et réaction TYPIQUE.

Les réactions décrites sont des tendances historiques générales enseignées en finance de marché, pas des prévisions :
le marché réagit à la SURPRISE (réalisé - consensus), et le contexte peut inverser la réaction (ex. une bonne
nouvelle sur l'emploi peut faire baisser les actions si elle éloigne une baisse de taux).
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

UP, DOWN, MIXED = "↑", "↓", "≈"


@dataclass(frozen=True)
class EventKind:
    key: str
    label: str
    importance: int  # 1 faible, 2 moyenne, 3 forte (estimation du terminal)
    category: str
    explain: str
    patterns: tuple[str, ...]
    # Réaction typique si le chiffre sort AU-DESSUS du consensus : {actif: (sens, commentaire)}
    above: dict = field(default_factory=dict)
    below: dict = field(default_factory=dict)
    note: str = ""


def _r(eq, rates, usd, gold, eq_note="", rates_note=""):
    return {"Actions": (eq, eq_note), "Taux 10 ans": (rates, rates_note), "Dollar": (usd, ""), "Or": (gold, "")}


INFL_ABOVE = _r(DOWN, UP, UP, DOWN, "la banque centrale pourrait garder des taux élevés plus longtemps", "les marchés repoussent les baisses de taux")
INFL_BELOW = _r(UP, DOWN, DOWN, UP, "espoir de baisses de taux", "anticipations de baisses de taux")
GROWTH_ABOVE = _r(UP, UP, UP, DOWN, "économie solide, mais moins de baisses de taux", "")
GROWTH_BELOW = _r(DOWN, DOWN, DOWN, UP, "crainte de ralentissement (parfois ↑ si cela rapproche une baisse de taux)", "")

KINDS: list[EventKind] = [
    EventKind("fomc", "Décision de taux de la Fed (FOMC)", 3, "Banque centrale",
              "La Réserve fédérale fixe son taux directeur, qui sert de référence au coût de l'argent dans le monde entier. "
              "Le communiqué et la conférence de presse (30 min après) comptent autant que la décision elle-même.",
              (r"\bfomc\b", r"fed funds", r"fed interest rate", r"federal funds rate", r"fed.*rate decision"),
              above=_r(DOWN, UP, UP, DOWN, "argent plus cher, valorisations sous pression"),
              below=_r(UP, DOWN, DOWN, UP, "argent moins cher"),
              note="Ici « au-dessus du consensus » = taux plus haut ou ton plus restrictif que prévu."),
    EventKind("ecb", "Décision de taux de la BCE", 3, "Banque centrale",
              "La Banque centrale européenne fixe les taux de la zone euro. Impact direct sur l'euro, les obligations européennes et le CAC 40.",
              (r"main refinancing", r"ecb.*(rate|deposit)", r"deposit facility", r"refi rate", r"ecb press conference", r"ecb monetary policy"),
              above={"Actions européennes": (DOWN, ""), "Taux européens": (UP, ""), "Euro": (UP, ""), "Or": (DOWN, "")},
              below={"Actions européennes": (UP, ""), "Taux européens": (DOWN, ""), "Euro": (DOWN, ""), "Or": (UP, "")}),
    EventKind("boe", "Décision de taux de la Banque d'Angleterre", 2, "Banque centrale",
              "La BoE fixe le taux directeur britannique : effet surtout sur la livre et le FTSE 100.",
              (r"boe.*rate", r"official bank rate", r"mpc vote", r"bank rate"),
              above={"Livre sterling": (UP, ""), "FTSE 100": (DOWN, "")}, below={"Livre sterling": (DOWN, ""), "FTSE 100": (UP, "")}),
    EventKind("boj", "Décision de taux de la Banque du Japon", 2, "Banque centrale",
              "La BoJ fixe les taux japonais. Une hausse surprise peut renforcer le yen et faire dénouer des « carry trades » mondiaux.",
              (r"boj", r"japan.*policy rate", r"bank of japan"),
              above={"Yen": (UP, ""), "Nikkei": (DOWN, ""), "Actions mondiales": (DOWN, "dénouement de carry trade possible")},
              below={"Yen": (DOWN, ""), "Nikkei": (UP, "")}),
    EventKind("other_cb", "Décision de taux (autre banque centrale)", 2, "Banque centrale",
              "Décision de taux directeur d'une autre banque centrale (Suisse, Canada, Australie…) : effet surtout sur sa devise.",
              (r"\bsnb\b", r"policy rate", r"cash rate", r"\bboc\b", r"overnight rate", r"interest rate decision", r"rate decision"),
              above={"Devise du pays": (UP, ""), "Actions du pays": (DOWN, "")}, below={"Devise du pays": (DOWN, ""), "Actions du pays": (UP, "")}),
    EventKind("cpi_core", "Inflation sous-jacente (CPI core)", 3, "Inflation",
              "Hausse des prix à la consommation hors énergie et alimentation, la mesure que la Fed surveille pour juger l'inflation « de fond ».",
              (r"core cpi", r"cpi.*ex.*(food|energy)", r"core consumer price"),
              above=INFL_ABOVE, below=INFL_BELOW),
    EventKind("cpi", "Inflation (indice des prix CPI)", 3, "Inflation",
              "Évolution des prix à la consommation. Une inflation plus forte que prévu pousse la banque centrale à garder des taux élevés.",
              (r"\bcpi\b", r"consumer price", r"inflation rate", r"\bhicp\b"),
              above=INFL_ABOVE, below=INFL_BELOW),
    EventKind("pce", "Inflation PCE (mesure préférée de la Fed)", 3, "Inflation",
              "Indice des prix des dépenses de consommation, la mesure d'inflation officiellement ciblée par la Fed (objectif 2 %).",
              (r"\bpce\b",), above=INFL_ABOVE, below=INFL_BELOW),
    EventKind("ppi", "Prix à la production (PPI)", 2, "Inflation",
              "Prix payés par les producteurs : souvent un signal avancé de l'inflation à la consommation.",
              (r"\bppi\b", r"producer price"), above=INFL_ABOVE, below=INFL_BELOW),
    EventKind("nfp", "Emploi US (créations d'emplois, NFP)", 3, "Emploi",
              "Nombre d'emplois créés hors agriculture le mois précédent : l'indicateur le plus suivi de la santé de l'économie américaine.",
              (r"non.?farm", r"\bnfp\b", r"nonfarm payroll"),
              above=_r(MIXED, UP, UP, DOWN, "bon pour l'économie mais éloigne les baisses de taux"),
              below=_r(MIXED, DOWN, DOWN, UP, "rapproche les baisses de taux mais fait craindre une récession")),
    EventKind("unemployment", "Taux de chômage", 3, "Emploi",
              "Part de la population active sans emploi. Un chômage qui monte vite est un signal classique de récession.",
              (r"unemployment rate", r"jobless rate"),
              above=_r(MIXED, DOWN, DOWN, UP, "économie qui ralentit, mais baisses de taux plus probables"),
              below=_r(MIXED, UP, UP, DOWN, "marché du travail tendu")),
    EventKind("claims", "Inscriptions hebdomadaires au chômage", 2, "Emploi",
              "Nouvelles demandes d'allocations chômage chaque semaine : signal rapide des licenciements.",
              (r"jobless claims", r"initial claims", r"continuing claims", r"continued claims", r"unemployment claims"),
              above=_r(MIXED, DOWN, DOWN, UP, "plus de licenciements"), below=_r(MIXED, UP, UP, DOWN, "peu de licenciements")),
    EventKind("adp", "Emploi privé ADP", 2, "Emploi",
              "Estimation des créations d'emplois privées par ADP, publiée deux jours avant le rapport officiel.",
              (r"\badp\b",), above=_r(MIXED, UP, UP, DOWN), below=_r(MIXED, DOWN, DOWN, UP)),
    EventKind("wages", "Salaire horaire moyen", 2, "Emploi",
              "Hausse des salaires : si elle est forte, elle peut alimenter l'inflation.",
              (r"average (hourly )?earnings",), above=INFL_ABOVE, below=INFL_BELOW),
    EventKind("gdp", "Croissance (PIB)", 3, "Croissance",
              "Produit intérieur brut : la richesse produite par l'économie sur le trimestre, en rythme annualisé aux États-Unis.",
              (r"\bgdp\b",), above=GROWTH_ABOVE, below=GROWTH_BELOW),
    EventKind("retail", "Ventes au détail", 3, "Consommation",
              "Dépenses des ménages dans les magasins et en ligne. La consommation représente environ 70 % du PIB américain.",
              (r"retail sales",), above=GROWTH_ABOVE, below=GROWTH_BELOW),
    EventKind("ism_mfg", "ISM manufacturier", 3, "Activité",
              "Enquête auprès des directeurs d'achat de l'industrie. Au-dessus de 50 : l'activité progresse ; en dessous : elle recule.",
              (r"ism manuf", r"ism mfg"), above=GROWTH_ABOVE, below=GROWTH_BELOW),
    EventKind("ism_serv", "ISM services", 3, "Activité",
              "Même enquête pour les services (la majorité de l'économie). Le sous-indice « prix payés » renseigne sur l'inflation.",
              (r"ism n.?mfg", r"ism non.?manuf", r"ism services"), above=GROWTH_ABOVE, below=GROWTH_BELOW),
    EventKind("pmi", "Indice PMI (directeurs d'achat)", 2, "Activité",
              "Enquête mensuelle d'activité. 50 = stabilité ; les PMI « flash » sont les premières données du mois.",
              (r"\bpmi\b",), above=GROWTH_ABOVE, below=GROWTH_BELOW),
    EventKind("regional_fed", "Enquête régionale de la Fed", 2, "Activité",
              "Enquêtes d'activité menées par les antennes régionales de la Fed (Philadelphie, New York, Richmond, Dallas…). "
              "Au-dessus de 0 : l'activité progresse dans la région.",
              (r"philly fed", r"philadelphia fed", r"empire state", r"rich fed", r"richmond", r"dallas fed", r"kansas city fed", r"kc fed", r"texas serv"),
              above=GROWTH_ABOVE, below=GROWTH_BELOW),
    EventKind("sentiment", "Confiance des consommateurs", 2, "Consommation",
              "Moral des ménages (Université du Michigan, Conference Board). Les anticipations d'inflation incluses sont suivies par la Fed.",
              (r"sentiment", r"consumer confidence", r"u mich", r"uom", r"gfk", r"zew", r"\bifo\b"),
              above=GROWTH_ABOVE, below=GROWTH_BELOW),
    EventKind("durables", "Commandes de biens durables", 2, "Activité",
              "Commandes de biens censés durer plus de 3 ans (machines, avions…) : indicateur de l'investissement des entreprises.",
              (r"durable",), above=GROWTH_ABOVE, below=GROWTH_BELOW),
    EventKind("industrial", "Production industrielle", 2, "Activité",
              "Volume produit par les usines, les mines et les services publics.",
              (r"industrial production", r"manufacturing prod"), above=GROWTH_ABOVE, below=GROWTH_BELOW),
    EventKind("housing", "Immobilier", 1, "Immobilier",
              "Mises en chantier, permis de construire, ventes de logements ou prix : très sensibles aux taux hypothécaires.",
              (r"home sales", r"housing starts", r"build(ing)? permits", r"case.?shiller", r"home price", r"pending home", r"house price", r"nahb"),
              above=GROWTH_ABOVE, below=GROWTH_BELOW),
    EventKind("trade", "Balance commerciale", 1, "Commerce",
              "Différence entre exportations et importations.",
              (r"trade balance", r"international trade", r"current account", r"trade data", r"exports", r"imports"),
              above={"Devise du pays": (UP, "")}, below={"Devise du pays": (DOWN, "")}),
    EventKind("oil", "Stocks de pétrole (EIA)", 1, "Énergie",
              "Variation hebdomadaire des stocks de brut aux États-Unis. Hausse des stocks = demande faible ou offre abondante.",
              (r"eia.*crude", r"crude oil inventories", r"wkly crude stk", r"crude stk"),
              above={"Pétrole": (DOWN, "stocks plus élevés que prévu")}, below={"Pétrole": (UP, "stocks plus bas que prévu")}),
    EventKind("fed_speech", "Discours d'un banquier central", 2, "Banque centrale",
              "Interventions des membres de la Fed ou de la BCE : indices sur les prochaines décisions de taux.",
              (r"speaks", r"testimony", r"press conference", r"fomc minutes", r"meeting minutes", r"monetary policy statement", r"beige book")),
]


def classify(title: str) -> EventKind | None:
    t = title.lower()
    for k in KINDS:
        if any(re.search(p, t) for p in k.patterns):
            return k
    return None


def describe(kind: EventKind | None) -> dict | None:
    if kind is None:
        return None
    fmt = lambda d: [{"asset": a, "dir": v[0], "note": v[1]} for a, v in d.items()]
    return {"key": kind.key, "label": kind.label, "importance": kind.importance, "category": kind.category,
            "explain": kind.explain, "above": fmt(kind.above), "below": fmt(kind.below), "note": kind.note}


_NUM = re.compile(r"^\s*([-+]?\d+(?:[.,]\d+)?)\s*([%KMBT]?)", re.I)
_MULT = {"": 1, "%": 1, "K": 1e3, "M": 1e6, "B": 1e9, "T": 1e12}


def parse_value(s) -> float | None:
    """« 0.3% » → 0.3 ; « 175K » → 175000 ; « -1.2B » → -1.2e9 ; vide → None."""
    if s is None:
        return None
    if isinstance(s, (int, float)):
        return float(s)
    m = _NUM.match(str(s))
    if not m:
        return None
    return float(m.group(1).replace(",", ".")) * _MULT[m.group(2).upper()]


def surprise(actual, forecast) -> dict | None:
    a, f = parse_value(actual), parse_value(forecast)
    if a is None or f is None:
        return None
    diff = a - f
    return {"diff": diff, "direction": "above" if diff > 0 else "below" if diff < 0 else "inline"}
