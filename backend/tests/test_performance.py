import pandas as pd
import pytest

from app.analytics.performance import period_changes


def make(dates, values):
    return pd.Series(values, index=pd.to_datetime(dates), dtype="float64")


def test_daily_change_uses_previous_session():
    s = make(["2026-11-25", "2026-11-26", "2026-11-28"], [100, 102, 99.96])
    assert period_changes(s)["1D"] == pytest.approx(-2.0)


def test_calendar_references():
    # séances ouvrées sur ~14 mois avec une valeur = numéro du jour
    idx = pd.bdate_range("2025-09-01", "2026-11-27")
    s = pd.Series(range(1, len(idx) + 1), index=idx, dtype="float64")
    last = s.iloc[-1]
    p = period_changes(s)
    # 1S : dernière séance au plus tard le 2026-11-20 (vendredi)
    assert p["1W"] == pytest.approx((last / s.loc["2026-11-20"] - 1) * 100)
    # 1M : au plus tard le 2026-10-27
    assert p["1M"] == pytest.approx((last / s.loc["2026-10-27"] - 1) * 100)
    # 1A : au plus tard le 2025-11-27
    assert p["1Y"] == pytest.approx((last / s.loc["2025-11-27"] - 1) * 100)
    # YTD : dernière séance de 2025 = 2025-12-31 (mercredi)
    assert p["YTD"] == pytest.approx((last / s.loc["2025-12-31"] - 1) * 100)


def test_reference_falls_back_to_previous_session_on_holiday():
    # le 2026-11-20 manque (jour férié fictif) -> on prend le 19
    s = make(["2026-11-19", "2026-11-23", "2026-11-27"], [100, 105, 110])
    assert period_changes(s)["1W"] == pytest.approx(10.0)


def test_insufficient_history_returns_none():
    s = make(["2026-11-26", "2026-11-27"], [100, 101])
    p = period_changes(s)
    assert p["1Y"] is None and p["1M"] is None and p["YTD"] is None
    assert p["1D"] == pytest.approx(1.0)


def test_basis_points_for_rates():
    s = make(["2026-11-26", "2026-11-27"], [4.10, 4.16])
    assert period_changes(s, "bp")["1D"] == pytest.approx(6.0)


def test_nan_and_tz_are_handled():
    idx = pd.to_datetime(["2026-11-25", "2026-11-26", "2026-11-27"]).tz_localize("America/New_York")
    s = pd.Series([100.0, float("nan"), 110.0], index=idx)
    assert period_changes(s)["1D"] == pytest.approx(10.0)


def test_market_time_accepts_int_and_timestamp():
    import pandas as pd
    from app.providers.yahoo import market_time
    assert market_time({"regularMarketTime": 1764277200}).isoformat() == "2025-11-27T21:00:00+00:00"
    ts = pd.Timestamp("2026-11-27 16:00", tz="America/New_York")
    assert market_time({"regularMarketTime": ts}).isoformat() == "2026-11-27T21:00:00+00:00"
    assert market_time({}) is None


def test_market_closed_flag():
    from datetime import datetime, timedelta, timezone
    from app.providers.yahoo import market_closed
    now = datetime(2026, 11, 28, 12, 0, tzinfo=timezone.utc)
    assert market_closed(now - timedelta(minutes=10), now) is False
    assert market_closed(now - timedelta(hours=17), now) is True
    assert market_closed(None, now) is None
