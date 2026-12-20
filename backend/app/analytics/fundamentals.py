"""Extraction des états financiers annuels depuis les « companyfacts » XBRL de la SEC, et ratios.

Choix documentés :
- Exercices : valeurs des formulaires 10-K (et 10-K/A), durée ≈ 1 an pour les flux, date de clôture pour les stocks.
  Si plusieurs dépôts publient la même période, on garde le plus récent (chiffres éventuellement retraités).
- Libellé d'exercice = année civile de la date de clôture.
- EBITDA = résultat opérationnel (EBIT) + dotations aux amortissements : c'est un calcul, pas un chiffre publié.
- ROIC = EBIT x (1 - taux d'impôt effectif) / (dettes financières + capitaux propres - trésorerie).
"""
from __future__ import annotations

from datetime import date

TAGS: dict[str, list[str]] = {
    "revenue": ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet",
                "RevenueFromContractWithCustomerIncludingAssessedTax", "RevenuesNetOfInterestExpense"],
    "cost_of_revenue": ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"],
    "gross_profit": ["GrossProfit"],
    "operating_income": ["OperatingIncomeLoss"],
    "net_income": ["NetIncomeLoss", "ProfitLoss"],
    "eps_diluted": ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"],
    "dna": ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet", "Depreciation"],
    "cfo": ["NetCashProvidedByUsedInOperatingActivities"],
    "capex": ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
    "income_tax": ["IncomeTaxExpenseBenefit"],
    "pretax_income": ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
                      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"],
    "dps": ["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"],
    "diluted_shares": ["WeightedAverageNumberOfDilutedSharesOutstanding"],
    # bilan (stocks)
    "equity": ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
    "assets_current": ["AssetsCurrent"],
    "liabilities_current": ["LiabilitiesCurrent"],
    "cash": ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"],
    "lt_debt_noncurrent": ["LongTermDebtNoncurrent"],
    "lt_debt_current": ["LongTermDebtCurrent"],
    "lt_debt_total": ["LongTermDebt"],
    "short_debt": ["ShortTermBorrowings", "CommercialPaper", "DebtCurrent"],
    "total_assets": ["Assets"],
}
INSTANT = {"equity", "assets_current", "liabilities_current", "cash", "lt_debt_noncurrent", "lt_debt_current",
           "lt_debt_total", "short_debt", "total_assets"}
UNITS = {"eps_diluted": "USD/shares", "dps": "USD/shares", "diluted_shares": "shares"}


def _days(a: str, b: str) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def _annual_series(facts: dict, key: str, with_end: bool = False):
    """Renvoie {année de clôture: valeur} pour le premier tag disponible, et le tag utilisé.
    On fusionne les tags dans l'ordre de priorité : un tag secondaire ne comble que les années manquantes."""
    gaap = facts.get("facts", {}).get("us-gaap", {})
    unit = UNITS.get(key, "USD")
    out: dict[int, tuple[float, str]] = {}
    used = None
    for tag in TAGS[key]:
        entries = gaap.get(tag, {}).get("units", {}).get(unit, [])
        best: dict[int, tuple[str, float, str]] = {}
        for e in entries:
            if e.get("form") not in ("10-K", "10-K/A", "20-F", "40-F"):
                continue
            end = e.get("end")
            if not end:
                continue
            if key not in INSTANT:
                start = e.get("start")
                if not start or not (340 <= _days(start, end) <= 380):
                    continue
            elif e.get("fp") not in (None, "FY"):
                continue
            y = int(end[:4])
            filed = e.get("filed", "")
            # même année : on garde la clôture la plus tardive, puis le dépôt le plus récent
            cur = best.get(y)
            if cur is None or (end, filed) > (cur[0], cur[2]):
                best[y] = (end, float(e["val"]), filed)
        if best and used is None:
            used = tag
        for y, (end, v, _) in best.items():
            if y not in out:
                out[y] = (v, end)
    if with_end:
        return out, used
    return {y: v for y, (v, _) in out.items()}, used


