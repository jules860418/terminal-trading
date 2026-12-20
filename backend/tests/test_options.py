import math

import pytest

from app.analytics import events as ev
from app.analytics import options as oa


def test_bs_price_reference():
    # Référence classique (Hull) : S=42, K=40, r=10 %, sigma=20 %, T=0,5 → call 4,76 ; put 0,81
    assert oa.bs_price(42, 40, 0.5, 0.2, "call", 0.1) == pytest.approx(4.759, abs=1e-3)
    assert oa.bs_price(42, 40, 0.5, 0.2, "put", 0.1) == pytest.approx(0.8086, abs=1e-3)


def test_put_call_parity_and_delta():
    S, K, T, s, r = 100, 105, 0.25, 0.3, 0.03
    c, p = oa.bs_price(S, K, T, s, "call", r), oa.bs_price(S, K, T, s, "put", r)
    assert c - p == pytest.approx(S - K * math.exp(-r * T), abs=1e-9)
    assert oa.bs_delta(S, K, T, s, "call", r) - oa.bs_delta(S, K, T, s, "put", r) == pytest.approx(1.0)


def test_gamma_matches_finite_difference():
    S, K, T, s = 100, 100, 0.1, 0.25
    h = 0.01
    fd = (oa.bs_price(S + h, K, T, s, "call") - 2 * oa.bs_price(S, K, T, s, "call") + oa.bs_price(S - h, K, T, s, "call")) / h ** 2
    assert oa.bs_gamma(S, K, T, s) == pytest.approx(fd, rel=1e-4)


def test_gamma_invalid_inputs():
    assert oa.bs_gamma(100, 100, 0, 0.2) is None
    assert oa.bs_gamma(100, 100, 0.1, 0) is None


def test_gex_sign_and_scale():
    g = 0.05
    assert oa.gex(g, 1000, 100, "call") == pytest.approx(0.05 * 1000 * 100 * 100 * 100 * 0.01)
    assert oa.gex(g, 1000, 100, "put") < 0


def test_max_pain_hand_computed():
    calls = [(90, 100), (100, 50), (110, 10)]
    puts = [(90, 10), (100, 50), (110, 100)]
    # à 100 : calls 100*10 = 1000 ; puts 100*10 = 1000 → 2000, minimum (90 : 0+1000+50*10=... plus élevé)
    assert oa.max_pain(calls, puts) == 100
    assert oa.max_pain([], []) is None


def test_gamma_flip_interpolation():
    levels = [(90, -100.0), (100, -50.0), (110, 300.0)]
    # cumul : -100, -150, +150 → changement de signe entre 100 et 110, à mi-chemin
    assert oa.gamma_flip(levels) == pytest.approx(105.0)
    assert oa.gamma_flip([(1, 1.0), (2, 1.0)]) is None


def test_interp_no_extrapolation():
    assert oa.interp([1, 2], [10, 20], 1.5) == 15
    assert oa.interp([1, 2], [10, 20], 2.5) is None


def test_trade_side():
    assert oa.trade_side(1.05, 1.0, 1.05) == "achat"
    assert oa.trade_side(1.0, 1.0, 1.05) == "vente"
    assert oa.trade_side(1.02, 1.0, 1.05) == "milieu"
    assert oa.trade_side(None, 1.0, 1.05) == "inconnu"


@pytest.mark.parametrize("title,key", [
    ("Core CPI m/m", "cpi_core"), ("CPI y/y", "cpi"), ("Core PCE Price Index MM", "pce"),
    ("Non-Farm Employment Change", "nfp"), ("Unemployment Claims", "claims"), ("Unemployment Rate", "unemployment"),
    ("Federal Funds Rate", "fomc"), ("Main Refinancing Rate", "ecb"), ("ISM Manufacturing PMI", "ism_mfg"),
    ("ISM N-Mfg PMI", "ism_serv"), ("Flash Manufacturing PMI", "pmi"), ("Philly Fed Manufacturing Index", "regional_fed"),
    ("Retail Sales m/m", "retail"), ("ECB Press Conference", "ecb"),
])
def test_classify(title, key):
    assert ev.classify(title).key == key


def test_parse_value_and_surprise():
    assert ev.parse_value("0.3%") == 0.3
    assert ev.parse_value("175K") == 175_000
    assert ev.parse_value("-1.2B") == -1.2e9
    assert ev.parse_value("") is None
    assert ev.surprise("0.4%", "0.3%")["direction"] == "above"
    assert ev.surprise(0.2, "0.3%")["direction"] == "below"
    assert ev.surprise(None, "0.3%") is None
