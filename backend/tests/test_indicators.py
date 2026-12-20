import numpy as np
import pandas as pd
import pytest

from app.analytics import indicators as ind

# Exemple de Wilder (StockCharts). Valeurs exactes recalculées à la main :
# 1re moyenne des gains = 3,34/14, des pertes = 1,40/14 -> RSI = 70,46 (StockCharts affiche 70,53 car il arrondit les moyennes)
WILDER = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28,
          46.28, 46.00, 46.03, 46.41, 46.22, 45.64]


def test_rsi_matches_stockcharts_reference():
    r = ind.rsi(pd.Series(WILDER), 14)
    assert np.isnan(r.iloc[13])
    assert r.iloc[14] == pytest.approx(70.464, abs=0.001)
    assert r.iloc[15] == pytest.approx(66.249, abs=0.001)


def test_sma_and_ema_seed():
    s = pd.Series([1.0, 2, 3, 4, 5, 6])
    assert ind.sma(s, 3).iloc[2] == pytest.approx(2.0)
    e = ind.ema(s, 3)
    assert e.iloc[2] == pytest.approx(2.0)            # graine = SMA
    assert e.iloc[3] == pytest.approx(0.5 * 4 + 0.5 * 2.0)  # alpha = 2/(3+1)


def test_ema_brute_force_long_series():
    rng = np.random.default_rng(0)
    s = pd.Series(100 + rng.normal(0, 1, 300).cumsum())
    n, a = 20, 2 / 21
    v = s.iloc[:n].mean()
    for x in s.iloc[n:]:
        v = a * x + (1 - a) * v
    assert ind.ema(s, n).iloc[-1] == pytest.approx(v)


def test_macd_consistency():
    rng = np.random.default_rng(1)
    s = pd.Series(50 + rng.normal(0, 1, 200).cumsum())
    m = ind.macd(s)
    assert m["macd"].iloc[-1] == pytest.approx(ind.ema(s, 12).iloc[-1] - ind.ema(s, 26).iloc[-1])
    assert m["hist"].iloc[-1] == pytest.approx(m["macd"].iloc[-1] - m["signal"].iloc[-1])
    # le signal démarre après 26 + 9 - 1 barres
    assert m["signal"].first_valid_index() == 25 + 8


def test_bollinger_population_std():
    s = pd.Series([2.0, 4, 4, 4, 5, 5, 7, 9])  # écart-type de population = 2
    b = ind.bollinger(s, 8, 2)
    assert b["mid"].iloc[-1] == pytest.approx(5.0)
    assert b["upper"].iloc[-1] == pytest.approx(9.0)
    assert b["lower"].iloc[-1] == pytest.approx(1.0)


def test_atr_wilder():
    high = pd.Series([10.0, 11, 12, 11, 13])
    low = pd.Series([9.0, 10, 10, 10, 11])
    close = pd.Series([9.5, 10.5, 11, 10.5, 12.5])
    # TR = [1, 1.5, 2, 1, 2.5] ; ATR(2) premier = moyenne(TR2,TR3) = 1.75, puis (1.75*1+1)/2 = 1.375, puis (1.375+2.5)/2
    a = ind.atr(high, low, close, 2)
    assert a.iloc[2] == pytest.approx(1.75)
    assert a.iloc[3] == pytest.approx(1.375)
    assert a.iloc[4] == pytest.approx(1.9375)


def test_vwap_resets_each_session():
    df = pd.DataFrame({"high": [11.0, 13, 21, 23], "low": [9.0, 11, 19, 21], "close": [10.0, 12, 20, 22], "volume": [100.0, 300, 50, 50]})
    v = ind.vwap(df, pd.Series(["d1", "d1", "d2", "d2"]))
    assert v.iloc[1] == pytest.approx((10 * 100 + 12 * 300) / 400)
    assert v.iloc[2] == pytest.approx(20.0)
    assert v.iloc[3] == pytest.approx(21.0)


def test_fibonacci_uptrend():
    high = pd.Series([10.0, 12, 20])
    low = pd.Series([8.0, 10, 18])
    f = ind.fibonacci(high, low)
    assert f["direction"] == "haussier"
    lv = {l["ratio"]: l["price"] for l in f["levels"]}
    assert lv[0.0] == 20 and lv[1.0] == 8
    assert lv[0.5] == pytest.approx(14.0)
    assert lv[0.618] == pytest.approx(20 - 0.618 * 12)


def test_unusual_volume_flags_spike():
    v = pd.Series([100.0] * 25 + [450.0])
    u = ind.unusual_volume(v, 20, 2.0)
    assert u.iloc[-1] == pytest.approx(4.5)
    assert u.iloc[:-1].isna().all()


def test_trend_detects_exponential_growth():
    s = pd.Series(100 * np.exp(0.001 * np.arange(60)))
    t = ind.trend(s, 252, 50)
    assert t["label"] == "haussière"
    assert t["slope_annualized_pct"] == pytest.approx((np.exp(0.252) - 1) * 100, rel=1e-6)
    assert t["r2"] == pytest.approx(1.0)


def test_support_resistance_finds_repeated_levels():
    # oscillation entre 90 et 110 : supports ~90, résistance ~110
    x = np.arange(200)
    close = 100 + 10 * np.sin(x / 6.0)
    df = pd.DataFrame({"time": x, "high": close + 0.5, "low": close - 0.5, "close": close})
    df.loc[df.index[-1], "close"] = 100.0
    lv = ind.support_resistance(df)
    kinds = {l["kind"] for l in lv}
    assert kinds == {"support", "résistance"}
    assert any(abs(l["price"] - 89.5) < 1 for l in lv if l["kind"] == "support")
    assert any(abs(l["price"] - 110.5) < 1 for l in lv if l["kind"] == "résistance")
