import pytest

from app.analytics import fundamentals as fa


def flow(year, val, form="10-K", filed=None, months=12):
    start = f"{year - 1}-10-01" if months == 12 else f"{year}-07-01"
    return {"start": start, "end": f"{year}-09-30", "val": val, "form": form, "fy": year, "fp": "FY" if months == 12 else "Q4",
            "filed": filed or f"{year}-11-01"}


def inst(year, val, fp="FY"):
    return {"end": f"{year}-09-30", "val": val, "form": "10-K", "fy": year, "fp": fp, "filed": f"{year}-11-01"}


def facts():
    g = {
        "RevenueFromContractWithCustomerExcludingAssessedTax": {"units": {"USD": [flow(2022, 100.0), flow(2023, 120.0),
                                                                                  flow(2023, 30.0, months=3),  # trimestre ignoré
                                                                                  flow(2023, 121.0, form="10-K/A", filed="2024-02-01")]}},
        "Revenues": {"units": {"USD": [flow(2021, 80.0)]}},  # tag secondaire : comble 2021 seulement
        "CostOfRevenue": {"units": {"USD": [flow(2022, 60.0), flow(2023, 70.0)]}},
        "OperatingIncomeLoss": {"units": {"USD": [flow(2022, 20.0), flow(2023, 30.0)]}},
        "DepreciationDepletionAndAmortization": {"units": {"USD": [flow(2023, 5.0)]}},
        "NetIncomeLoss": {"units": {"USD": [flow(2022, 15.0), flow(2023, 21.0)]}},
        "EarningsPerShareDiluted": {"units": {"USD/shares": [flow(2022, 1.5), flow(2023, 2.1)]}},
        "NetCashProvidedByUsedInOperatingActivities": {"units": {"USD": [flow(2023, 28.0)]}},
        "PaymentsToAcquirePropertyPlantAndEquipment": {"units": {"USD": [flow(2023, 8.0)]}},
        "IncomeTaxExpenseBenefit": {"units": {"USD": [flow(2023, 6.0)]}},
        "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest": {"units": {"USD": [flow(2023, 30.0)]}},
        "StockholdersEquity": {"units": {"USD": [inst(2022, 90.0), inst(2023, 110.0), inst(2023, 999.0, fp="Q3")]}},
        "LongTermDebtNoncurrent": {"units": {"USD": [inst(2023, 40.0)]}},
        "LongTermDebtCurrent": {"units": {"USD": [inst(2023, 10.0)]}},
        "CashAndCashEquivalentsAtCarryingValue": {"units": {"USD": [inst(2023, 20.0)]}},
        "AssetsCurrent": {"units": {"USD": [inst(2023, 60.0)]}},
        "LiabilitiesCurrent": {"units": {"USD": [inst(2023, 40.0)]}},
    }
    return {"entityName": "Test Corp", "facts": {"us-gaap": g}}


def test_statements_extraction_and_ratios():
    st = fa.statements(facts())
    rows = {r["year"]: r for r in st["rows"]}
    assert sorted(rows) == [2021, 2022, 2023]
    r = rows[2023]
    assert r["revenue"] == 121.0                       # amendement 10-K/A plus récent retenu, trimestre ignoré
    assert rows[2021]["revenue"] == 80.0               # tag secondaire
    assert r["gross_profit"] == pytest.approx(51.0)    # CA - coût des ventes
    assert r["ebitda"] == pytest.approx(35.0)          # EBIT + D&A
    assert r["fcf"] == pytest.approx(20.0)
    assert r["debt"] == pytest.approx(50.0)
    assert r["equity"] == 110.0                        # valeur trimestrielle ignorée
    assert r["gross_margin"] == pytest.approx(51 / 121)
    assert r["revenue_growth"] == pytest.approx(121 / 100 - 1)
    assert r["eps_growth"] == pytest.approx(2.1 / 1.5 - 1)
    assert r["roe"] == pytest.approx(21 / 100)         # capitaux propres moyens (90+110)/2
    assert r["tax_rate"] == pytest.approx(0.2)
    assert r["roic"] == pytest.approx(30 * 0.8 / (50 + 110 - 20))
    assert r["debt_to_equity"] == pytest.approx(50 / 110)
    assert r["current_ratio"] == pytest.approx(1.5)
    assert r["end"] == "2023-09-30"


def test_dcf_closed_form():
    out = fa.dcf(100.0, 0.10, 2, 0.08, 0.02, 50.0, 10.0)
    f1, f2 = 110.0, 121.0
    pv = f1 / 1.08 + f2 / 1.08 ** 2
    tv = f2 * 1.02 / 0.06
    ev = pv + tv / 1.08 ** 2
    assert out["enterprise_value"] == pytest.approx(ev)
    assert out["per_share"] == pytest.approx((ev - 50) / 10)
    with pytest.raises(ValueError):
        fa.dcf(100, 0.1, 5, 0.02, 0.03, 0, 1)


def test_cagr():
    assert fa.cagr(100, 121, 2) == pytest.approx(0.1)
    assert fa.cagr(-5, 10, 3) is None
