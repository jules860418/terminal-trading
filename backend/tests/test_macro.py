import numpy as np
import pandas as pd
import pytest

from app.analytics import macro as ma
from app.providers.base import ProviderError
from app.services import macro as svc


def monthly(values, start="2020-01-01"):
    return pd.Series(values, index=pd.date_range(start, periods=len(values), freq="MS"), dtype="float64")


def test_yoy_matches_same_month_last_year():
    s = monthly([100 + i for i in range(24)])
    y = ma.transform(s, "yoy")
    assert y.index[0] == pd.Timestamp("2021-01-01")
    assert y.iloc[0] == pytest.approx((112 / 100 - 1) * 100)
    assert len(y) == 12


def test_yoy_gap_gives_missing_not_shifted_value():
    s = monthly([100 + i for i in range(24)]).drop(pd.Timestamp("2020-03-01"))
    y = ma.transform(s, "yoy")
    assert pd.Timestamp("2021-03-01") not in y.index  # pas de rapprochement avec février 2020
    assert y[pd.Timestamp("2021-04-01")] == pytest.approx((115 / 103 - 1) * 100)


def test_summary_and_last_change():
    idx = pd.date_range("2024-01-01", periods=400, freq="D")
    s = pd.Series(5.5, index=idx)
    s[idx >= "2024-09-19"] = 5.0
    s[idx >= "2024-11-08"] = 4.75
    out = ma.summary(s)
    assert out["value"] == 4.75 and out["change_1y"] == pytest.approx(-0.75)
    lc = ma.last_change(s)
    assert lc == {"date": "2024-11-08", "from": 5.0, "to": 4.75}


def test_recession_periods():
    s = monthly([0, 1, 1, 0, 0, 1])
    assert ma.recessions(s) == [["2020-02-01", "2020-03-01"], ["2020-06-01", "2020-06-01"]]


def test_curve_uses_last_value_on_or_before_and_skips_stale():
    d = pd.date_range("2025-01-01", "2025-03-31", freq="B")
    series = {"A": pd.Series(np.linspace(4, 5, len(d)), index=d), "B": pd.Series(3.0, index=d[:10])}
    out = ma.curve(series, [("A", "2A", 2), ("B", "10A", 10)], [("Dernière", None), ("1 mois", pd.DateOffset(months=1))])
    last = out["curves"][0]["points"]
    assert last[0]["value"] == pytest.approx(5.0)
    assert last[1]["value"] is None  # maturité interrompue : pas de valeur ancienne réutilisée
    assert out["curves"][1]["date"] == "2025-02-28"


def test_relation_detects_negative_link():
    rng = np.random.default_rng(1)
    days = pd.bdate_range("2005-01-01", "2024-12-31")
    rate = pd.Series(3 + np.cumsum(rng.normal(0, 0.03, len(days))), index=days)
    m_rate = rate.resample("ME").last()
    d_rate = m_rate.diff().fillna(0)
    ret = -2.0 * d_rate + rng.normal(0, 0.3, len(d_rate))  # % par mois
    price = pd.Series(100 * np.cumprod(1 + ret.values / 100), index=m_rate.index)
    res = ma.relation(rate, price, "diff", "return", window=36)
    assert res["corr"] < -0.5
    assert res["beta"] == pytest.approx(-2.0, abs=0.4)
    assert len(res["subperiods"]) == 3 and res["rolling_corr"]


def test_relation_requires_enough_history():
    s = monthly(range(10))
    with pytest.raises(ValueError):
        ma.relation(s, s, "diff", "diff")


def test_dashboard_reports_errors_per_indicator(monkeypatch):
    def fake(series_id, start=None):
        if series_id == "UNRATE":
            raise ProviderError("FRED indisponible pour UNRATE")
        return monthly([1.0 + 0.01 * i for i in range(40)])
    monkeypatch.setattr(svc.fred, "series", fake)
    svc.cache._data.clear()
    out = svc.dashboard()
    ind = {i["id"]: i for i in out["indicators"]}
    assert "error" in ind["UNRATE"]
    assert ind["CPIAUCSL"]["value"] is not None and ind["CPIAUCSL"]["stale"] is False
    assert "pmi" in out["notes"]


def test_stale_cache_used_when_fred_fails(monkeypatch):
    svc.cache._data.clear()
    monkeypatch.setattr(svc.fred, "series", lambda i, start=None: monthly([1.0] * 30))
    svc._raw("UNRATE")
    svc.cache._data["fredraw:UNRATE"] = (0.0, svc.cache._data["fredraw:UNRATE"][1])  # expire
    def boom(i, start=None):
        raise ProviderError("coupure")
    monkeypatch.setattr(svc.fred, "series", boom)
    s, _, stale = svc._raw("UNRATE")
    assert stale and len(s) == 30
