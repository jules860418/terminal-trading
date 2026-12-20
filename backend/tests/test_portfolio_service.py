"""Service portefeuille avec historiques synthétiques injectés (aucun appel réseau)."""
import numpy as np
import pandas as pd
import pytest

from app.cache import cache
from app.providers import yahoo
from app.services import portfolio as svc


@pytest.fixture(autouse=True)
def fake(monkeypatch):
    cache._data.clear()
    idx = pd.bdate_range("2021-01-04", periods=800, tz="America/New_York")
    def hist(sym, period, interval):
        rng = np.random.default_rng(abs(hash(sym)) % 2**32)
        c = 100 * np.exp(np.cumsum(rng.normal(0.0003, 0.01, len(idx))))
        if sym == "EURUSD=X":
            c = np.full(len(idx), 1.10)
        cur = "EUR" if sym.endswith(".PA") else "USD"
        return pd.DataFrame({"Close": c, "Adj Close": c}, index=idx), {"currency": cur, "longName": sym}
    monkeypatch.setattr(yahoo, "history", hist)


def test_analyze_basic():
    out = svc.analyze([{"symbol": "AAA", "weight": 3}, {"symbol": "BBB", "weight": 1}], "MAX", "SPY", 0.02, "monthly", "USD")
    assert abs(sum(a["weight"] for a in out["assets"]) - 1) < 1e-12
    assert out["assets"][0]["weight"] == pytest.approx(0.75)
    assert sum(a["risk_contribution"] for a in out["assets"]) == pytest.approx(1.0)
    assert out["correlation"]["matrix"][0][0] == pytest.approx(1.0)
    assert out["curves"]["portfolio"][0]["value"] == pytest.approx(100 * (1 + 0), rel=0.05)


def test_fx_conversion_applies_rate():
    prices, info = svc.load_prices(["MC.PA"], "MAX", "USD")
    raw, _ = yahoo.history("MC.PA", "max", "1d")
    assert prices["MC.PA"].iloc[-1] == pytest.approx(raw["Adj Close"].iloc[-1] * 1.10)
    assert info[0]["fx"].startswith("EUR→USD")


def test_optimize_outputs_respect_bounds():
    out = svc.optimize(["AAA", "BBB", "CCC", "DDD"], "MAX", 0.02, 0.05, 0.5, "USD", [1, 1, 1, 1], n_sim=300)
    for key in ("min_variance", "max_sharpe"):
        w = np.array(out[key]["weights"])
        assert w.sum() == pytest.approx(1)
        assert (w >= 0.05 - 1e-6).all() and (w <= 0.5 + 1e-6).all()
    ms = out["max_sharpe"]["sharpe"]
    assert all(p["sharpe"] is None or p["sharpe"] <= ms + 1e-6 for p in out["frontier"])
    assert out["min_variance"]["volatility"] <= min(p["volatility"] for p in out["frontier"]) + 1e-6
