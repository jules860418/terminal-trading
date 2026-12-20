"""Tests du service de graphique avec un historique synthétique injecté (aucun appel réseau)."""
import numpy as np
import pandas as pd
import pytest

from app.providers import yahoo
from app.services import charting


def fake_daily(n=600, tz="America/New_York"):
    idx = pd.bdate_range("2024-01-02", periods=n, tz=tz)
    rng = np.random.default_rng(3)
    close = 100 * np.exp(np.cumsum(rng.normal(0.0005, 0.01, n)))
    df = pd.DataFrame({"Open": close * 0.998, "High": close * 1.01, "Low": close * 0.99, "Close": close,
                       "Volume": rng.integers(1e6, 2e6, n).astype(float)}, index=idx)
    return df


@pytest.fixture
def patch_history(monkeypatch):
    def install(df, meta=None):
        monkeypatch.setattr(yahoo, "history", lambda s, p, i: (df, meta or {"currency": "USD", "exchangeTimezoneName": "America/New_York"}))
    return install


def test_daily_1y_window_and_warm_sma200(patch_history):
    df = fake_daily()
    patch_history(df)
    out = charting.build_chart("TEST", "1Y", "1d")
    first = pd.Timestamp(out["bars"][0]["time"], unit="s")
    last = pd.Timestamp(out["bars"][-1]["time"], unit="s")
    assert (last - first).days <= 366
    # SMA200 présente dès la 1re bougie visible grâce au préchauffage
    assert out["lines"]["sma200"][0]["time"] == out["bars"][0]["time"]
    expected = df["Close"].rolling(200).mean().iloc[-1]
    assert out["lines"]["sma200"][-1]["value"] == pytest.approx(expected)
    assert len(out["rsi"]) == len(out["bars"])
    assert out["notes"]["vwap"].startswith("VWAP ancré")


def test_interval_validation(patch_history):
    patch_history(fake_daily())
    with pytest.raises(Exception):
        charting.build_chart("TEST", "1D", "1d")


def test_intraday_local_time_and_session_vwap(patch_history):
    idx = pd.date_range("2026-11-26 09:30", periods=78, freq="5min", tz="America/New_York")
    idx = idx.append(pd.date_range("2026-11-27 09:30", periods=42, freq="5min", tz="America/New_York"))
    n = len(idx)
    close = np.linspace(100, 110, n)
    df = pd.DataFrame({"Open": close, "High": close + 0.2, "Low": close - 0.2, "Close": close, "Volume": np.full(n, 1000.0)}, index=idx)
    patch_history(df)
    out = charting.build_chart("TEST", "1D", "5m")
    # seulement la dernière séance
    assert len(out["bars"]) == 42
    # heure locale de la place : 09:30
    assert pd.Timestamp(out["bars"][0]["time"], unit="s").strftime("%H:%M") == "09:30"
    # VWAP de séance : à la 1re barre de la séance = prix typique de cette barre
    assert out["lines"]["vwap"][0]["value"] == pytest.approx(close[78])


def test_index_without_volume_has_no_vwap(patch_history):
    df = fake_daily()
    df["Volume"] = 0.0
    patch_history(df)
    out = charting.build_chart("^GSPC", "1Y", "1d")
    assert "vwap" not in out["lines"]
    assert out["unusual_volume"] == []