def statements(facts: dict, years: int = 10) -> dict:
    raw, tags, ends = {}, {}, {}
    for k in TAGS:
        series, tags[k] = _annual_series(facts, k, with_end=True)
        raw[k] = {y: v for y, (v, _) in series.items()}
        if k in ("revenue", "net_income", "operating_income"):
            for y, (_, e) in series.items():
                ends.setdefault(y, e)
    all_years = sorted({y for k in ("revenue", "net_income", "operating_income") for y in raw[k]})[-years:]
    rows = []
    for y in all_years:
        g = {k: raw[k].get(y) for k in TAGS}
        rev = g["revenue"]
        gp = g["gross_profit"] if g["gross_profit"] is not None else (rev - g["cost_of_revenue"] if rev is not None and g["cost_of_revenue"] is not None else None)
        ebit = g["operating_income"]
        ebitda = ebit + g["dna"] if ebit is not None and g["dna"] is not None else None
        fcf = g["cfo"] - g["capex"] if g["cfo"] is not None and g["capex"] is not None else None
        if g["lt_debt_noncurrent"] is not None or g["lt_debt_current"] is not None:
            debt = (g["lt_debt_noncurrent"] or 0) + (g["lt_debt_current"] or 0) + (g["short_debt"] or 0)
        elif g["lt_debt_total"] is not None:
            debt = g["lt_debt_total"] + (g["short_debt"] or 0)
        else:
            debt = g["short_debt"]
        tax_rate = None
        if g["income_tax"] is not None and g["pretax_income"] not in (None, 0):
            tax_rate = max(0.0, min(0.5, g["income_tax"] / g["pretax_income"]))
        rows.append({
            "year": y, "end": ends.get(y), "revenue": rev, "gross_profit": gp, "ebit": ebit, "ebitda": ebitda, "net_income": g["net_income"],
            "eps": g["eps_diluted"], "dps": g["dps"], "cfo": g["cfo"], "capex": g["capex"], "fcf": fcf,
            "equity": g["equity"], "debt": debt, "cash": g["cash"], "assets_current": g["assets_current"],
            "liabilities_current": g["liabilities_current"], "diluted_shares": g["diluted_shares"], "tax_rate": tax_rate,
        })
    # ratios et croissances
    for i, r in enumerate(rows):
        prev = rows[i - 1] if i > 0 and rows[i - 1]["year"] == r["year"] - 1 else None
        div = lambda a, b: a / b if a is not None and b not in (None, 0) else None  # noqa: E731
        r["gross_margin"] = div(r["gross_profit"], r["revenue"])
        r["operating_margin"] = div(r["ebit"], r["revenue"])
        r["net_margin"] = div(r["net_income"], r["revenue"])
        r["revenue_growth"] = div(r["revenue"], prev["revenue"]) - 1 if prev and div(r["revenue"], prev["revenue"]) is not None else None
        r["eps_growth"] = (r["eps"] / prev["eps"] - 1) if prev and r["eps"] is not None and prev["eps"] not in (None, 0) and prev["eps"] > 0 else None
        avg_eq = (r["equity"] + prev["equity"]) / 2 if prev and r["equity"] is not None and prev["equity"] is not None else r["equity"]
        r["roe"] = div(r["net_income"], avg_eq) if avg_eq and avg_eq > 0 else None
        invested = (r["debt"] or 0) + (r["equity"] or 0) - (r["cash"] or 0) if r["equity"] is not None else None
        nopat = r["ebit"] * (1 - (r["tax_rate"] if r["tax_rate"] is not None else 0.21)) if r["ebit"] is not None else None
        r["roic"] = div(nopat, invested) if invested and invested > 0 else None
        r["debt_to_equity"] = div(r["debt"], r["equity"]) if r["equity"] and r["equity"] > 0 else None
        r["current_ratio"] = div(r["assets_current"], r["liabilities_current"])
    return {"rows": rows, "tags": {k: v for k, v in tags.items() if v}}


def cagr(first: float | None, last: float | None, years: int) -> float | None:
    if first is None or last is None or first <= 0 or last <= 0 or years <= 0:
        return None
    return (last / first) ** (1 / years) - 1


def dcf(fcf0: float, growth: float, years: int, wacc: float, terminal_growth: float, net_debt: float, shares: float) -> dict:
    """DCF à deux phases sur le free cash flow : croissance constante `growth` pendant `years` ans,
    puis valeur terminale de Gordon-Shapiro. Actualisation en fin d'année."""
    if wacc <= terminal_growth:
        raise ValueError("Le WACC doit être supérieur à la croissance terminale.")
    flows, pv = [], 0.0
    f = fcf0
    for t in range(1, years + 1):
        f = f * (1 + growth)
        d = f / (1 + wacc) ** t
        flows.append({"year": t, "fcf": f, "pv": d})
        pv += d
    tv = f * (1 + terminal_growth) / (wacc - terminal_growth)
    pv_tv = tv / (1 + wacc) ** years
    ev = pv + pv_tv
    equity = ev - net_debt
    return {"flows": flows, "pv_flows": pv, "terminal_value": tv, "pv_terminal": pv_tv, "enterprise_value": ev,
            "equity_value": equity, "per_share": equity / shares if shares else None,
            "terminal_share": pv_tv / ev if ev else None}
